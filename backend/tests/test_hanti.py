"""Hanti: Überblick für die Person und Aufgaben, über die er informieren und motivieren soll."""


def test_hanti_meldet_neue_aufgabe_einmal(world):
    admin, ids = world["admin"], world["ids"]
    anna = world["new_client"]("anna@test.de")
    r = admin.post("/api/tasks", json={"title": "Geräte desinfizieren", "assignee_id": ids["anna"],
                                       "hanti": True, "hanti_note": "Danke dir, du bist super!"})
    assert r.status_code == 201, r.text
    assert r.json()["hanti"] is True and r.json()["hanti_note"].startswith("Danke")
    admin.post("/api/tasks", json={"title": "Ohne Hanti", "assignee_id": ids["anna"]})
    lage = anna.get("/api/hanti/lage").json()
    assert [t["title"] for t in lage["new_tasks"]] == ["Geräte desinfizieren"]
    assert lage["new_tasks"][0]["from"] == "Admin" and lage["new_tasks"][0]["note"] == "Danke dir, du bist super!"
    assert lage["open_tasks"] == 2
    # Andere Personen können die Meldung nicht wegklicken
    ben = world["new_client"]("ben@test.de")
    ben.post("/api/hanti/gesehen", json={"ids": [r.json()["id"]]})
    assert len(anna.get("/api/hanti/lage").json()["new_tasks"]) == 1
    assert anna.post("/api/hanti/gesehen", json={"ids": [r.json()["id"]]}).status_code == 200
    assert anna.get("/api/hanti/lage").json()["new_tasks"] == []
    # Neu zugewiesen → Hanti meldet es der neuen Person
    t = r.json()
    upd = admin.patch(f"/api/tasks/{t['id']}", json={"title": t["title"], "assignee_id": ids["ben"], "hanti": True,
                                                     "version": t["version"]})
    assert upd.status_code == 200, upd.text
    assert [x["title"] for x in ben.get("/api/hanti/lage").json()["new_tasks"]] == ["Geräte desinfizieren"]


def test_hanti_lage_fuer_planer(world):
    planer = world["new_client"]("planer@test.de")
    lage = planer.get("/api/hanti/lage").json()
    assert {"leave_to_decide", "swaps_to_decide", "next_shift", "clocked_in", "done_today"} <= set(lage)
