"""Personalfragebogen und Arbeitsverträge in der Personalakte."""
import pytest

from app.services import personalbogen, vertraege
from datetime import date


def test_validators():
    assert personalbogen._steuer_id_ok("86095742719")
    assert not personalbogen._steuer_id_ok("12345678901")
    assert personalbogen._iban_ok("DE89370400440532013000")
    assert not personalbogen._iban_ok("DE89370400440532013001")
    assert personalbogen._sv_ok("12150382C122")
    assert personalbogen._sv_ok("65230701J008")          # Beispiel der AOK
    assert not personalbogen._sv_ok("12150382C123")      # falsche Prüfziffer
    assert personalbogen.sv_pruefziffer("65230701J00?") == 8
    with pytest.raises(ValueError):
        personalbogen.validate({"befristet": "ja"})
    out = personalbogen.validate({"iban": "de89 3704 0044 0532 0130 00", "unbekannt": "x", "vorname": " Anna "})
    assert out == {"iban": "DE89370400440532013000", "vorname": "Anna"}


def test_fragebogen_roundtrip_encrypted_and_audited(world):
    admin, uid = world["admin"], world["ids"]["anna"]
    assert world["new_client"]("anna@test.de").get(f"/api/personnel/{uid}/fragebogen").status_code == 403
    assert len(admin.get("/api/personnel/schema/fragebogen").json()["sections"]) >= 5
    r = admin.get(f"/api/personnel/{uid}/fragebogen").json()
    assert r["saved"] is False and r["data"]["vorname"] == "Anna" and not r["complete"]
    bad = admin.put(f"/api/personnel/{uid}/fragebogen", json={"data": {"steuer_id": "12345678901"}})
    assert bad.status_code == 422 and "Steuer-ID" in bad.json()["detail"]
    ok = admin.put(f"/api/personnel/{uid}/fragebogen", json={"data": {
        "vorname": "Anna", "nachname": "Muster", "geburtsdatum": "1990-05-01", "strasse": "Hauptstr. 1",
        "ort": "Eschweiler", "plz": "52249", "steuer_id": "86095742719", "steuerklasse": "1",
        "sv_nummer": "12 010590 M 122", "krankenkasse": "AOK", "iban": "DE89370400440532013000",
        "eintrittsdatum": "2026-01-01", "taetigkeit": "Physiotherapeutin"}})
    assert ok.status_code == 200, ok.text
    assert ok.json()["complete"] is True
    r = admin.get(f"/api/personnel/{uid}/fragebogen").json()
    assert r["data"]["sv_nummer"] == "12010590M122" and r["saved"]
    assert admin.get(f"/api/personnel/{uid}").json()["profile"]["job_title"] == "Physiotherapeutin"
    # verschlüsselt in der Datenbank, im Protokoll nur Feldnamen
    from app.db import SessionLocal
    from sqlalchemy import text
    with SessionLocal() as db:
        raw = db.execute(text("select data from personnel_records")).scalar()
        assert raw.startswith("enc1:") and "DE89" not in raw
        details = " ".join(x for (x,) in db.execute(text("select detail from audit_log")).all() if x)
        assert "DE89" not in details and "iban" in details


def test_contract_lifecycle(world):
    admin, uid = world["admin"], world["ids"]["anna"]
    admin.put("/api/admin/settings", json={"values": {"company_name": "physio & fit", "company_address": "Markt 1, 52249 Eschweiler"}})
    base = f"/api/personnel/{uid}/vertraege"
    assert admin.post(base, json={"kind": "befristet", "start_date": "2027-01-01"}).status_code == 422
    assert admin.post(base, json={"kind": "befristet", "start_date": "2027-01-01", "end_date": "2030-01-01"}).status_code == 422
    r = admin.post(base, json={"kind": "befristet", "start_date": "2027-01-01", "end_date": "2027-12-31", "terms": {
        "job_title": "Trainerin", "weekly_hours": 20, "work_days": "135", "pay_type": "monthly",
        "monthly_salary": 1500, "vacation_days": 15, "probation_months": 3}})
    assert r.status_code == 201, r.text
    c = r.json()
    assert "§ 1" in c["text"] and "31.12.2027" in c["text"] and "physio & fit" in c["text"] and "§ 623 BGB" in c["text"]
    assert "1.500,00 €" in c["text"] and "Montag, Mittwoch, Freitag" in c["text"]
    edited = admin.put(f"{base}/{c['id']}", json={"kind": "befristet", "start_date": "2027-01-01",
                                                  "end_date": "2027-12-31", "terms": c["terms"], "text": "Eigener Text"})
    assert edited.json()["text"] == "Eigener Text"
    s = admin.post(f"{base}/{c['id']}/unterschrieben", json={"signed_at": "2026-12-01", "apply": True})
    assert s.status_code == 200, s.text
    assert "lohn" in s.json()["applied"] and s.json()["warning"] is None
    prof = admin.get(f"/api/personnel/{uid}").json()
    assert prof["contract"]["weekly_hours"] == 20 and prof["contract"]["monthly_salary"] == 1500
    assert prof["profile"]["contract_end"] == "2027-12-31"
    assert admin.put(f"{base}/{c['id']}", json={"kind": "befristet", "start_date": "2027-01-01",
                                                "end_date": "2027-12-31"}).status_code == 409
    assert admin.delete(f"{base}/{c['id']}").status_code == 409
    a = admin.post(base, json={"kind": "aenderung", "start_date": "2027-06-01", "terms": {"weekly_hours": 25}}).json()
    assert "Änderungsvereinbarung".upper() in a["text"] and "25 Stunden" in a["text"]
    assert admin.delete(f"{base}/{a['id']}").status_code == 204
    lst = admin.get(base).json()
    assert [x["status"] for x in lst["contracts"]] == ["unterschrieben"]
    assert world["new_client"]("planer@test.de").get(base).status_code == 403


def test_late_signature_warns(world):
    admin, uid = world["admin"], world["ids"]["ben"]
    base = f"/api/personnel/{uid}/vertraege"
    c = admin.post(base, json={"kind": "befristet", "start_date": "2026-01-01", "end_date": "2026-06-30",
                               "terms": {"pay_type": "hourly", "hourly_rate": 14}}).json()
    s = admin.post(f"{base}/{c['id']}/unterschrieben", json={"signed_at": "2026-01-05"}).json()
    assert "14 Abs. 4" in s["warning"]


def test_minijob_text():
    t = vertraege.render("minijob", {"pay_type": "hourly", "hourly_rate": 13.9}, {"name": "X"}, {"name": "Y"},
                         date(2027, 1, 1), None)
    assert "geringfügig" in t and "13,90 €" in t and "Rentenversicherung" in t


def test_delete_user_removes_personnel_data(world):
    admin, uid = world["admin"], world["ids"]["ben"]
    admin.put(f"/api/personnel/{uid}/fragebogen", json={"data": {"vorname": "Ben"}})
    admin.post(f"/api/personnel/{uid}/vertraege", json={"kind": "unbefristet", "start_date": "2027-01-01"})
    assert admin.delete(f"/api/users/{uid}").status_code == 409
    assert admin.delete(f"/api/users/{uid}?delete_documents=true").status_code == 204
    from app.db import SessionLocal
    from sqlalchemy import text
    with SessionLocal() as db:
        assert db.execute(text("select count(*) from personnel_records")).scalar() == 0
        assert db.execute(text("select count(*) from contracts")).scalar() == 0


def test_sv_nummer_pruefziffer_und_hinweise(world):
    admin, uid = world["admin"], world["ids"]["anna"]
    bad = admin.put(f"/api/personnel/{uid}/fragebogen", json={"data": {"sv_nummer": "12 010590 M 123"}})
    assert bad.status_code == 422 and "Prüfziffer" in bad.json()["detail"]
    r = admin.put(f"/api/personnel/{uid}/fragebogen", json={"data": {"sv_nummer": "12 010590 M 122",
                                                                     "geburtsdatum": "1990-05-02", "nachname": "Schulz"}})
    assert r.status_code == 200
    h = r.json()["hints"]
    assert any("Geburtsdatum" in x for x in h) and any("Buchstabe M" in x for x in h)
    ok = admin.put(f"/api/personnel/{uid}/fragebogen", json={"data": {"sv_nummer": "12 010590 M 122",
                                                                      "geburtsdatum": "1990-05-01", "nachname": "Müller"}})
    assert ok.json()["hints"] == []


def test_krankenkasse_liste_und_freie_eingabe(world):
    admin, uid = world["admin"], world["ids"]["anna"]
    f = [x for s in admin.get("/api/personnel/schema/fragebogen").json()["sections"] for x in s["fields"] if x["key"] == "krankenkasse"][0]
    assert f["type"] == "combo" and "Techniker Krankenkasse" in f["options"] and "AOK Rheinland/Hamburg" in f["options"]
    assert admin.put(f"/api/personnel/{uid}/fragebogen", json={"data": {"krankenkasse": "BKK Musterfirma"}}).status_code == 200
