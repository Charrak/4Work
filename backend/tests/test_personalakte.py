"""Personalfragebogen (auf fünf Angaben reduziert) und Arbeitsverträge in der Personalakte."""
import pytest

from app.services import personalbogen


def test_nur_fuenf_felder():
    keys = {f["key"] for s in personalbogen.SECTIONS for f in s["fields"]}
    assert keys == {"vorname", "nachname", "email_privat", "telefon", "personalnummer"}


def test_validate_verwirft_unbekanntes_und_prueft_email():
    out = personalbogen.validate({"iban": "DE89370400440532013000", "steuer_id": "86095742719", "vorname": " Anna ",
                                  "email_privat": "anna@example.de", "telefon": "0123 456"})
    assert out == {"vorname": "Anna", "email_privat": "anna@example.de", "telefon": "0123 456"}
    with pytest.raises(ValueError):
        personalbogen.validate({"email_privat": "keine-email"})


def test_completeness_verlangt_die_pflichtfelder():
    c = personalbogen.completeness({"vorname": "Anna", "nachname": "Muster"})
    assert c["complete"] is False and "E-Mail-Adresse" in c["missing"] and "Telefonnummer" in c["missing"]


def test_fragebogen_roundtrip_encrypted_and_audited(world):
    admin, uid = world["admin"], world["ids"]["anna"]
    assert world["new_client"]("anna@test.de").get(f"/api/personnel/{uid}/fragebogen").status_code == 403
    sections = admin.get("/api/personnel/schema/fragebogen").json()["sections"]
    assert {f["key"] for s in sections for f in s["fields"]} == {"vorname", "nachname", "email_privat", "telefon", "personalnummer"}
    r = admin.get(f"/api/personnel/{uid}/fragebogen").json()
    assert r["saved"] is False and r["data"]["vorname"] == "Anna" and not r["complete"]
    bad = admin.put(f"/api/personnel/{uid}/fragebogen", json={"data": {"email_privat": "nicht-gut"}})
    assert bad.status_code == 422 and "E-Mail" in bad.json()["detail"]
    ok = admin.put(f"/api/personnel/{uid}/fragebogen", json={"data": {"telefon": "0123", "email_privat": "anna@example.de",
                                                                      "iban": "DE89370400440532013000"}})
    assert ok.status_code == 200
    saved = admin.get(f"/api/personnel/{uid}/fragebogen").json()["data"]
    assert saved.get("telefon") == "0123" and "iban" not in saved          # nicht erfasste Angaben werden verworfen
    admin, uid = world["admin"], world["ids"]["ben"]
    admin.put(f"/api/personnel/{uid}/fragebogen", json={"data": {"vorname": "Ben"}})
    admin.post(f"/api/personnel/{uid}/vertraege", json={"kind": "unbefristet", "start_date": "2027-01-01"})
    assert admin.delete(f"/api/users/{uid}").status_code == 409
    assert admin.delete(f"/api/users/{uid}?delete_documents=true").status_code == 204
    from app.db import SessionLocal
    from sqlalchemy import text
    with SessionLocal() as db:
        assert db.execute(text("select count(*) from personnel_records where user_id = :u"), {"u": uid}).scalar() == 0
        assert db.execute(text("select count(*) from contracts")).scalar() == 0
