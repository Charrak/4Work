"""Umsetzung des Prüfberichts (Stand 16.12.2026): Vier-Augen-Prinzip, Originalpause, Pausenhinweis,
Obergrenzen der Arbeitszeit, 24-Wochen-Ausgleich, Mindestfrist für Protokolle."""
from datetime import timedelta as td

from app.utils import utcnow


def _entry(uid, ci, co, approved=True):
    from app.db import SessionLocal
    from app.models import TimeEntry, User
    with SessionLocal() as db:
        t = db.get(User, uid).tenant_id
        db.add(TimeEntry(tenant_id=t, user_id=uid, clock_in=ci, clock_out=co, approved=approved))
        db.commit()


def _fmt(d):
    return d.strftime("%Y-%m-%dT%H:%M:%SZ")


def _own_entries(client, uid, now):
    rows = client.get(f"/api/time/entries?start={_fmt(now - td(days=30))}&end={_fmt(now + td(days=1))}"
                      f"&user_id={uid}&all=true").json()
    return rows


def test_eigene_zeit_nicht_aenderbar(world):
    """D1: auch wer Zeiten prüfen darf, ändert die eigenen nicht."""
    planer, pid = world["new_client"]("planer@test.de"), world["ids"]["planer"]
    now = utcnow()
    _entry(pid, now - td(hours=9), now - td(hours=1), approved=False)
    e = _own_entries(world["admin"], pid, now)[0]
    r = planer.patch(f"/api/time/entries/{e['id']}", json={"note": "eigene Änderung"})
    assert r.status_code == 403
    r = planer.request("DELETE", f"/api/time/entries/{e['id']}?reason=Testlöschung")
    assert r.status_code == 403


def test_fremde_zeit_bleibt_aenderbar_und_pause_original_gesichert(world):
    """D2: Pausenkorrektur sichert den ursprünglichen Wert; Vorgesetzte dürfen fremde Zeiten ändern."""
    admin, uid = world["admin"], world["ids"]["anna"]
    now = utcnow()
    _entry(uid, now - td(hours=9), now - td(hours=1), approved=False)
    e = _own_entries(admin, uid, now)[0]
    r = admin.patch(f"/api/time/entries/{e['id']}", json={"break_minutes": 30})
    assert r.status_code == 200, r.text
    assert r.json()["orig_break_taken_min"] is None
    r = admin.patch(f"/api/time/entries/{e['id']}", json={"break_minutes": 20})
    assert r.status_code == 200, r.text
    assert r.json()["orig_break_taken_min"] == 30
    r = admin.patch(f"/api/time/entries/{e['id']}", json={"break_minutes": 15})
    assert r.json()["orig_break_taken_min"] == 30   # Original bleibt beim ersten Wert


def test_pause_nicht_dokumentiert_wird_gezaehlt(world):
    """A1: mehr als 6 Stunden Anwesenheit ohne gestempelte Pause werden ausgewiesen."""
    admin, uid = world["admin"], world["ids"]["anna"]
    now = utcnow()
    _entry(uid, now - td(days=3, hours=9), now - td(days=3, hours=1))   # 8 h ohne Pause
    rep = admin.get(f"/api/reports/summary?start={_fmt(now - td(days=30))}&end={_fmt(now + td(days=1))}").json()
    a = next(x for x in rep["rows"] if x["name"] == "Anna")
    assert a["breaks_undocumented"] == 1
    assert rep["totals"]["breaks_undocumented"] >= 1


def test_tageshoechstwert_hoechstens_10_stunden(world):
    """B1: die Einstellung darf die gesetzliche Obergrenze von 10 Stunden nicht überschreiten."""
    admin = world["admin"]
    r = admin.put("/api/admin/settings", json={"values": {"max_daily_hours": "12"}})
    assert r.status_code == 422
    r = admin.put("/api/admin/settings", json={"values": {"max_daily_hours": "10"}})
    assert r.status_code == 200


def test_protokollfrist_mindestens_24_monate(world):
    """D6: eine eingestellte Protokollfrist gilt mindestens 24 Monate."""
    from app.db import SessionLocal
    from app.models import Setting, User
    from app.services.loeschfristen import get_rules
    with SessionLocal() as db:
        tid = db.get(User, world["ids"]["anna"]).tenant_id
        db.add(Setting(tenant_id=tid, key="loeschfrist_protokoll_monate", value="6"))
        db.commit()
        assert get_rules(db, tid)["loeschfrist_protokoll_monate"] == 24


def test_pin_mindestens_6_stellen(world):
    """D5: neue Terminal-PINs haben 6 Ziffern."""
    from tests.conftest import PW
    anna = world["new_client"]("anna@test.de")
    assert anna.put("/api/auth/terminal-pin", json={"pin": "4711", "password": PW}).status_code == 422


def test_protokoll_hash_kette_erkennt_aenderung(world):
    """D3: Änderungen am Protokoll fallen bei der Prüfung der Hash-Kette auf."""
    from app.db import SessionLocal
    from app.models import AuditLog
    admin = world["admin"]
    ok = admin.get("/api/admin/audit/verify").json()
    assert ok["ok"] is True and ok["geprueft"] > 0
    with SessionLocal() as db:
        row = db.query(AuditLog).filter(AuditLog.hash.is_not(None)).order_by(AuditLog.id.desc()).first()
        original = row.detail
        row.detail = original + " (manipuliert)"
        db.commit()
        tampered_id = row.id
    try:
        bad = admin.get("/api/admin/audit/verify").json()
        assert bad["ok"] is False and bad["erste_abweichung_id"] == tampered_id
    finally:
        with SessionLocal() as db:
            db.query(AuditLog).filter(AuditLog.id == tampered_id).update({"detail": original})
            db.commit()
    assert admin.get("/api/admin/audit/verify").json()["ok"] is True


def test_ruhezeit_hinweis_nach_korrektur(world):
    """B3: nach einer Korrektur meldet die Antwort Ruhezeitverstöße zu den Nachbareinträgen."""
    from datetime import datetime
    admin, uid = world["admin"], world["ids"]["anna"]
    base = datetime(2026, 11, 2, 7, 0)   # ein Montag, weit in der Vergangenheit
    _entry(uid, base, base + td(hours=8), approved=False)                       # 07:00–15:00
    _entry(uid, base + td(hours=17), base + td(hours=21), approved=False)       # 1 h Abstand
    rows = sorted(admin.get(f"/api/time/entries?start=2026-10-01T00:00:00Z&end=2026-12-01T00:00:00Z"
                            f"&user_id={uid}&all=true").json(), key=lambda x: x["id"])
    later = rows[-1]   # zweiter Eintrag (17:00–21:00)
    r = admin.patch(f"/api/time/entries/{later['id']}", json={"note": "korrigiert"})
    assert r.status_code == 200, r.text
    assert any("Ruhezeit" in w for w in r.json()["warnings"]), r.json()["warnings"]


def test_ersatzruhetag_offen_und_untersuchung(world):
    """Ersatzruhetag (§ 11 Abs. 3 ArbZG) und Untersuchung Nachtarbeit (§ 6 Abs. 3 ArbZG) werden ausgewiesen."""
    from datetime import date, datetime
    admin, uid = world["admin"], world["ids"]["anna"]
    today = utcnow().date()
    sunday = today - td(days=30)
    while sunday.weekday() != 6:
        sunday -= td(days=1)
    s = datetime(sunday.year, sunday.month, sunday.day, 8, 0)
    _entry(uid, s, s + td(hours=8), approved=False)                       # Sonntagsarbeit
    for k in range(1, 15):                                               # 14 Tage ohne freien Tag
        d = s + td(days=k)
        _entry(uid, d.replace(hour=8), d.replace(hour=9), approved=False)
    night = datetime(today.year, today.month, today.day, 22, 0) - td(days=20)  # Nachtschicht 23–05 Uhr
    _entry(uid, night, night + td(hours=6), approved=False)
    start = (utcnow() - td(days=60)).strftime("%Y-%m-%dT%H:%M:%SZ")
    end = (utcnow() + td(days=1)).strftime("%Y-%m-%dT%H:%M:%SZ")
    a = next(x for x in admin.get(f"/api/reports/summary?start={start}&end={end}").json()["rows"] if x["name"] == "Anna")
    assert a["ersatzruhe_offen"] == 1
    assert a["untersuchung_fehlt"] is True
    version = next(u for u in admin.get("/api/users").json() if u["id"] == uid)["version"]
    assert admin.patch(f"/api/users/{uid}", json={"version": version, "arbeitsmedizin_datum": today.isoformat()}).status_code == 200
    a = next(x for x in admin.get(f"/api/reports/summary?start={start}&end={end}").json()["rows"] if x["name"] == "Anna")
    assert a["untersuchung_fehlt"] is False


def test_behoerden_nachweis_csv(world):
    """F2: Nachweis je Person mit Einzeleinträgen und Hinweisen."""
    admin, uid = world["admin"], world["ids"]["anna"]
    now = utcnow()
    _entry(uid, now - td(days=5, hours=9), now - td(days=5, hours=1), approved=False)   # 8 h ohne Pause
    start = _fmt(now - td(days=30)); end = _fmt(now + td(days=1))
    r = admin.get(f"/api/reports/behoerde.csv?user_id={uid}&start={start}&end={end}")
    assert r.status_code == 200 and r.headers["content-type"].startswith("text/csv")
    text = r.content.decode("utf-8-sig")
    assert "Name;Anna" in text and "Datum;Beginn;Ende;Pause_min" in text
    assert "Pause nicht gestempelt" in text
