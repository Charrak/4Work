"""Eigener Abrechnungsrhythmus für Aushilfen (z. B. vom 16. bis zum 15.)."""
from datetime import date, datetime

from app.db import SessionLocal
from app.models import Shift, User


def _casual(world, name="ben"):
    admin, ids = world["admin"], world["ids"]
    r = admin.patch(f"/api/users/{ids[name]}", json={"version": 1, "is_casual": True, "is_minijob": True, "hourly_rate": 15})
    assert r.status_code == 200, r.text


def test_setting_and_zeitraum_endpoint(world):
    admin = world["admin"]
    _casual(world)
    z = admin.get("/api/reports/zeitraum").json()
    assert z == {"start_day": 15, "start_day_casual": 15, "mine": 15}       # Standard: wie alle
    assert admin.put("/api/admin/settings", json={"values": {"period_start_day_casual": "29"}}).status_code == 422
    assert admin.put("/api/admin/settings", json={"values": {"period_start_day_casual": "x"}}).status_code == 422
    assert admin.put("/api/admin/settings", json={"values": {"period_start_day_casual": "16"}}).status_code == 200
    assert admin.get("/api/admin/settings").json()["period_start_day_casual"] == "16"
    assert admin.get("/api/reports/zeitraum").json() == {"start_day": 15, "start_day_casual": 16, "mine": 15}
    ben = world["new_client"]("ben@test.de")
    assert ben.get("/api/reports/zeitraum").json()["mine"] == 16
    assert world["new_client"]("anna@test.de").get("/api/reports/zeitraum").json()["mine"] == 15
    # zurück auf „wie alle anderen“
    assert admin.put("/api/admin/settings", json={"values": {"period_start_day_casual": ""}}).status_code == 200
    assert ben.get("/api/reports/zeitraum").json()["mine"] == 15


def test_hours_overview_uses_casual_period(world):
    admin, ids = world["admin"], world["ids"]
    _casual(world)
    admin.put("/api/admin/settings", json={"values": {"period_start_day_casual": "16"}})
    with SessionLocal() as db:
        t = db.get(User, ids["ben"]).tenant_id
        # 15.03. gehört für Aushilfen noch zum Zeitraum 16.02.–15.03., für alle anderen schon zu 15.03.–14.04.
        for uid in (ids["ben"], ids["anna"]):
            db.add(Shift(tenant_id=t, department_id=world["dept"], user_id=uid,
                         start=datetime(2030, 3, 15, 8), end=datetime(2030, 3, 15, 12), break_minutes=0))
        db.commit()
    h = admin.get("/api/autoplan/hours?day=2030-03-20").json()
    assert (h["period_start"], h["period_end"], h["start_day_casual"]) == ("2030-03-15", "2030-04-14", 16)
    rows = {p["user_id"]: p for p in h["people"]}
    assert (rows[ids["ben"]]["period_start"], rows[ids["ben"]]["period_end"]) == ("2030-03-16", "2030-04-15")
    assert rows[ids["ben"]]["gesamt_h"] == 0.0                # 15.03. zählt beim Vorzeitraum
    assert rows[ids["anna"]]["gesamt_h"] == 4.0
    h2 = admin.get("/api/autoplan/hours?day=2030-03-15").json()
    rows2 = {p["user_id"]: p for p in h2["people"]}
    assert rows2[ids["ben"]]["period_start"] == "2030-02-16" and rows2[ids["ben"]]["gesamt_h"] == 4.0


def test_autoplan_reports_casual_periods(world):
    admin, ids = world["admin"], world["ids"]
    _casual(world)
    admin.put("/api/admin/settings", json={"values": {"period_start_day_casual": "16"}})
    body = {"department_id": world["dept"], "start": "2030-03-11", "end": "2030-03-22",
            "user_ids": [ids["anna"], ids["ben"]],
            "slots": [{"weekdays": [0, 1, 2, 3, 4], "start_time": "08:00", "end_time": "12:00"}]}
    r = admin.post("/api/autoplan", json=body)
    assert r.status_code == 200, r.text
    res = r.json()
    assert res["start_day_casual"] == 16
    ben = sorted((p["period_start"], p["period_end"]) for p in res["people"] if p["user_id"] == ids["ben"])
    anna = sorted((p["period_start"], p["period_end"]) for p in res["people"] if p["user_id"] == ids["anna"])
    assert ben == [("2030-02-16", "2030-03-15"), ("2030-03-16", "2030-04-15")]
    assert anna == [("2030-02-15", "2030-03-14"), ("2030-03-15", "2030-04-14")]


def test_summary_marks_casual(world):
    _casual(world)
    rows = world["admin"].get("/api/reports/summary?start=2030-01-01T00:00:00Z&end=2030-02-01T00:00:00Z").json()["rows"]
    assert {r["name"]: r["is_casual"] for r in rows}["Ben"] is True
    assert {r["name"]: r["is_casual"] for r in rows}["Anna"] is False
