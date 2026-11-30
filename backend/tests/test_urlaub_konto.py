"""Urlaubsverwaltung: Übersicht, Übertrag zwischen Mitarbeitern (nur über dem gesetzlichen Mindesturlaub), Export."""
from datetime import date

Y = date.today().year


def _bal(admin, uid):
    return admin.get(f"/api/leave/balance?user_id={uid}&year={Y}").json()


def test_overview_and_transfer(world):
    admin, ids = world["admin"], world["ids"]
    rows = admin.get(f"/api/leave/uebersicht?year={Y}").json()
    anna = next(r for r in rows if r["user_id"] == ids["anna"])
    assert anna["minimum"] == 20 and anna["entitlement"] == anna["base"]
    other = next(r for r in rows if r["user_id"] != ids["anna"])
    before = _bal(admin, ids["anna"])["entitlement"]
    r = admin.post("/api/leave/uebertrag", json={"year": Y, "from_user_id": other["user_id"], "to_user_id": ids["anna"],
                                                 "days": 2, "reason": "Unterstützung bei Umzug"})
    assert r.status_code == 201, r.text
    assert _bal(admin, ids["anna"])["entitlement"] == before + 2
    assert _bal(admin, other["user_id"])["entitlement"] == other["entitlement"] - 2
    hist = admin.get(f"/api/leave/anpassungen?user_id={ids['anna']}&year={Y}").json()
    assert hist[0]["days"] == 2 and hist[0]["partner"] == other["name"] and "Umzug" in hist[0]["reason"]


def test_minimum_protected(world):
    admin, ids = world["admin"], world["ids"]
    rows = admin.get(f"/api/leave/uebersicht?year={Y}").json()
    giver = next(r for r in rows if r["user_id"] != ids["anna"])
    too_many = giver["entitlement"] - giver["minimum"] + 1
    r = admin.post("/api/leave/uebertrag", json={"year": Y, "from_user_id": giver["user_id"], "to_user_id": ids["anna"],
                                                 "days": too_many, "reason": "zu viel Urlaub"})
    assert r.status_code == 409 and "Mindesturlaub" in r.json()["detail"]


def test_credit_without_giver_and_permissions(world):
    admin, ids = world["admin"], world["ids"]
    anna = world["new_client"]("anna@test.de")
    before = _bal(admin, ids["anna"])["entitlement"]
    r = admin.post("/api/leave/uebertrag", json={"year": Y, "to_user_id": ids["anna"], "days": 3, "reason": "Resturlaub Vorjahr"})
    assert r.status_code == 201 and r.json()["balance"]["entitlement"] == before + 3
    assert anna.get(f"/api/leave/balance?year={Y}").json()["entitlement"] == before + 3
    assert anna.post("/api/leave/uebertrag", json={"year": Y, "to_user_id": ids["anna"], "days": 3, "reason": "selbst"}).status_code == 403
    assert anna.get("/api/leave/uebersicht").status_code == 403
    assert len(anna.get("/api/leave/anpassungen").json()) == 1


def test_export_and_range_filter(world):
    admin = world["admin"]
    r = admin.get(f"/api/leave/export.csv?year={Y}")
    assert r.status_code == 200 and r.text.startswith("﻿Mitarbeiter;Art;Von")
    assert admin.get(f"/api/leave?all=true&start={Y}-01-01&end={Y}-01-31").status_code == 200
