"""Genehmigter Urlaub wird in den Dienstplan übertragen: Schichten werden frei, Abwesenheit ist mit dem Antrag verknüpft."""
from datetime import date, datetime, timedelta


def _next(wd: int) -> date:
    d = date.today() + timedelta(days=7)
    while d.weekday() != wd:
        d += timedelta(days=1)
    return d


def _shift(admin, uid, day: date, hour=8):
    dept = admin.get("/api/departments").json()[0]["id"]
    start = datetime.combine(day, datetime.min.time()) + timedelta(hours=hour)
    r = admin.post("/api/shifts", json={"department_id": dept, "user_id": uid, "start": start.isoformat() + "Z",
                                        "end": (start + timedelta(hours=4)).isoformat() + "Z", "ignore_warnings": True})
    assert r.status_code in (200, 201), r.text
    return r.json()["id"]


def test_approve_releases_shifts_and_links(world):
    admin, uid = world["admin"], world["ids"]["anna"]
    anna = world["new_client"]("anna@test.de")
    mon = _next(0)
    inside = _shift(admin, uid, mon + timedelta(days=1))
    outside = _shift(admin, uid, mon + timedelta(days=7))
    l = anna.post("/api/leave", json={"start_date": mon.isoformat(), "end_date": (mon + timedelta(days=4)).isoformat(), "kind": "vacation"}).json()
    r = admin.post(f"/api/leave/{l['id']}/decide", json={"approve": True})
    assert r.status_code == 200 and r.json()["released_shifts"] == 1
    rng = f"start={mon.isoformat()}T00:00:00Z&end={(mon + timedelta(days=9)).isoformat()}T00:00:00Z"
    shifts = {s["id"]: s for s in admin.get(f"/api/shifts?{rng}").json()}
    assert shifts[inside]["user_id"] is None and "Urlaub" in shifts[inside]["note"]
    assert shifts[outside]["user_id"] == uid
    ab = admin.get(f"/api/leave/absences?start={mon}&end={mon + timedelta(days=6)}").json()
    assert any(a["leave_id"] == l["id"] and a["user_id"] == uid for a in ab)
    # Person kann im Urlaub nicht wieder eingeplant werden
    dept = admin.get("/api/departments").json()[0]["id"]
    s = datetime.combine(mon + timedelta(days=2), datetime.min.time()) + timedelta(hours=8)
    again = admin.post("/api/shifts", json={"department_id": dept, "user_id": uid, "start": s.isoformat() + "Z",
                                            "end": (s + timedelta(hours=4)).isoformat() + "Z", "ignore_warnings": True})
    assert again.status_code == 409


def test_reject_keeps_shifts(world):
    admin, uid = world["admin"], world["ids"]["anna"]
    anna = world["new_client"]("anna@test.de")
    mon = _next(0) + timedelta(days=14)
    sid = _shift(admin, uid, mon)
    l = anna.post("/api/leave", json={"start_date": mon.isoformat(), "end_date": mon.isoformat(), "kind": "vacation"}).json()
    r = admin.post(f"/api/leave/{l['id']}/decide", json={"approve": False})
    assert r.json()["released_shifts"] == 0
    rng = f"start={mon.isoformat()}T00:00:00Z&end={(mon + timedelta(days=1)).isoformat()}T00:00:00Z"
    assert next(s for s in admin.get(f"/api/shifts?{rng}").json() if s["id"] == sid)["user_id"] == uid
