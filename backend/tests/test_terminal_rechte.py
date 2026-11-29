"""Rechte pro Person, NFC-Bänder und Studio-Terminal (Kommen, Pause, Pause zurück, Feierabend)."""


def test_user_rights_overrides(world):
    admin, ids = world["admin"], world["ids"]
    r = admin.get(f"/api/users/{ids['anna']}/rechte").json()
    assert "time.clock" in r["role_permissions"] and r["overrides"] == {}
    r = admin.put(f"/api/users/{ids['anna']}/rechte", json={"overrides": {"reports.view": True, "chat.use": False}})
    assert r.status_code == 200, r.text
    eff = r.json()["effective"]
    assert "reports.view" in eff and "chat.use" not in eff
    anna = world["new_client"]("anna@test.de")
    me = anna.get("/api/auth/me").json()
    assert "reports.view" in me["permissions"] and "chat.use" not in me["permissions"]
    assert admin.put(f"/api/users/{ids['anna']}/rechte", json={"overrides": {"gibts.nicht": True}}).status_code == 422
    assert anna.put(f"/api/users/{ids['ben']}/rechte", json={"overrides": {}}).status_code == 403
    me_admin = admin.get("/api/auth/me").json()
    assert admin.put(f"/api/users/{me_admin['id']}/rechte", json={"overrides": {"chat.use": False}}).status_code == 422


def test_nfc_terminal_cycle(world):
    admin, ids = world["admin"], world["ids"]
    assert admin.post(f"/api/users/{ids['anna']}/nfc", json={"uid": "04:A2:3B:9C", "label": "blaues Band"}).status_code == 201
    assert admin.post(f"/api/users/{ids['ben']}/nfc", json={"uid": "04a23b9c"}).status_code == 409   # gleiches Band
    term = admin.post("/api/terminals", json={"name": "Empfang"}).json()
    from fastapi.testclient import TestClient
    from app.main import app
    dev = TestClient(app)
    h = {"X-Terminal-Token": term["token"]}
    assert dev.get("/api/terminal/info", headers=h).json()["name"] == "Empfang"
    assert dev.post("/api/terminal/tap", json={"uid": "x"}, headers={"X-Terminal-Token": "falsch"}).status_code == 401
    assert dev.post("/api/terminal/tap", json={"uid": "DEADBEEF"}, headers=h).status_code == 404
    import app.routers.terminal as T
    from datetime import timedelta
    T.DOUBLE_TAP = timedelta(seconds=0)
    r1 = dev.post("/api/terminal/tap", json={"uid": "04A23B9C"}, headers=h).json()
    assert r1["action"] == "in" and r1["name"] == "Anna"
    r2 = dev.post("/api/terminal/tap", json={"uid": "04 A2 3B 9C"}, headers=h).json()
    assert r2["action"] == "break_start" and r2["can_go"] is True
    r3 = dev.post("/api/terminal/tap", json={"uid": "04A23B9C"}, headers=h).json()
    assert r3["action"] == "break_end"
    r4 = dev.post("/api/terminal/tap", json={"uid": "04A23B9C"}, headers=h).json()
    assert r4["action"] == "break_start"
    out = dev.post("/api/terminal/gehen", json={"uid": "04A23B9C"}, headers=h).json()
    assert out["action"] == "out"
    anna = world["new_client"]("anna@test.de")
    assert anna.get("/api/time/status").json()["clocked_in"] is False
    T.DOUBLE_TAP = timedelta(seconds=4)
    dev.post("/api/terminal/tap", json={"uid": "04A23B9C"}, headers=h)
    assert dev.post("/api/terminal/tap", json={"uid": "04A23B9C"}, headers=h).json()["action"] == "ignored"
    tid = admin.get("/api/terminals").json()[0]["id"]
    admin.delete(f"/api/terminals/{tid}")
    assert dev.get("/api/terminal/info", headers=h).status_code == 401
    tags = admin.get(f"/api/users/{ids['anna']}/nfc").json()
    assert tags[0]["label"] == "blaues Band" and tags[0]["last_used"]


def test_terminal_respects_rights(world):
    admin, ids = world["admin"], world["ids"]
    admin.post(f"/api/users/{ids['ben']}/nfc", json={"uid": "11223344"})
    admin.put(f"/api/users/{ids['ben']}/rechte", json={"overrides": {"time.clock": False}})
    term = admin.post("/api/terminals", json={"name": "Tablet"}).json()
    from fastapi.testclient import TestClient
    from app.main import app
    r = TestClient(app).post("/api/terminal/tap", json={"uid": "11223344"}, headers={"X-Terminal-Token": term["token"]})
    assert r.status_code == 403
