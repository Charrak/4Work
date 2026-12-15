"""Vorgesetzte: Anträge landen bei der/dem Vorgesetzten, können weitergeleitet werden, Verlauf für Mitarbeiter sichtbar."""
from datetime import date, timedelta


def _day(n=10) -> date:
    d = date.today() + timedelta(days=n)
    from app.holidays import is_holiday
    while d.weekday() > 4 or is_holiday(d):   # Wochenende und Feiertage (z. B. 25.12.) sind keine Urlaubstage
        d += timedelta(days=1)
    return d


def _set_sup(admin, uid, sup):
    u = next(x for x in admin.get("/api/users").json() if x["id"] == uid)
    return admin.patch(f"/api/users/{uid}", json={"version": u["version"], "supervisor_id": sup})


def test_supervisor_rules(world):
    admin, ids = world["admin"], world["ids"]
    assert _set_sup(admin, ids["anna"], ids["ben"]).status_code == 422          # Ben darf nicht genehmigen
    assert _set_sup(admin, ids["anna"], ids["anna"]).status_code == 422         # nicht sich selbst
    r = _set_sup(admin, ids["anna"], ids["planer"])
    assert r.status_code == 200 and r.json()["supervisor_id"] == ids["planer"]
    me = admin.get("/api/auth/me").json()
    assert _set_sup(admin, ids["planer"], me["id"]).status_code == 200
    assert _set_sup(admin, me["id"], ids["planer"]).status_code == 422          # Schleife
    assert _set_sup(admin, ids["anna"], None).json()["supervisor_id"] is None


def test_request_goes_to_supervisor_and_forward(world):
    admin, ids = world["admin"], world["ids"]
    _set_sup(admin, ids["anna"], ids["planer"])
    anna = world["new_client"]("anna@test.de")
    planer = world["new_client"]("planer@test.de")
    d = _day().isoformat()
    l = anna.post("/api/leave", json={"start_date": d, "end_date": d, "kind": "vacation"}).json()
    assert l["approver_id"] == ids["planer"] and l["approver_name"] == "Paul Planer"
    names = [a["name"] for a in planer.get("/api/leave/genehmiger").json()]
    assert "Admin" in names and "Paul Planer" in names and "Anna" not in names
    assert anna.get("/api/leave/genehmiger").status_code == 403
    me = admin.get("/api/auth/me").json()
    r = planer.post(f"/api/leave/{l['id']}/weiterleiten", json={"to_user_id": me["id"], "comment": "Bitte du, ich bin selbst im Urlaub"})
    assert r.status_code == 200 and r.json()["approver_name"] == "Admin"
    assert planer.post(f"/api/leave/{l['id']}/weiterleiten", json={"to_user_id": ids["ben"]}).status_code == 422
    assert planer.post(f"/api/leave/{l['id']}/weiterleiten", json={"to_user_id": ids["anna"]}).status_code == 422
    assert anna.post(f"/api/leave/{l['id']}/weiterleiten", json={"to_user_id": me["id"]}).status_code == 403
    mine = anna.get("/api/leave").json()[0]
    assert mine["approver_name"] == "Admin" and mine["status"] == "pending"
    admin.post(f"/api/leave/{l['id']}/decide", json={"approve": True, "comment": "Schönen Urlaub"})
    h = anna.get(f"/api/leave/{l['id']}/verlauf").json()
    assert [e["action"] for e in h] == ["created", "forwarded", "approved"]
    assert h[0]["to"] == "Paul Planer" and h[1]["by"] == "Paul Planer" and h[1]["to"] == "Admin" and "Urlaub" in h[1]["comment"]
    assert world["new_client"]("ben@test.de").get(f"/api/leave/{l['id']}/verlauf").status_code == 404
    assert planer.post(f"/api/leave/{l['id']}/weiterleiten", json={"to_user_id": ids["planer"]}).status_code == 409


def test_without_supervisor_open_for_all(world):
    anna = world["new_client"]("anna@test.de")
    d = _day(20).isoformat()
    l = anna.post("/api/leave", json={"start_date": d, "end_date": d, "kind": "vacation"}).json()
    assert l["approver_id"] is None
