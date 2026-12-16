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


def test_terminal_without_band_pin(world):
    admin, ids = world["admin"], world["ids"]
    anna = world["new_client"]("anna@test.de")
    from tests.conftest import PW
    assert anna.put("/api/auth/terminal-pin", json={"pin": "1234", "password": PW}).status_code == 422   # zu kurz (D5: 6 Ziffern)
    assert anna.put("/api/auth/terminal-pin", json={"pin": "471183", "password": "falsch"}).status_code == 400
    assert anna.put("/api/auth/terminal-pin", json={"pin": "471183", "password": PW}).json()["has_pin"] is True
    assert admin.put(f"/api/users/{ids['ben']}/terminal-pin", json={"pin": "835294"}).status_code == 200
    term = admin.post("/api/terminals", json={"name": "Empfang"}).json()
    from fastapi.testclient import TestClient
    from app.main import app
    dev, h = TestClient(app), {"X-Terminal-Token": term["token"]}
    people = dev.get("/api/terminal/personen", headers=h).json()
    assert {p["label"] for p in people} == {"Anna", "Ben"}
    assert dev.post("/api/terminal/pin", json={"user_id": ids["anna"], "pin": "0000"}, headers=h).status_code == 401
    r = dev.post("/api/terminal/pin", json={"user_id": ids["anna"], "pin": "471183"}, headers=h).json()
    assert r["action"] == "in" and r["name"] == "Anna"
    assert dev.post("/api/terminal/pin", json={"user_id": ids["anna"], "pin": "471183"}, headers=h).json()["action"] == "break_start"
    out = dev.post("/api/terminal/gehen", json={"user_id": ids["anna"], "pin": "471183"}, headers=h).json()
    assert out["action"] == "out"
    for _ in range(5):
        dev.post("/api/terminal/pin", json={"user_id": ids["ben"], "pin": "1111"}, headers=h)
    assert dev.post("/api/terminal/pin", json={"user_id": ids["ben"], "pin": "835294"}, headers=h).status_code == 429
    assert anna.delete("/api/auth/terminal-pin").json()["has_pin"] is False


def test_band_schreibweisen_usb_und_handy():
    """USB-Leser (Dezimal, evtl. umgekehrte Bytes) und Handy-NFC (Hex mit Doppelpunkten) erkennen dasselbe Band."""
    from app.routers.terminal import uid_variants
    hexform = uid_variants("04:A2:3B:9C")
    assert hexform & uid_variants(str(int("04A23B9C", 16)))              # Dezimal, gleiche Reihenfolge
    assert hexform & uid_variants(str(int("9C3BA204", 16)).zfill(10))    # Dezimal, umgekehrt, 10-stellig
    assert hexform & uid_variants("9C3BA204")                             # Hex umgekehrt
    assert not (hexform & uid_variants("11:22:33:44"))



def test_terminal_zeigt_tagesstand(world, monkeypatch):
    """Nach dem Antippen sieht man, wann gestempelt wurde (Kommen, Pause, bisher gearbeitet)."""
    from datetime import timedelta
    import app.routers.terminal as T
    monkeypatch.setattr(T, "DOUBLE_TAP", timedelta(seconds=30))
    admin, ids = world["admin"], world["ids"]
    r = admin.post(f"/api/users/{ids['anna']}/nfc", json={"uid": "04:A2:3B:9C", "label": "Band"})
    assert r.status_code == 201, r.text
    tok = admin.post("/api/terminals", json={"name": "Empfang"}).json()["token"]
    from fastapi.testclient import TestClient
    from app.main import app
    term = TestClient(app)
    term.headers["X-Terminal-Token"] = tok
    a = term.post("/api/terminal/tap", json={"uid": "0077740956"})      # USB-Leser, Dezimal, umgekehrt
    assert a.status_code == 200, a.text
    j = a.json()
    assert j["action"] == "in" and j["heute"]["kommen"] == j["at"] and j["heute"]["bisher"] == "0:00 h"
    again = term.post("/api/terminal/tap", json={"uid": "04A23B9C"}).json()  # Doppel-Tippen
    assert again["action"] == "ignored" and again["at"] == j["at"] and again["heute"]["kommen"] == j["at"]
