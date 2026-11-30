"""Expert-Design: nur mit Freigabe, nur helle Designs, Firmen-Design für alle."""
SUN = {"preset": "sonnenaufgang", "primary": "#C2410C", "accent": "#f59e0b", "bg": "#fff8ef", "radius": "rund"}


def test_only_with_permission(world):
    anna = world["new_client"]("anna@test.de")
    d = anna.get("/api/design").json()
    assert d["can_edit"] is False and d["effective"] is None
    assert anna.put("/api/design/mein", json=SUN).status_code == 403


def test_sunny_rules_and_personal(world):
    admin = world["admin"]
    assert admin.put("/api/design/mein", json={**SUN, "bg": "#1b1b1b"}).status_code == 422          # dunkel
    assert admin.put("/api/design/mein", json={**SUN, "primary": "#fde68a"}).status_code == 422      # zu hell
    assert admin.put("/api/design/mein", json={**SUN, "primary": "red"}).status_code == 422
    r = admin.put("/api/design/mein", json=SUN)
    assert r.status_code == 200 and r.json()["mine"]["primary"] == "#c2410c" and r.json()["effective"]["preset"] == "sonnenaufgang"
    assert admin.delete("/api/design/mein").json()["mine"] is None


def test_company_design_for_everyone(world):
    admin = world["admin"]
    r = admin.put("/api/design/firma", json={**SUN, "preset": "meer", "primary": "#0e7490", "bg": "#f2fbfd"})
    assert r.status_code == 200
    anna = world["new_client"]("anna@test.de")
    assert anna.get("/api/design").json()["effective"]["preset"] == "meer"
    admin.put("/api/design/mein", json=SUN)
    assert admin.get("/api/design").json()["effective"]["preset"] == "sonnenaufgang"   # eigenes geht vor
    planer = world["new_client"]("planer@test.de")
    assert planer.put("/api/design/firma", json=SUN).status_code == 403
    admin.delete("/api/design/firma")
    assert anna.get("/api/design").json()["effective"] is None


def test_text_options(world):
    admin = world["admin"]
    r = admin.put("/api/design/mein", json={**SUN, "font_size": "sehr_gross", "font": "klassisch", "headings": "kraeftig", "line": "weit", "contrast": "hoch"})
    assert r.status_code == 200 and r.json()["mine"]["font_size"] == "sehr_gross" and r.json()["mine"]["contrast"] == "hoch"
    assert admin.put("/api/design/mein", json={**SUN, "font_size": "riesig"}).status_code == 422
    assert admin.put("/api/design/mein", json={**SUN, "font": "Comic Sans"}).status_code == 422
