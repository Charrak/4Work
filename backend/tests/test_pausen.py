"""Pausen mit Uhrzeit im Dienstplan nach § 4 ArbZG / § 11 JArbSchG."""
from app.services.rules import break_warnings, required_break
from datetime import datetime


def test_required_break():
    assert required_break(6 * 60) == 0 and required_break(6 * 60 + 1) == 30
    assert required_break(9 * 60 + 1) == 45
    assert required_break(4.5 * 60 + 1, minor=True) == 30 and required_break(6 * 60 + 1, minor=True) == 60


def test_break_warnings():
    s, e = datetime(2030, 3, 4, 8), datetime(2030, 3, 4, 16)
    assert break_warnings(s, e, 30, datetime(2030, 3, 4, 12)) == []
    assert any("zu kurz" in w for w in break_warnings(s, e, 15, datetime(2030, 3, 4, 12)))
    assert any("am Stück" in w for w in break_warnings(s, datetime(2030, 3, 4, 18), 30, datetime(2030, 3, 4, 8, 30)))


def test_shift_with_break_position(world):
    admin, ids = world["admin"], world["ids"]
    r = admin.post("/api/shifts", json={"department_id": world["dept"], "user_id": ids["anna"],
                                        "start": "2030-03-04T07:00:00Z", "end": "2030-03-04T15:00:00Z",
                                        "break_minutes": 30, "break_start": "2030-03-04T11:00:00Z"})
    assert r.status_code == 201, r.text
    assert r.json()["break_start"].startswith("2030-03-04T11:00")
    # Pause außerhalb der Schicht wird abgelehnt
    bad = admin.post("/api/shifts", json={"department_id": world["dept"], "user_id": ids["ben"],
                                          "start": "2030-03-04T07:00:00Z", "end": "2030-03-04T15:00:00Z",
                                          "break_minutes": 30, "break_start": "2030-03-04T16:00:00Z"})
    assert bad.status_code == 422
    # Zu kurze Pause → Planungshinweis
    w = admin.post("/api/shifts", json={"department_id": world["dept"], "user_id": ids["ben"],
                                        "start": "2030-03-05T07:00:00Z", "end": "2030-03-05T15:00:00Z",
                                        "break_minutes": 15, "break_start": "2030-03-05T11:00:00Z"})
    assert w.status_code == 422 and any("zu kurz" in x for x in w.json()["detail"]["warnings"])
    # Verschieben schiebt die Pause mit
    s = r.json()
    m = admin.patch(f"/api/shifts/{s['id']}", json={"start": "2030-03-04T08:00:00Z", "end": "2030-03-04T16:00:00Z",
                                                    "version": s["version"]})
    assert m.status_code == 200, m.text
    assert m.json()["break_start"].startswith("2030-03-04T12:00")
