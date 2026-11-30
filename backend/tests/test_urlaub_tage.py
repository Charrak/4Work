"""Einzelne Urlaubstage: Arbeitstage laut Vertrag plus Tage mit geplanter Schicht (z. B. Samstag)."""
from datetime import date, datetime, timedelta


def _next(wd: int) -> date:
    d = date.today() + timedelta(days=1)
    while d.weekday() != wd:
        d += timedelta(days=1)
    return d


def test_single_weekday(world):
    anna = world["new_client"]("anna@test.de")
    d = _next(2).isoformat()
    assert anna.get(f"/api/leave/vorschau?start={d}&end={d}").json()["days"] == 1
    r = anna.post("/api/leave", json={"start_date": d, "end_date": d, "kind": "vacation"})
    assert r.status_code == 201 and r.json()["days"] == 1


def test_saturday_without_and_with_shift(world):
    admin, uid = world["admin"], world["ids"]["anna"]
    anna = world["new_client"]("anna@test.de")
    sat = _next(5)
    p = anna.get(f"/api/leave/vorschau?start={sat}&end={sat}").json()
    assert p["days"] == 0 and "kein Arbeitstag" in p["message"] and "Mo, Di, Mi, Do, Fr" in p["message"]
    r = anna.post("/api/leave", json={"start_date": sat.isoformat(), "end_date": sat.isoformat(), "kind": "vacation"})
    assert r.status_code == 422 and "Sa, " in r.json()["detail"]
    dept = admin.get("/api/departments").json()[0]["id"]
    start = datetime.combine(sat, datetime.min.time()) + timedelta(hours=8)
    s = admin.post("/api/shifts", json={"department_id": dept, "user_id": uid, "start": start.isoformat() + "Z",
                                        "end": (start + timedelta(hours=5)).isoformat() + "Z", "ignore_warnings": True})
    assert s.status_code in (200, 201), s.text
    assert anna.get(f"/api/leave/vorschau?start={sat}&end={sat}").json()["days"] == 1
    r = anna.post("/api/leave", json={"start_date": sat.isoformat(), "end_date": sat.isoformat(), "kind": "vacation"})
    assert r.status_code == 201 and r.json()["days"] == 1
    assert anna.get("/api/leave/balance").json()["pending"] == 1
