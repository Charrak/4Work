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
