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


def test_hanti_einstellungen(world):
    admin = world["admin"]
    anna = world["new_client"]("anna@test.de")
    assert anna.get("/api/hanti/einstellungen").json()["haeufigkeit"] == "normal"
    body = {"motivation": ["Du rockst das, {name}!", "  "], "studio": ["Heute ist Beintag! 🦵"],
            "aufgaben": [{"titel": "Geräte desinfizieren", "checkliste": ["Laufbänder", "Hanteln", ""], "prioritaet": 2}],
            "haeufigkeit": "selten", "nur_eigene": False}
    assert anna.put("/api/hanti/einstellungen", json=body).status_code == 403
    r = admin.put("/api/hanti/einstellungen", json=body)
    assert r.status_code == 200, r.text
    cfg = anna.get("/api/hanti/einstellungen").json()
    assert cfg["motivation"] == ["Du rockst das, {name}!"] and cfg["haeufigkeit"] == "selten"
    assert cfg["aufgaben"][0]["checkliste"] == ["Laufbänder", "Hanteln"]
    assert admin.put("/api/hanti/einstellungen", json={**body, "haeufigkeit": "dauernd"}).status_code == 422


def test_rundgang_pro_person(world):
    admin = world["admin"]
    anna = world["new_client"]("anna@test.de")
    assert anna.get("/api/hanti/rundgang").json() == {"fertig": False, "automatisch": True}
    anna.post("/api/hanti/rundgang", json={"fertig": True})
    assert anna.get("/api/hanti/rundgang").json()["fertig"] is True
    assert admin.get("/api/hanti/rundgang").json()["fertig"] is False      # pro Person
    cfg = admin.get("/api/hanti/einstellungen").json()
    cfg["rundgang_auto"] = False
    assert admin.put("/api/hanti/einstellungen", json=cfg).status_code == 200
    assert admin.get("/api/hanti/rundgang").json()["automatisch"] is False


def test_erinnerungen_und_wiedervorlage(world):
    from datetime import timedelta
    from app.db import SessionLocal
    from app.models import Reminder
    from app.routers.hanti import push_due_reminders
    from app.utils import utcnow
    admin, ids = world["admin"], world["ids"]
    anna = world["new_client"]("anna@test.de")
    ben = world["new_client"]("ben@test.de")
    soon = (utcnow() + timedelta(hours=1)).isoformat() + "Z"
    r = anna.post("/api/hanti/erinnerungen", json={"text": "Kursliste drucken", "due_at": soon})
    assert r.status_code == 201, r.text
    assert anna.post("/api/hanti/erinnerungen", json={"text": "", "due_at": soon}).status_code == 422
    assert anna.post("/api/hanti/erinnerungen", json={"text": "x", "due_at": "2020-01-01T08:00:00Z"}).status_code == 422
    # Wiedervorlage einer gemeldeten Aufgabe: Meldung verschwindet, Erinnerung mit Aufgabentitel
    t = admin.post("/api/tasks", json={"title": "Handtücher auffüllen", "assignee_id": ids["anna"], "hanti": True}).json()
    assert len(anna.get("/api/hanti/lage").json()["new_tasks"]) == 1
    w = anna.post("/api/hanti/erinnerungen", json={"task_id": t["id"], "due_at": soon})
    assert w.status_code == 201 and w.json()["text"] == "Handtücher auffüllen"
    assert anna.get("/api/hanti/lage").json()["new_tasks"] == []
    assert len(anna.get("/api/hanti/erinnerungen").json()) == 2
    # fremde Erinnerung nicht sichtbar/änderbar
    assert ben.get("/api/hanti/erinnerungen").json() == []
    assert ben.delete(f"/api/hanti/erinnerungen/{r.json()['id']}").status_code == 404
    # fällig → in der Lage, einmal als Benachrichtigung
    with SessionLocal() as db:
        x = db.get(Reminder, r.json()["id"]); x.due_at = utcnow() - timedelta(minutes=1); db.commit()
        assert push_due_reminders(db) == 1 and push_due_reminders(db) == 0
    assert [x["text"] for x in anna.get("/api/hanti/lage").json()["reminders_due"]] == ["Kursliste drucken"]
    later = (utcnow() + timedelta(days=1)).isoformat() + "Z"
    assert anna.post(f"/api/hanti/erinnerungen/{r.json()['id']}/verschieben", json={"due_at": later}).status_code == 200
    assert anna.get("/api/hanti/lage").json()["reminders_due"] == []
    assert anna.post(f"/api/hanti/erinnerungen/{w.json()['id']}/erledigt").json()["done"] is True
    assert len(anna.get("/api/hanti/erinnerungen").json()) == 1
