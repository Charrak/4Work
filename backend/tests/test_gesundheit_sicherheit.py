"""Gesundheitsdaten nur mit eigenem Recht, Virenscan bei Uploads, Löschfristen, Backup mit Wiederherstellungstest."""
import socket
import struct
import threading
from datetime import timedelta
from urllib.parse import urlencode

from app.db import SessionLocal
from app.models import Document, LeaveRequest
from app.utils import utcnow

PDF = b"%PDF-1.4 test"
EICAR_MARK = b"EICAR"


def upload(c, name, data, **params):
    return c.post(f"/api/documents?{urlencode({'filename': name, **params})}", content=data,
                  headers={"Content-Type": "application/octet-stream"})


def test_attest_and_sick_notes_need_health_permission(world):
    admin, ids = world["admin"], world["ids"]
    anna = world["new_client"]("anna@test.de")
    planer = world["new_client"]("planer@test.de")
    assert upload(anna, "au.pdf", PDF, category="attest").status_code == 201
    r = anna.post("/api/leave", json={"start_date": "2030-03-04", "end_date": "2030-03-05", "kind": "sick",
                                     "note": "Grippe"})
    assert r.status_code == 201
    # Planer darf Urlaub genehmigen, sieht die Krankmeldung, aber nicht den Grund
    rows = planer.get("/api/leave?all=true").json()
    sick = next(x for x in rows if x["kind"] == "sick")
    assert sick["note"] != "Grippe" and "vertraulich" in sick["note"]
    assert "Grippe" not in planer.get("/api/leave/export.csv?year=2030").text
    # Die Person selbst und der Admin sehen alles
    assert any(x["note"] == "Grippe" for x in anna.get("/api/leave").json())
    assert any(x["note"] == "Grippe" for x in admin.get("/api/leave?all=true").json())

    # Planer bekommt Dokumente + Personalakte, aber KEIN Gesundheitsrecht → Attest bleibt verborgen
    assert admin.put(f"/api/users/{ids['planer']}/rechte", json={"overrides": {
        "documents.manage": True, "users.manage": True}}).status_code == 200
    planer = world["new_client"]("planer@test.de")
    assert all(d["category"] != "attest" for d in planer.get("/api/documents").json())
    akte = planer.get(f"/api/personnel/{ids['anna']}")
    assert akte.status_code == 200, akte.text
    assert akte.json()["leave"]["sick_days"] is None
    assert all(d["category"] != "attest" for d in akte.json()["documents"])
    assert upload(planer, "x.pdf", PDF, category="attest", user_id=ids["anna"]).status_code == 403
    with SessionLocal() as db:
        doc_id = db.query(Document).filter(Document.category == "attest").one().id
    assert planer.get(f"/api/documents/{doc_id}/download").status_code == 404

    # Mit Gesundheitsrecht sichtbar – und jeder Zugriff wird protokolliert
    assert admin.put(f"/api/users/{ids['planer']}/rechte", json={"overrides": {
        "documents.manage": True, "users.manage": True, "health.view": True}}).status_code == 200
    planer = world["new_client"]("planer@test.de")
    assert any(d["category"] == "attest" for d in planer.get("/api/documents").json())
    assert planer.get(f"/api/documents/{doc_id}/download").status_code == 200
    assert planer.get(f"/api/personnel/{ids['anna']}").json()["leave"]["sick_days"] is not None
    acts = [(a["action"], a["detail"]) for a in admin.get("/api/admin/audit").json()]
    assert any(a == "document.download" and "kategorie=attest" in d for a, d in acts)
    assert any(a == "personnel.view" for a, _ in acts)
    sec = admin.get("/api/admin/sicherheit").json()
    assert {p["name"] for p in sec["health_people"]} >= {"Admin", "Paul Planer"}


class FakeClamd:
    """Minimaler clamd: meldet Dateien mit 'EICAR' als infiziert."""
    def __init__(self):
        self.sock = socket.socket()
        self.sock.bind(("127.0.0.1", 0))
        self.sock.listen(5)
        self.port = self.sock.getsockname()[1]
        threading.Thread(target=self._run, daemon=True).start()

    def _run(self):
        while True:
            try:
                conn, _ = self.sock.accept()
            except OSError:
                return
            with conn:
                cmd = b""
                while not cmd.endswith(b"\0"):
                    cmd += conn.recv(1)
                if cmd == b"zVERSION\0":
                    conn.sendall(b"ClamAV 1.4.0/27000\0")
                    continue
                data = b""
                while True:
                    n = struct.unpack("!I", conn.recv(4))[0]
                    if n == 0:
                        break
                    while n:
                        part = conn.recv(n)
                        data += part
                        n -= len(part)
                conn.sendall(b"stream: Eicar-Test-Signature FOUND\0" if EICAR_MARK in data else b"stream: OK\0")


def _settings(monkeypatch, **kw):
    import dataclasses
    from app import config
    from app.services import virenscan
    new = dataclasses.replace(config.settings, **kw)
    monkeypatch.setattr(virenscan, "settings", new)


def test_virus_scan_blocks_infected_and_unreachable(world, monkeypatch):
    admin = world["admin"]
    srv = FakeClamd()
    _settings(monkeypatch, clamav_host="127.0.0.1", clamav_port=srv.port)
    assert upload(admin, "ok.pdf", PDF, category="allgemein").status_code == 201
    bad = upload(admin, "virus.pdf", PDF + EICAR_MARK, category="allgemein")
    assert bad.status_code == 422 and "Schadsoftware" in bad.json()["detail"]
    assert admin.get("/api/admin/sicherheit").json()["virenscan"]["ok"] is True
    free = socket.socket(); free.bind(("127.0.0.1", 0)); dead_port = free.getsockname()[1]; free.close()
    _settings(monkeypatch, clamav_host="127.0.0.1", clamav_port=dead_port)
    down = upload(admin, "ok2.pdf", PDF, category="allgemein")
    assert down.status_code == 503   # lieber kein Upload als ein ungeprüfter
    with SessionLocal() as db:
        assert db.query(Document).count() == 1


def test_loeschfristen_preview_and_run(world):
    admin = world["admin"]
    anna = world["new_client"]("anna@test.de")
    assert upload(anna, "au.pdf", PDF, category="attest").status_code == 201
    anna.post("/api/leave", json={"start_date": "2030-03-04", "end_date": "2030-03-04", "kind": "sick", "note": "Migräne"})
    with SessionLocal() as db:   # 3 Jahre zurückdatieren
        for d in db.query(Document).all():
            d.created_at = utcnow() - timedelta(days=1100)
        for r in db.query(LeaveRequest).all():
            r.start_date = r.end_date = (utcnow() - timedelta(days=1100)).date()
        db.commit()
    rules = {x["key"]: x for x in admin.get("/api/admin/loeschfristen").json()["rules"]}
    assert rules["loeschfrist_attest_monate"]["value"] == 0 and rules["loeschfrist_attest_monate"]["pending"] == 0
    r = admin.put("/api/admin/loeschfristen", json={"values": {"loeschfrist_attest_monate": 24}})
    pend = {x["key"]: x["pending"] for x in r.json()["rules"]}
    assert pend["loeschfrist_attest_monate"] == 2     # Attest + Notiz, Vorschau löscht nichts
    with SessionLocal() as db:
        assert db.query(Document).filter(Document.deleted_at.is_(None)).count() == 1
    planer = world["new_client"]("planer@test.de")
    assert planer.post("/api/admin/loeschfristen/jetzt").status_code == 403
    assert admin.put("/api/admin/loeschfristen", json={"values": {"loeschfrist_attest_monate": 999}}).status_code == 422
    assert admin.post("/api/admin/loeschfristen/jetzt").json()["loeschfrist_attest_monate"] == 2
    with SessionLocal() as db:
        assert db.query(Document).filter(Document.deleted_at.is_(None)).count() == 0
        r = db.query(LeaveRequest).one()
        assert r.note == "" and r.kind == "sick"           # Krankheitstag bleibt, Grund ist weg
    assert any(a["action"] == "loeschfristen.manuell" for a in admin.get("/api/admin/audit").json())


def test_backup_and_restore_test(world, tmp_path, monkeypatch):
    import dataclasses
    from app import config
    from app.services import backup
    new = dataclasses.replace(config.settings, backup_dir=str(tmp_path), backup_passphrase="geheime-passphrase-123",
                              documents_dir=str(tmp_path / "docs"))
    monkeypatch.setattr(backup, "settings", new)
    st = world["admin"].post("/api/admin/backups/test").json()
    assert st["last_ok"] is True and st["last_encrypted"] is True, st
    assert world["admin"].get("/api/admin/sicherheit").json()["backup"]["last_ok"] is True
    # Manipulierte Sicherung fällt beim Test auf
    p = tmp_path / st["last_name"]
    raw = bytearray(p.read_bytes())
    raw[-5] ^= 0xFF
    p.write_bytes(bytes(raw))
    ok, detail = backup.verify_backup(p)
    assert ok is False
