"""Nach der Erstanmeldung muss ein eigenes Passwort gesetzt werden; Feiertage je Bundesland; Mail-Status."""
from datetime import date

from fastapi.testclient import TestClient

from app.main import app
from tests.conftest import PW, login


def test_first_login_must_change_password(world):
    admin = world["admin"]
    r = admin.post("/api/users", json={"email": "neu@test.de", "name": "Neu Ling", "password": PW, "role": "benutzer"})
    assert r.status_code == 201
    c = TestClient(app)
    me = login(c, "neu@test.de", keep_pw_flag=True)
    assert me["must_change_password"] is True
    assert c.get("/api/shifts?start=2026-01-01T00:00:00Z&end=2026-01-08T00:00:00Z").status_code == 403
    assert c.get("/api/auth/me").status_code == 200
    assert c.post("/api/auth/change-password", json={"current_password": PW, "new_password": PW}).status_code == 400
    r = c.post("/api/auth/change-password", json={"current_password": PW, "new_password": "Mein-eigenes-PW-42"})
    assert r.status_code == 200 and r.json()["must_change_password"] is False
    assert c.get("/api/shifts?start=2026-01-01T00:00:00Z&end=2026-01-08T00:00:00Z").status_code == 200


def test_holidays_by_state(world):
    admin = world["admin"]
    from app.holidays import holidays_for
    assert date(2026, 11, 18) in holidays_for(2026, "SN")       # Buß- und Bettag
    assert date(2026, 6, 4) in holidays_for(2026, "NW") and date(2026, 6, 4) not in holidays_for(2026, "NI")
    assert admin.put("/api/admin/settings", json={"values": {"bundesland": "XX"}}).status_code == 422
    assert admin.put("/api/admin/settings", json={"values": {"bundesland": "BY"}}).status_code == 200
    f = admin.get("/api/leave/feiertage?start=2026-01-01&end=2026-01-31").json()
    assert f["state"] == "BY" and [h["name"] for h in f["days"]] == ["Neujahr", "Heilige Drei Könige"]
    admin.put("/api/admin/settings", json={"values": {"bundesland": "NW"}})
    assert [h["name"] for h in admin.get("/api/leave/feiertage?start=2026-01-01&end=2026-01-31").json()["days"]] == ["Neujahr"]


def test_mail_status_and_test(world):
    admin = world["admin"]
    st = admin.get("/api/admin/mail").json()
    assert st["configured"] is False
    r = admin.post("/api/admin/mail/test")
    assert r.status_code == 200 and r.json()["ok"] is False and "nicht eingerichtet" in r.json()["message"]


def test_welcome_mail_without_smtp(world):
    admin, ids = world["admin"], world["ids"]
    r = admin.post(f"/api/users/{ids['anna']}/willkommen", json={"start_password": "abc-123-XYZ", "pin": "4711"})
    assert r.status_code == 200 and r.json()["ok"] is False and "SMTP" in r.json()["message"]
    from app.routers.users import welcome_text
    from app.db import SessionLocal
    from app.models import User
    with SessionLocal() as db:
        a, t = db.get(User, ids["anna"]), db.query(User).filter(User.email == "admin@test.de").one()
        subj, text = welcome_text(db, t, a, "abc-123-XYZ", "4711")
    assert "Willkommen" in subj and "abc-123-XYZ" in text and "4711" in text and "anna@test.de" in text
