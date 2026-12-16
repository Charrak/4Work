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
    # In der App eintragen: Passwort wird verschlüsselt gespeichert und nie ausgeliefert
    assert admin.put("/api/admin/mail", json={"host": "http://x", "port": 465}).status_code == 422
    assert admin.put("/api/admin/mail", json={"host": "smtp.example.de", "port": 25}).status_code == 422
    r = admin.put("/api/admin/mail", json={"host": "smtp.example.de", "port": 465, "user": "dp@example.de", "password": "geheim-123",
                                           "sender": "dp@example.de", "sender_name": "physio & fit"})
    assert r.status_code == 200 and r.json()["configured"] is True and r.json()["source"] == "app" and r.json()["password_set"] is True
    assert "geheim-123" not in r.text and "geheim" not in admin.get("/api/admin/settings").text
    from app.db import SessionLocal
    from app.models import Setting
    with SessionLocal() as db:
        raw = db.query(Setting).filter(Setting.key == "smtp_password").one().value
    assert raw and "geheim-123" not in raw
    from app.services.mailer import load_config
    c = load_config()
    assert c.host == "smtp.example.de" and c.password == "geheim-123" and c.port == 465
    r = admin.put("/api/admin/mail", json={"host": "smtp.example.de", "port": 587, "user": "dp@example.de", "sender": "dp@example.de"})
    assert load_config().password == "geheim-123"            # ohne Passwortfeld bleibt es erhalten
    planer = world["new_client"]("planer@test.de")
    assert planer.put("/api/admin/mail", json={"host": "x.de"}).status_code == 403


def test_welcome_mail_without_smtp(world):
    admin, ids = world["admin"], world["ids"]
    r = admin.post(f"/api/users/{ids['anna']}/willkommen", json={"start_password": "abc-123-XYZ", "pin": "471183"})
    assert r.status_code == 200 and r.json()["ok"] is False and "nicht eingerichtet" in r.json()["message"]
    from app.routers.users import welcome_text
    from app.db import SessionLocal
    from app.models import User
    with SessionLocal() as db:
        a, t = db.get(User, ids["anna"]), db.query(User).filter(User.email == "admin@test.de").one()
        subj, text = welcome_text(db, t, a, "abc-123-XYZ", "471183")
    assert "Willkommen" in subj and "abc-123-XYZ" in text and "471183" in text and "anna@test.de" in text


def test_fragebogen_check_and_bring_list(world):
    admin, ids = world["admin"], world["ids"]
    r = admin.post("/api/personnel/schema/fragebogen/pruefen", json={"data": {"vorname": "Lena", "nachname": "Hoffmann",
                                                                          "email_privat": "keine-mail"}}).json()
    assert r["ok"] is False and "E-Mail" in r["error"]
    r = admin.post("/api/personnel/schema/fragebogen/pruefen", json={"data": {"vorname": "Lena", "nachname": "Hoffmann",
                                                                          "email_privat": "lena@example.de"}}).json()
    assert r["ok"] is True and "Telefonnummer" in r["missing"]
    from app.routers.users import welcome_text
    from app.db import SessionLocal
    from app.models import User
    with SessionLocal() as db:
        a, t = db.get(User, ids["anna"]), db.query(User).filter(User.email == "admin@test.de").one()
        _, text = welcome_text(db, t, a, "x", None, ["Unterschriebener Arbeitsvertrag", "Hallenschuhe"])
    assert "Bitte bring zu deinem ersten Arbeitstag mit:" in text and "• Hallenschuhe" in text
