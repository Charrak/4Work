"""Dienstplan: markierte Schichten über mehrere Wochen kopieren (Konflikte, Urlaub) und Änderungen anfragen."""
from datetime import date, datetime, timedelta


def _monday(weeks=2) -> date:
    d = date.today() + timedelta(days=7 * weeks)
    return d - timedelta(days=d.weekday())


def _shift(admin, uid, day: date, hour=8, hours=4):
    dept = admin.get("/api/departments").json()[0]["id"]
    s = datetime.combine(day, datetime.min.time()) + timedelta(hours=hour)
    r = admin.post("/api/shifts", json={"department_id": dept, "user_id": uid, "start": s.isoformat() + "Z",
                                        "end": (s + timedelta(hours=hours)).isoformat() + "Z", "ignore_warnings": True})
    assert r.status_code in (200, 201), r.text
    return r.json()


def test_copy_weeks_with_leave_conflict(world):
    admin, ids = world["admin"], world["ids"]
    mon = _monday()
    a = _shift(admin, ids["anna"], mon + timedelta(days=1))
    b = _shift(admin, ids["ben"], mon + timedelta(days=2))
    anna = world["new_client"]("anna@test.de")
    d = (mon + timedelta(days=8)).isoformat()           # Dienstag der Folgewoche
    l = anna.post("/api/leave", json={"start_date": d, "end_date": d, "kind": "vacation"}).json()
    admin.post(f"/api/leave/{l['id']}/decide", json={"approve": True})
    r = admin.post("/api/shifts/vervielfaeltigen/pruefen", json={"shift_ids": [a["id"], b["id"]], "offsets_days": [7, 14, 21]})
    assert r.status_code == 200, r.text
    res = r.json()
    assert len(res["items"]) == 6 and res["blocking"] == 1
    bad = next(i for i in res["items"] if i["blocking"])
    assert bad["problems"][0]["kind"] == "urlaub" and bad["user_id"] == ids["anna"]
    # ohne Lösung: nichts wird angelegt
    plain = [{k: i[k] for k in ("key", "department_id", "user_id", "start", "end", "break_minutes", "note")} for i in res["items"]]
    r = admin.post("/api/shifts/vervielfaeltigen", json={"items": plain})
    assert r.status_code == 409 and r.json()["detail"]["errors"][0]["key"] == bad["key"]
    # Konflikt im Bearbeitungsfenster gelöst: als offene Schicht
    for i in plain:
        if i["key"] == bad["key"]:
            i["user_id"] = None
    again = admin.post("/api/shifts/vervielfaeltigen/pruefen", json={"items": plain}).json()
    assert again["blocking"] == 0
    r = admin.post("/api/shifts/vervielfaeltigen", json={"items": [{**i, "ignore_warnings": True} for i in plain]})
    assert r.status_code == 201 and r.json()["created"] == 6
    rng = f"start={mon.isoformat()}T00:00:00Z&end={(mon + timedelta(days=28)).isoformat()}T00:00:00Z"
    shifts = admin.get(f"/api/shifts?{rng}").json()
    assert len(shifts) == 8 and sum(1 for s in shifts if s["user_id"] is None) == 1
    assert all(not s["published"] for s in shifts if s["id"] not in (a["id"], b["id"]))


def test_overlap_inside_batch(world):
    admin, ids = world["admin"], world["ids"]
    mon = _monday(5)
    s = _shift(admin, ids["ben"], mon)
    it = {"department_id": s["department_id"], "user_id": ids["ben"], "start": s["start"], "end": s["end"]}
    import json as _j
    nxt = lambda v: (datetime.fromisoformat(v.replace("Z", "")) + timedelta(days=7)).isoformat() + "Z"
    items = [{**it, "key": "x", "start": nxt(s["start"]), "end": nxt(s["end"])}, {**it, "key": "y", "start": nxt(s["start"]), "end": nxt(s["end"])}]
    res = admin.post("/api/shifts/vervielfaeltigen/pruefen", json={"items": items}).json()
    assert res["blocking"] == 2 and "Auswahl" in res["items"][0]["problems"][0]["text"]


def test_change_request_flow(world):
    admin, ids = world["admin"], world["ids"]
    mon = _monday(3)
    s = _shift(admin, ids["anna"], mon + timedelta(days=3))
    new_start = (datetime.fromisoformat(s["start"].replace("Z", "")) + timedelta(hours=2)).isoformat() + "Z"
    new_end = (datetime.fromisoformat(s["end"].replace("Z", "")) + timedelta(hours=2)).isoformat() + "Z"
    r = admin.post(f"/api/shifts/{s['id']}/aenderung", json={"start": new_start, "end": new_end, "message": "Kurs fällt aus, bitte später"})
    assert r.status_code == 201, r.text
    rng = f"start={mon.isoformat()}T00:00:00Z&end={(mon + timedelta(days=7)).isoformat()}T00:00:00Z"
    assert next(x for x in admin.get(f"/api/shifts?{rng}").json() if x["id"] == s["id"])["change_pending"] is True
    anna = world["new_client"]("anna@test.de")
    ben = world["new_client"]("ben@test.de")
    mine = anna.get("/api/shifts/aenderungen").json()
    assert len(mine) == 1 and mine[0]["message"].startswith("Kurs")
    assert ben.post(f"/api/shifts/aenderungen/{mine[0]['id']}/antwort", json={"accept": True}).status_code == 404
    assert anna.post(f"/api/shifts/aenderungen/{mine[0]['id']}/antwort", json={"accept": True}).json()["status"] == "accepted"
    moved = next(x for x in admin.get(f"/api/shifts?{rng}").json() if x["id"] == s["id"])
    assert moved["start"].startswith(new_start[:16]) and moved["change_pending"] is False
    assert anna.get("/api/shifts/aenderungen").json() == []
    assert admin.get("/api/shifts/aenderungen?alle=true").json()[0]["status"] == "accepted"


def test_change_request_declined_and_rules(world):
    admin, ids = world["admin"], world["ids"]
    mon = _monday(4)
    s = _shift(admin, ids["anna"], mon + timedelta(days=1))
    st = datetime.fromisoformat(s["start"].replace("Z", ""))
    body = {"start": (st + timedelta(hours=1)).isoformat() + "Z", "end": (st + timedelta(hours=5)).isoformat() + "Z"}
    assert admin.post(f"/api/shifts/{s['id']}/aenderung", json={"start": s["start"], "end": s["end"]}).status_code == 422
    anna = world["new_client"]("anna@test.de")
    d = (mon + timedelta(days=1)).isoformat()
    cid = admin.post(f"/api/shifts/{s['id']}/aenderung", json=body).json()["id"]
    assert anna.post(f"/api/shifts/aenderungen/{cid}/antwort", json={"accept": False, "comment": "Kann da nicht"}).json()["status"] == "declined"
    same = next(x for x in admin.get(f"/api/shifts?start={mon}T00:00:00Z&end={mon + timedelta(days=7)}T00:00:00Z").json() if x["id"] == s["id"])
    assert same["start"] == s["start"]
    assert world["new_client"]("ben@test.de").post(f"/api/shifts/{s['id']}/aenderung", json=body).status_code == 403
