"""Vertragsvorlagen sind entfernt: keine Vorlagen-Schnittstelle, Verträge nur als Text oder PDF."""


def test_vorlagen_schnittstelle_gibt_es_nicht(world):
    assert world["admin"].get("/api/vertragsvorlagen").status_code == 404


def test_vertrag_aus_vorlage_wird_abgelehnt(world):
    anna = world["ids"]["anna"]
    body = {"kind": "unbefristet", "start_date": "2030-01-01", "source": "vorlage", "terms": {}}
    r = world["admin"].post(f"/api/personnel/{anna}/vertraege", json=body)
    assert r.status_code == 422
