"""Personalfragebogen per Link: nur HTTPS, einmalig, verschlüsselt gespeichert, nach Übernahme gelöscht."""
from fastapi.testclient import TestClient

from app.main import app


def test_invite_fill_and_take_over(world):
    admin, ids = world["admin"], world["ids"]
    r = admin.post("/api/personnel/einladungen", json={"email": "lena@example.de", "name": "Lena Hoffmann", "user_id": ids["anna"], "send": True})
    assert r.status_code == 201, r.text
    inv = r.json()
    assert inv["mail_sent"] is False and "/fragebogen/" in inv["link"]
    token = inv["link"].rsplit("/", 1)[1]
    pub = TestClient(app)                                     # ohne Anmeldung
    form = pub.get(f"/api/oeffentlich/fragebogen/{token}").json()
    assert form["prefill"]["vorname"] == "Lena" and form["sections"]
    keys = {f["key"] for sec in form["sections"] for f in sec["fields"]}
    assert not keys & {"eintrittsdatum", "wochenstunden", "art", "taetigkeit", "befristet"} and "iban" in keys and "schulabschluss" in keys
    assert pub.post(f"/api/oeffentlich/fragebogen/{token}", json={"data": {"iban": "DE00"}, "consent": True}).status_code == 422
    assert pub.post(f"/api/oeffentlich/fragebogen/{token}", json={"data": {}, "consent": False}).status_code == 422
    ok = pub.post(f"/api/oeffentlich/fragebogen/{token}", json={"data": {"vorname": "Lena", "nachname": "Hoffmann", "steuerklasse": "1",
                                                                        "sv_nummer": "65230701J008", "ort": "Eschweiler", "wochenstunden": "40"}, "consent": True})
    assert ok.status_code == 200, ok.text
    assert "Eintrittsdatum" not in ok.json()["missing"]
    assert pub.get(f"/api/oeffentlich/fragebogen/{token}").status_code == 404              # nur einmal
    from app.db import SessionLocal
    from app.models import FragebogenInvite
    with SessionLocal() as db:
        raw = db.execute(__import__("sqlalchemy").text("select data, email from fragebogen_invites")).first()
    assert raw[0] and "65230701J008" not in raw[0] and "lena@example.de" not in raw[1]      # verschlüsselt
    lst = admin.get("/api/personnel/einladungen").json()["items"]
    assert lst[0]["status"] == "eingereicht"
    det = admin.get(f"/api/personnel/einladungen/{inv['id']}").json()
    assert det["data"]["sv_nummer"] == "65230701J008"
    t = admin.post(f"/api/personnel/einladungen/{inv['id']}/uebernehmen", json={"user_id": ids["anna"]})
    assert t.status_code == 200
    fb = admin.get(f"/api/personnel/{ids['anna']}/fragebogen").json()["data"]
    assert fb["sv_nummer"] == "65230701J008" and fb["ort"] == "Eschweiler" and fb.get("wochenstunden") != 40
    assert admin.get(f"/api/personnel/einladungen/{inv['id']}").json()["data"] == {}           # Kopie gelöscht
    anna = world["new_client"]("anna@test.de")
    assert anna.get("/api/personnel/einladungen").status_code == 403


def test_invite_resend_replaces_link(world):
    admin = world["admin"]
    inv = admin.post("/api/personnel/einladungen", json={"email": "neu@example.de", "name": "Neu Person", "send": False}).json()
    old_token = inv["link"].rsplit("/", 1)[1]
    r = admin.post(f"/api/personnel/einladungen/{inv['id']}/erneut-senden")
    assert r.status_code == 200, r.text
    new_token = r.json()["link"].rsplit("/", 1)[1]
    assert new_token != old_token and r.json()["mail_sent"] is False
    pub = TestClient(app)
    assert pub.get(f"/api/oeffentlich/fragebogen/{old_token}").status_code == 404      # alter Link ungültig
    assert pub.get(f"/api/oeffentlich/fragebogen/{new_token}").status_code == 200      # neuer Link gilt
    admin.delete(f"/api/personnel/einladungen/{inv['id']}")
    assert admin.post(f"/api/personnel/einladungen/{inv['id']}/erneut-senden").status_code == 409   # verworfen


def test_invite_requires_https(world, monkeypatch):
    import app.routers.fragebogen_link as F
    monkeypatch.setattr(F, "https_ok", lambda: False)
    r = world["admin"].post("/api/personnel/einladungen", json={"email": "x@example.de", "name": "X Y"})
    assert r.status_code == 409 and "HTTPS" in r.json()["detail"]
