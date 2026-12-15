"""DATEV-Export (LODAS, ASCII): Einstellungen, Vorschau und Datei."""
from datetime import date, datetime

from app.db import SessionLocal
from app.models import LeaveRequest, TimeEntry, User

Q = "start=2030-01-01T00:00:00Z&end=2030-02-01T00:00:00Z"


def _setup(world):
    admin, ids = world["admin"], world["ids"]
    with SessionLocal() as db:
        t = db.get(User, ids["anna"]).tenant_id
        db.add(TimeEntry(tenant_id=t, user_id=ids["anna"], clock_in=datetime(2030, 1, 7, 8),
                         clock_out=datetime(2030, 1, 7, 16, 30), approved=True))     # 8,5 h − 30 min = 8 h
        db.add(TimeEntry(tenant_id=t, user_id=ids["anna"], clock_in=datetime(2030, 1, 8, 8),
                         clock_out=datetime(2030, 1, 8, 12)))                       # 4 h, nicht freigegeben
        db.add(TimeEntry(tenant_id=t, user_id=ids["ben"], clock_in=datetime(2030, 1, 9, 8),
                         clock_out=datetime(2030, 1, 9, 12)))
        db.add(LeaveRequest(tenant_id=t, user_id=ids["anna"], start_date=date(2030, 1, 14),
                            end_date=date(2030, 1, 18), kind="vacation", status="approved"))   # Mo–Fr = 5 Tage
        db.add(LeaveRequest(tenant_id=t, user_id=ids["anna"], start_date=date(2030, 1, 21),
                            end_date=date(2030, 1, 22), kind="sick", status="approved"))
        db.commit()
    r = admin.put("/api/reports/datev/config", json={
        "berater_nr": "12345", "mandant_nr": "678", "la_stunden": "100", "la_urlaub": "300",
        "la_krank": "310", "pnr": {str(ids["anna"]): "1001"}})
    assert r.status_code == 200, r.text
    return admin


def test_datev_file_lodas_format(world):
    admin = _setup(world)
    prev = admin.get(f"/api/reports/datev/preview?{Q}").json()
    assert prev["monat"] == "2030-01"
    assert [m["name"] for m in prev["missing"]] == ["Ben"]          # Stunden, aber keine Personalnummer
    r = admin.get(f"/api/reports/datev.txt?{Q}")
    assert r.status_code == 200
    assert 'filename="DATEV_LODAS_2030-01.txt"' in r.headers["content-disposition"]
    txt = r.content.decode("cp1252")
    assert txt.startswith("[Allgemein]\r\nZiel=LODAS")
    assert "BeraterNr=12345" in txt and "MandantenNr=678" in txt
    assert "10;u_lod_bwd_buchung_standard;pnr#bwd;abrechnung_zeitraum#bwd;bs_wert_butab#bwd;bs_nr#bwd;la_eigene#bwd;" in txt
    assert "10;1001;01.01.2030;12,00;1;100;" in txt       # Stunden
    assert "10;1001;01.01.2030;5,00;10;300;" in txt       # Urlaubstage
    assert "10;1001;01.01.2030;2,00;10;310;" in txt       # Krankheitstage (Admin hat health.view)
    assert "Ben" not in txt and "anna@" not in txt          # keine Namen/E-Mails in der Datei
    assert any(a["detail"].startswith("datev lodas 2030-01") for a in admin.get("/api/admin/audit").json())


def test_datev_only_approved_and_month(world):
    admin = _setup(world)
    cfg = admin.get("/api/reports/datev/config").json()
    cfg["nur_freigegeben"] = True
    assert admin.put("/api/reports/datev/config", json=cfg).status_code == 200
    txt = admin.get(f"/api/reports/datev.txt?{Q}&monat=2030-02").content.decode("cp1252")
    assert "10;1001;01.02.2030;8,00;1;100;" in txt
    prev = admin.get(f"/api/reports/datev/preview?{Q}").json()
    assert any("nicht freigegebene" in h for h in prev["hints"])


def test_datev_rights_and_validation(world):
    admin = _setup(world)
    planer = world["new_client"]("planer@test.de")
    # Planer darf exportieren, aber ohne Gesundheitsrecht keine Krankheitstage
    txt = planer.get(f"/api/reports/datev.txt?{Q}").content.decode("cp1252")
    assert ";310;" not in txt and ";300;" in txt
    assert planer.put("/api/reports/datev/config", json={}).status_code == 403
    assert world["new_client"]("anna@test.de").get(f"/api/reports/datev.txt?{Q}").status_code == 403
    ids = world["ids"]
    bad = admin.put("/api/reports/datev/config", json={"pnr": {str(ids["anna"]): "7", str(ids["ben"]): "007"}})
    assert bad.status_code == 422 and "doppelt" in bad.json()["detail"]
    assert admin.put("/api/reports/datev/config", json={"berater_nr": "12"}).status_code == 422
    assert admin.put("/api/reports/datev/config", json={"la_stunden": "12345"}).status_code == 422
    assert admin.get(f"/api/reports/datev.txt?{Q}&monat=2030-13").status_code == 422


def test_datev_two_companies_fitness_physio(world):
    admin, ids = _setup(world), world["ids"]
    body = {"nur_freigegeben": False,
            "firmen": [{"key": "fit", "name": "Fitness", "berater_nr": "12345", "mandant_nr": "100", "la_stunden": "100"},
                       {"key": "phy", "name": "Physio", "berater_nr": "12345", "mandant_nr": "200", "la_stunden": "500",
                        "betriebsnummer": "12345678"}],
            "pnr": {str(ids["anna"]): "1", str(ids["ben"]): "1"},            # gleiche Nr. in verschiedenen Firmen erlaubt
            "firma_of": {str(ids["anna"]): "fit", str(ids["ben"]): "phy"}}
    r = admin.put("/api/reports/datev/config", json=body)
    assert r.status_code == 200, r.text
    cfg = r.json()
    assert [f["name"] for f in cfg["firmen"]] == ["Fitness", "Physio"]
    assert {p["name"]: p["firma"] for p in cfg["people"]}["Ben"] == "phy"
    fit = admin.get(f"/api/reports/datev.txt?{Q}&firma=fit")
    assert 'filename="DATEV_LODAS_Fitness_2030-01.txt"' in fit.headers["content-disposition"]
    t1 = fit.content.decode("cp1252")
    assert "MandantenNr=100" in t1 and "10;1;01.01.2030;12,00;1;100;" in t1 and ";500;" not in t1
    t2 = admin.get(f"/api/reports/datev.txt?{Q}&firma=phy").content.decode("cp1252")
    assert "MandantenNr=200" in t2 and "10;1;01.01.2030;4,00;1;500;" in t2 and ";100;" not in t2
    # gleiche Personalnummer in derselben Firma: Fehler
    bad = admin.put("/api/reports/datev/config", json={**body, "firma_of": {str(ids["anna"]): "fit", str(ids["ben"]): "fit"}})
    assert bad.status_code == 422 and "doppelt" in bad.json()["detail"]
    # Firmen brauchen Namen; Betriebsnummer 8 Ziffern
    assert admin.put("/api/reports/datev/config", json={**body, "firmen": [{**body["firmen"][0], "name": ""}, body["firmen"][1]]}).status_code == 422
    assert admin.put("/api/reports/datev/config", json={**body, "firmen": [body["firmen"][0], {**body["firmen"][1], "betriebsnummer": "123"}]}).status_code == 422
    # Person ohne Firma wird gemeldet
    admin.put("/api/reports/datev/config", json={**body, "firma_of": {str(ids["anna"]): "fit"}})
    prev = admin.get(f"/api/reports/datev/preview?{Q}&firma=fit").json()
    assert [m["name"] for m in prev["ohne_firma"]] == ["Ben"]
    csv = admin.get(f"/api/reports/payroll.csv?{Q}&firma=fit").text
    assert csv.splitlines()[0].startswith("﻿Name;Lohnfirma;") and "Anna;Fitness;" in csv and "Ben;" not in csv


def test_contract_uses_company_of_person(world):
    admin, ids = world["admin"], world["ids"]
    admin.put("/api/admin/settings", json={"values": {"company_name": "physio & fit VitalZentrum", "company_address": "Markt 1, 52249 Eschweiler",
                                                      "company_representative": "Ines Berndt"}})
    r = admin.put("/api/reports/datev/config", json={
        "firmen": [{"key": "fit", "name": "Fitness", "firmenname": "Fit Eschweiler GmbH", "betriebsnummer": "11111111"},
                   {"key": "phy", "name": "Physio", "firmenname": "Physiotherapie Berndt", "anschrift": "Dürener Str. 5, 52249 Eschweiler",
                    "betriebsnummer": "22222222"}],
        "firma_of": {str(ids["anna"]): "phy", str(ids["ben"]): "fit"}})
    assert r.status_code == 200, r.text
    terms = {"job_title": "Physiotherapeutin", "weekly_hours": 20, "work_days": "135", "pay_type": "hourly",
             "hourly_rate": 18, "vacation_days": 15, "probation_months": 3}
    a = admin.post(f"/api/personnel/{ids['anna']}/vertraege", json={"kind": "unbefristet", "start_date": "2027-01-01", "terms": terms}).json()
    assert "Physiotherapie Berndt" in a["text"] and "Dürener Str. 5" in a["text"] and "Ines Berndt" in a["text"]
    assert "Fit Eschweiler" not in a["text"]
    b = admin.post(f"/api/personnel/{ids['ben']}/vertraege", json={"kind": "unbefristet", "start_date": "2027-01-01", "terms": terms}).json()
    assert "Fit Eschweiler GmbH" in b["text"] and "Markt 1" in b["text"]          # Anschrift fehlt → aus den Einstellungen
    emp = admin.get(f"/api/personnel/{ids['anna']}/vertraege").json()["employer"]
    assert emp["betriebsnummer"] == "22222222" and emp["lohnfirma"] == "Physio"
