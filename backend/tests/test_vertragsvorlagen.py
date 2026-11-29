"""PDF-Vertragsvorlagen: Hochladen, Ausfüllfelder, Werte aus dem Personalfragebogen, PDF am Vertrag."""
PDF = b"%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF"


def test_template_upload_fields_and_permissions(world):
    admin = world["admin"]
    planer = world["new_client"]("planer@test.de")
    assert planer.get("/api/vertragsvorlagen").status_code == 403
    assert planer.post("/api/vertragsvorlagen?filename=v.pdf", content=PDF).status_code == 403
    assert admin.post("/api/vertragsvorlagen?filename=v.docx", content=PDF).status_code == 422
    assert admin.post("/api/vertragsvorlagen?filename=v.pdf", content=b"kein pdf").status_code == 422
    r = admin.post("/api/vertragsvorlagen?filename=Arbeitsvertrag%20Teilzeit.pdf&kind=unbefristet", content=PDF)
    assert r.status_code == 201, r.text
    t = r.json()
    assert t["name"] == "Arbeitsvertrag Teilzeit" and t["fields"] == []
    assert admin.get(f"/api/vertragsvorlagen/{t['id']}/pdf").content == PDF
    groups = admin.get("/api/vertragsvorlagen/quellen").json()["groups"]
    keys = {i["key"] for g in groups for i in g["items"]}
    assert {"fb.steuer_id", "ma.name", "v.beginn", "firma.name"} <= keys
    bad = admin.put(f"/api/vertragsvorlagen/{t['id']}", json={"name": "X", "fields": [{"source": "gibtsnicht", "x": 1, "y": 1}]})
    assert bad.status_code == 422
    ok = admin.put(f"/api/vertragsvorlagen/{t['id']}", json={"name": "Teilzeit", "kind": "unbefristet", "fields": [
        {"id": "a", "source": "ma.name", "page": 0, "x": 100, "y": 700, "w": 200, "h": 14, "size": 11},
        {"id": "b", "type": "check", "source": "fb.befristet", "match": "ja", "page": 0, "x": 50, "y": 600, "w": 10, "h": 10},
        {"id": "c", "source": "v.beginn", "acro": "Beginn"}]})
    assert ok.status_code == 200, ok.text
    assert len(ok.json()["fields"]) == 3 and ok.json()["fields"][2] == {"id": "c", "type": "text", "source": "v.beginn",
                                                                        "text": "", "match": "", "acro": "Beginn"}
    assert admin.delete(f"/api/vertragsvorlagen/{t['id']}").status_code == 204
    assert admin.get("/api/vertragsvorlagen").json() == []


def test_contract_from_template_and_pdfs(world):
    admin, uid = world["admin"], world["ids"]["anna"]
    t = admin.post("/api/vertragsvorlagen?filename=v.pdf", content=PDF).json()
    admin.put(f"/api/personnel/{uid}/fragebogen", json={"data": {"vorname": "Anna", "nachname": "Muster",
                                                                 "steuer_id": "86095742719", "geburtsdatum": "1990-05-01"}})
    base = f"/api/personnel/{uid}/vertraege"
    assert admin.post(base, json={"kind": "unbefristet", "start_date": "2027-01-01", "source": "vorlage"}).status_code == 422
    c = admin.post(base, json={"kind": "unbefristet", "start_date": "2027-01-01", "source": "vorlage", "template_id": t["id"],
                               "terms": {"weekly_hours": 20, "pay_type": "hourly", "hourly_rate": 15}}).json()
    assert c["source"] == "vorlage" and c["text"] == "" and not c["has_pdf"]
    d = admin.get(f"{base}/{c['id']}/felddaten").json()
    assert d["template"]["id"] == t["id"]
    v = d["values"]
    assert v["ma.name"] == "Anna Muster" and v["fb.steuer_id"] == "86095742719" and v["fb.geburtsdatum"] == "01.05.1990"
    assert v["v.beginn"] == "01.01.2027" and v["v.wochenstunden"] == "20" and v["v.stundenlohn"] == "15,00 €"
    assert admin.get(f"{base}/{c['id']}/pdf").status_code == 404
    up = admin.post(f"{base}/{c['id']}/pdf?art=vertrag", content=PDF + b" ")
    assert up.status_code == 201 and up.json()["has_pdf"]
    admin.post(f"{base}/{c['id']}/pdf?art=vertrag", content=PDF)           # ersetzt das vorige PDF
    assert admin.get(f"{base}/{c['id']}/pdf").content == PDF
    docs = admin.get(f"/api/documents?user_id={uid}").json()
    assert len(docs) == 1 and docs[0]["category"] == "vertrag"
    admin.post(f"{base}/{c['id']}/unterschrieben", json={"signed_at": "2026-12-01", "apply": False})
    assert admin.post(f"{base}/{c['id']}/pdf?art=vertrag", content=PDF).status_code == 409
    s = admin.post(f"{base}/{c['id']}/pdf?art=unterschrieben", content=PDF)
    assert s.status_code == 201 and s.json()["has_signed_pdf"]
    # fertiges PDF ohne Vorlage
    p = admin.post(base, json={"kind": "minijob", "start_date": "2027-02-01", "source": "pdf"}).json()
    assert p["source"] == "pdf"
    admin.post(f"{base}/{p['id']}/pdf", content=PDF)
    assert admin.delete(f"{base}/{p['id']}").status_code == 204
    assert len(admin.get(f"/api/documents?user_id={uid}").json()) == 2


def test_text_template_and_custom_agreement(world):
    """Eigene Vereinbarung, z. B. Schlüsselübergabe, als Text-Vorlage mit Platzhaltern."""
    admin, uid = world["admin"], world["ids"]["anna"]
    assert admin.post("/api/vertragsvorlagen/text", json={"name": "X", "text": "Hallo {{gibts.nicht}}"}).status_code == 422
    r = admin.post("/api/vertragsvorlagen/text", json={"name": "Schlüsselübergabe", "kind": "sonstiges",
        "text": "SCHLÜSSELÜBERGABE\n{{ma.name}}, geboren am {{fb.geburtsdatum}}, erhält am {{v.beginn}} einen Schlüssel."})
    assert r.status_code == 201, r.text
    t = r.json()
    assert t["type"] == "text"
    assert admin.get(f"/api/vertragsvorlagen/{t['id']}/pdf").status_code == 404
    base = f"/api/personnel/{uid}/vertraege"
    assert admin.post(base, json={"kind": "sonstiges", "start_date": "2027-01-04", "source": "text",
                                  "title": "Schlüssel"}).status_code == 422
    assert admin.post(base, json={"kind": "sonstiges", "start_date": "2027-01-04", "source": "pdf"}).status_code == 422
    c = admin.post(base, json={"kind": "sonstiges", "start_date": "2027-01-04", "source": "vorlage", "template_id": t["id"]}).json()
    assert c["kind_label"] == "Schlüsselübergabe" and c["is_text"]
    assert "Anna, geboren am ________________, erhält am 04.01.2027" in c["text"]
    admin.put(f"/api/personnel/{uid}/fragebogen", json={"data": {"vorname": "Anna", "nachname": "Muster", "geburtsdatum": "1990-05-01"}})
    c2 = admin.put(f"{base}/{c['id']}", json={"kind": "sonstiges", "start_date": "2027-01-04", "source": "vorlage",
                                              "template_id": t["id"]}).json()
    assert "Anna Muster, geboren am 01.05.1990" in c2["text"]
    s = admin.post(f"{base}/{c['id']}/unterschrieben", json={"signed_at": "2027-01-04", "apply": True}).json()
    assert s["applied"] == []
    assert admin.get(f"/api/personnel/{uid}").json()["profile"]["hire_date"] is None    # keine Übernahme in Stammdaten
    # eigenes PDF mit Bezeichnung
    p = admin.post(base, json={"kind": "sonstiges", "start_date": "2027-01-04", "source": "pdf", "title": "Dienstwagen"}).json()
    assert p["kind_label"] == "Dienstwagen"


def test_derived_sources_for_minijob_forms(world):
    admin, uid = world["admin"], world["ids"]["anna"]
    assert admin.put("/api/admin/settings", json={"values": {"company_betriebsnummer": "1234"}}).status_code == 422
    admin.put("/api/admin/settings", json={"values": {"company_betriebsnummer": "12345678",
                                                      "company_address": "Markt 1, 52249 Eschweiler"}})
    admin.put(f"/api/personnel/{uid}/fragebogen", json={"data": {"vorname": "Anna", "nachname": "Muster",
              "geburtsdatum": "1990-05-01", "geburtsort": "Köln", "kv_status": "familienversichert"}})
    t = admin.post("/api/vertragsvorlagen?filename=v.pdf&kind=sonstiges", content=PDF).json()
    c = admin.post(f"/api/personnel/{uid}/vertraege", json={"kind": "sonstiges", "start_date": "2027-01-04",
                                                          "source": "vorlage", "template_id": t["id"]}).json()
    assert c["kind_label"] == "v"
    v = admin.get(f"/api/personnel/{uid}/vertraege/{c['id']}/felddaten").json()["values"]
    assert v["ma.name_komma"] == "Muster, Anna" and v["ma.geburt"] == "01.05.1990, Köln"
    assert v["firma.betriebsnummer"] == "12345678" and v["firma.ort"] == "Eschweiler" and v["ort_datum"].startswith("Eschweiler, ")
    assert v["sv.kv_art"] == "familie" and v["sv.gesetzlich"] == "ja" and v["ma.weitere_beschaeftigung"] == "nein"
