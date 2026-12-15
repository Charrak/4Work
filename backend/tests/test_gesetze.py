"""Gesetzliche Vorgaben: Mindestlohn/Minijob-Grenze mit Stichtag, Arbeit auf Abruf (§ 12 TzBfG),
Aufzeichnungspflicht (§ 17 MiLoG), zeitversetzte Abrechnung bei eigenem Aushilfen-Zeitraum."""
from datetime import date, datetime, timedelta, timezone

from app.db import SessionLocal
from app.models import Shift, TimeEntry, User
from app.services.limits import legal_on, minijob_limit_on, minimum_wage_on, next_legal_change


def _tenant(uid):
    with SessionLocal() as db:
        return db.get(User, uid).tenant_id


def test_legal_values_by_date(world):
    assert legal_on(date(2026, 12, 31)) == (13.90, 603.0)
    assert legal_on(date(2027, 1, 1)) == (14.60, 633.0)
    assert next_legal_change(date(2026, 12, 15))[0] == date(2027, 1, 1)
    admin, t = world["admin"], _tenant(world["ids"]["anna"])
    # alte gesetzliche Grenze in den Einstellungen wächst mit dem Gesetz mit
    admin.put("/api/admin/settings", json={"values": {"minijob_limit": "603", "minimum_wage": "13.9"}})
    with SessionLocal() as db:
        assert minijob_limit_on(db, t, date(2027, 1, 15)) == 633.0
        assert minimum_wage_on(db, t, date(2027, 1, 15)) == 14.60
        assert minijob_limit_on(db, t, date(2027, 1, 15), personal=700) == 633.0   # nie über dem Gesetz
        assert minijob_limit_on(db, t, date(2027, 1, 15), personal=400) == 400.0   # bewusst niedriger: gilt


def _future(days, hh=8):
    d = datetime.now(timezone.utc).replace(tzinfo=None, minute=0, second=0, microsecond=0) + timedelta(days=days)
    return d.replace(hour=hh)


def test_casual_call_rules_section_12(world):
    admin, ids, dept = world["admin"], world["ids"], world["dept"]
    admin.patch(f"/api/users/{ids['ben']}", json={"version": 1, "is_casual": True, "weekly_hours": 8, "work_days": "1234567"})
    s = _future(2)
    r = admin.post("/api/shifts", json={"department_id": dept, "user_id": ids["ben"],
                                        "start": s.isoformat() + "Z", "end": (s + timedelta(hours=4)).isoformat() + "Z"})
    assert r.status_code == 422 and "4 Tage" in r.json()["detail"]["message"]
    s = _future(20)
    r = admin.post("/api/shifts", json={"department_id": dept, "user_id": ids["ben"],
                                        "start": s.isoformat() + "Z", "end": (s + timedelta(hours=2)).isoformat() + "Z"})
    assert r.status_code == 422 and "3 Stunden" in r.json()["detail"]["message"]
    r = admin.post("/api/shifts", json={"department_id": dept, "user_id": ids["ben"],
                                        "start": s.isoformat() + "Z", "end": (s + timedelta(hours=3)).isoformat() + "Z"})
    assert r.status_code == 201, r.text
    # Stammkraft: keine Abruf-Regeln
    s2 = _future(2, 14)
    r = admin.post("/api/shifts", json={"department_id": dept, "user_id": ids["anna"],
                                        "start": s2.isoformat() + "Z", "end": (s2 + timedelta(hours=2)).isoformat() + "Z"})
    assert r.status_code == 201, r.text


def test_report_legal_hints(world):
    admin, ids, dept = world["admin"], world["ids"], world["dept"]
    admin.patch(f"/api/users/{ids['ben']}", json={"version": 1, "is_casual": True, "is_minijob": True,
                                                  "hourly_rate": 14.0, "rate_valid_from": "2019-01-01"})
    t = _tenant(ids["ben"])
    past = datetime.now(timezone.utc).replace(tzinfo=None) - timedelta(days=10)
    with SessionLocal() as db:
        db.add(Shift(tenant_id=t, department_id=dept, user_id=ids["ben"], start=past, end=past + timedelta(hours=4),
                     break_minutes=0))
        db.commit()
    q = f"start={(past - timedelta(days=5)).date()}T00:00:00Z&end={(past + timedelta(days=5)).date()}T00:00:00Z"
    hints = admin.get(f"/api/reports/summary?{q}").json()["hinweise"]
    laws = {h["law"] for h in hints}
    assert "§ 12 Abs. 1 TzBfG" in laws                       # Aushilfe ohne Wochenstunden
    assert "§ 17 MiLoG" in laws                              # geplant, nach 7 Tagen nicht erfasst
    assert any("Ben" in h["text"] for h in hints if h["law"] == "§ 17 MiLoG")
    # mit Erfassung verschwindet der Hinweis
    with SessionLocal() as db:
        db.add(TimeEntry(tenant_id=t, user_id=ids["ben"], clock_in=past, clock_out=past + timedelta(hours=4), approved=True))
        db.commit()
    hints = admin.get(f"/api/reports/summary?{q}").json()["hinweise"]
    assert "§ 17 MiLoG" not in {h["law"] for h in hints}
    # Planer ohne Lohnrecht sieht keine Beträge in den Hinweisen
    planer = world["new_client"]("planer@test.de")
    for h in planer.get(f"/api/reports/summary?{q}").json()["hinweise"]:
        assert "€)" not in h["text"]


def test_minijob_months_follow_casual_period(world):
    admin, ids = world["admin"], world["ids"]
    admin.patch(f"/api/users/{ids['ben']}", json={"version": 1, "is_casual": True, "is_minijob": True,
                                                  "hourly_rate": 15.0, "rate_valid_from": "2019-01-01"})
    admin.put("/api/admin/settings", json={"values": {"minijob_limit": "100"}})
    t = _tenant(ids["ben"])
    with SessionLocal() as db:
        for d in (14, 20):   # je 4 h × 15 € = 60 €
            db.add(TimeEntry(tenant_id=t, user_id=ids["ben"], clock_in=datetime(2030, 1, d, 8),
                             clock_out=datetime(2030, 1, d, 12), approved=True))
        db.commit()
    q = "start=2030-01-01T00:00:00Z&end=2030-02-01T00:00:00Z"
    ben = lambda: next(r for r in admin.get(f"/api/reports/summary?{q}").json()["rows"] if r["name"] == "Ben")  # noqa: E731
    assert ben()["minijob_months_over"] == 1                 # Kalendermonat Januar: 120 € > 100 €
    admin.put("/api/admin/settings", json={"values": {"period_start_day_casual": "16"}})
    assert ben()["minijob_months_over"] == 0                 # 14.01. → Zeitraum bis 15.01., 20.01. → bis 15.02.
