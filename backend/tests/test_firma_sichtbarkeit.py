"""Firmenbezogene Sichtbarkeit: Planer sehen nur die Personen ihrer Lohnfirma, die Leitung alle (mit Umschalter)."""
from datetime import datetime

from fastapi.testclient import TestClient

from app.db import SessionLocal
from app.main import app
from app.models import Shift, User

Q = "start=2030-01-01T00:00:00Z&end=2030-02-01T00:00:00Z"


def _two_firms(world):
    admin, ids = world["admin"], world["ids"]
    body = {"firmen": [{"key": "fit", "name": "Fitness", "berater_nr": "12345", "mandant_nr": "100", "la_stunden": "100"},
                       {"key": "phy", "name": "Physio", "berater_nr": "12345", "mandant_nr": "200", "la_stunden": "500",
                        "betriebsnummer": "12345678"}],
            "pnr": {}, "firma_of": {str(ids["planer"]): "fit", str(ids["anna"]): "fit", str(ids["ben"]): "phy"}}
    assert admin.put("/api/reports/datev/config", json=body).status_code == 200


def _shift(world, uid, day):
    with SessionLocal() as db:
        db.add(Shift(tenant_id=db.get(User, uid).tenant_id, department_id=world["dept"], user_id=uid, published=True,
                     start=datetime(2030, 1, day, 8), end=datetime(2030, 1, day, 12)))
        db.commit()


def test_planer_sieht_nur_eigene_firma_in_personenliste(world):
    _two_firms(world)
    planer = world["new_client"]("planer@test.de")
    names = {u["name"] for u in planer.get("/api/users").json()}
    assert "Anna" in names and "Paul Planer" in names
    assert "Ben" not in names


def _grant_users_manage(world):
    """Planer bekommt zusätzlich „Mitarbeiter verwalten“ (Standard ist nur Lesen der Liste)."""
    planer_id = world["ids"]["planer"]
    r = world["admin"].put(f"/api/users/{planer_id}/rechte", json={"overrides": {"users.manage": True}})
    assert r.status_code == 200, r.text


def test_planer_kann_fremde_person_nicht_aufrufen(world):
    _two_firms(world)
    _grant_users_manage(world)
    planer = world["new_client"]("planer@test.de")
    ben = world["ids"]["ben"]
    assert planer.patch(f"/api/users/{ben}", json={"version": 1, "name": "X"}).status_code == 404
    assert planer.get(f"/api/time/entries?{Q}&user_id={ben}").status_code == 404
    assert planer.get(f"/api/leave/balance?user_id={ben}").status_code == 404


def test_planer_darf_niemanden_in_fremde_firma_verschieben(world):
    _two_firms(world)
    planer = world["new_client"]("planer@test.de")
    anna = world["ids"]["anna"]
    r = planer.patch(f"/api/users/{anna}", json={"version": 1, "firma": "phy"})
    assert r.status_code == 403


def test_neue_person_gehoert_zur_firma_des_planers(world):
    _two_firms(world)
    _grant_users_manage(world)
    planer = world["new_client"]("planer@test.de")
    r = planer.post("/api/users", json={"email": "neu@test.de", "name": "Neu", "password": "Sehr-sicheres-Passwort-1!",
                                        "role": "benutzer", "department_ids": [world["dept"]], "vacation_days": 10})
    assert r.status_code == 201, r.text
    cfg = world["admin"].get("/api/reports/datev/config").json()
    assert cfg["firma_of"][str(r.json()["id"])] == "fit"


def test_admin_umschalter_filtert_personenliste(world):
    _two_firms(world)
    admin = world["admin"]
    assert {u["name"] for u in admin.get("/api/users").json()} >= {"Anna", "Ben"}
    physio = {u["name"] for u in admin.get("/api/users?firma=phy").json()}
    assert physio == {"Ben"}


def test_schichten_nur_der_eigenen_firma(world):
    _two_firms(world)
    _shift(world, world["ids"]["anna"], 7)
    _shift(world, world["ids"]["ben"], 8)
    planer = world["new_client"]("planer@test.de")
    rows = planer.get("/api/shifts?start=2030-01-01T00:00:00Z&end=2030-02-01T00:00:00Z").json()
    assert {r["user_name"] for r in rows} == {"Anna"}
    assert len(world["admin"].get("/api/shifts?start=2030-01-01T00:00:00Z&end=2030-02-01T00:00:00Z").json()) == 2


def test_chat_nur_eigene_firma(world):
    _two_firms(world)
    world["new_client"]("ben@test.de").post("/api/messages", json={"text": "Geheim Physio"})
    world["new_client"]("anna@test.de").post("/api/messages", json={"text": "Hallo Fitness"})
    planer = world["new_client"]("planer@test.de")
    texts = [m["text"] for m in planer.get("/api/messages").json()]
    assert "Hallo Fitness" in texts and "Geheim Physio" not in texts


def test_berichte_nur_eigene_firma(world):
    _two_firms(world)
    planer = world["new_client"]("planer@test.de")
    rows = planer.get(f"/api/reports/summary?{Q}").json()["rows"]
    assert "Ben" not in {r["name"] for r in rows}
    assert "Anna" in {r["name"] for r in rows}


def test_firmenliste_fuer_umschalter(world):
    assert world["new_client"]("planer@test.de").get("/api/users/firmen").json() == []
    _two_firms(world)
    names = [f["name"] for f in world["admin"].get("/api/users/firmen").json()]
    assert names == ["Fitness", "Physio"]


def test_zeiteintraege_umschalter_filtert_firma(world):
    _two_firms(world)
    admin = world["admin"]
    ids = world["ids"]
    r = admin.get(f"/api/time/entries?{Q}&all=true&firma=phy")
    assert r.status_code == 200
    assert ids["anna"] not in [e.get("user_id") for e in r.json()]


def test_vorgesetzte_aus_fremder_firma_nicht_erlaubt(world):
    _two_firms(world)
    _grant_users_manage(world)
    planer = world["new_client"]("planer@test.de")
    ben = world["ids"]["ben"]
    r = planer.patch(f"/api/users/{world['ids']['anna']}", json={"version": 1, "supervisor_id": ben})
    assert r.status_code == 404


def test_terminal_braucht_firma_und_bleibt_bei_ihr(world):
    _two_firms(world)
    admin = world["admin"]
    assert admin.post("/api/terminals", json={"name": "Empfang"}).status_code == 422
    r = admin.post("/api/terminals", json={"name": "Empfang Physio", "firma": "phy"})
    assert r.status_code == 201, r.text
    assert admin.get("/api/terminals").json()[0]["firma"] == "phy"
    term = TestClient(app)
    term.headers["x-terminal-token"] = r.json()["token"]
    assert term.get("/api/terminal/info").json()["firma"] == "Physio"


def test_aufgaben_und_dokumente_umschalter(world):
    _two_firms(world)
    admin = world["admin"]
    assert admin.get("/api/tasks?scope=all&status=all&firma=phy").status_code == 200
    assert admin.get("/api/tasks/stats?start=2030-01-01&end=2030-01-31&firma=phy").status_code == 200
    assert admin.get("/api/documents?firma=phy").status_code == 200
