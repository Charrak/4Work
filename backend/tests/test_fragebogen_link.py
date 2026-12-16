"""Personalfragebogen per Link: nur HTTPS, einmalig, verschlüsselt gespeichert, nach Übernahme gelöscht."""
from fastapi.testclient import TestClient

from app.main import app


def test_invite_fill_and_take_over(world):
    admin, ids = world["admin"], world["ids"]
    r = admin.post("/api/personnel/einladungen", json={"email": "lena@example.de", "name": "Lena Hoffmann", "user_id": ids["anna"], "send": True})
    assert r.status_code == 201, r.text
    inv = r.json()
    assert inv["mail_sent"] is False and "/fragebogen/" in inv["link"]
    token = inv["link"].rsplit("/", 1)[1]
    pub = TestClient(app)                                     # ohne Anmeldung
    form = pub.get(f"/api/oeffentlich/fragebogen/{token}").json()
    assert form["prefill"]["vorname"] == "Lena" and form["sections"]
    keys = {f["key"] for sec in form["sections"] for f in sec["fields"]}
    assert keys == {"vorname", "nachname", "email_privat", "telefon", "personalnummer"}
    assert pub.post(f"/api/oeffentlich/fragebogen/{token}", json={"data": {"email_privat": "nicht-gut"}, "consent": True}).status_code == 422
    assert pub.post(f"/api/oeffentlich/fragebogen/{token}", json={"data": {}, "consent": False}).status_code == 422
    ok = pub.post(f"/api/oeffentlich/fragebogen/{token}", json={"data": {"vorname": "Lena", "nachname": "Hoffmann",
                                                                        "email_privat": "lena@example.de", "telefon": "0241 123456",
                                                                        "iban": "DE00 nicht erfasst"}, "consent": True})
    assert ok.status_code == 200, ok.text
    assert ok.json()["complete"] is True
    assert pub.get(f"/api/oeffentlich/fragebogen/{token}").status_code == 404              # nur einmal
    from app.db import SessionLocal
    with SessionLocal() as db:
        raw = db.execute(__import__("sqlalchemy").text("select data, email from fragebogen_invites")).first()
    assert raw[0] and "0241 123456" not in raw[0] and "lena@example.de" not in raw[1]      # verschlüsselt
    lst = admin.get("/api/personnel/einladungen").json()["items"]
    assert lst[0]["status"] == "eingereicht"
    det = admin.get(f"/api/personnel/einladungen/{inv['id']}").json()
    assert det["data"]["telefon"] == "0241 123456" and "iban" not in det["data"]
    t = admin.post(f"/api/personnel/einladungen/{inv['id']}/uebernehmen", json={"user_id": ids["anna"]})
    assert t.status_code == 200
    fb = admin.get(f"/api/personnel/{ids['anna']}/fragebogen").json()["data"]
    assert fb["telefon"] == "0241 123456" and fb["email_privat"] == "lena@example.de"
    assert admin.get(f"/api/personnel/einladungen/{inv['id']}").json()["data"] == {}           # Kopie gelöscht
    anna = world["new_client"]("anna@test.de")
    assert anna.get("/api/personnel/einladungen").status_code == 403


def test_invite_requires_https(world, monkeypatch):
    import app.routers.fragebogen_link as F
    monkeypatch.setattr(F, "https_ok", lambda: False)
    r = world["admin"].post("/api/personnel/einladungen", json={"email": "x@example.de", "name": "X Y"})
    assert r.status_code == 409 and "HTTPS" in r.json()["detail"]
