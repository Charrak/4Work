"""Eigenes Firmenlogo."""
PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 64


def test_logo_upload_public_read_and_reset(world):
    admin, anna = world["admin"], world["new_client"]("anna@test.de")
    assert admin.get("/api/branding").json() == {"logo_version": None}
    assert admin.get("/api/branding/logo").status_code == 404
    assert anna.post("/api/admin/logo", content=PNG).status_code == 403            # nur mit Einstellungsrecht
    assert admin.post("/api/admin/logo", content=b"<svg onload=alert(1)>").status_code == 422
    assert admin.post("/api/admin/logo", content=b"x" * (1024 * 1024 + 1)).status_code == 413
    r = admin.post("/api/admin/logo", content=PNG)
    assert r.status_code == 201
    v = r.json()["logo_version"]
    assert admin.get("/api/branding").json()["logo_version"] == v
    img = anna.get("/api/branding/logo")
    assert img.status_code == 200 and img.headers["content-type"] == "image/png" and img.content == PNG
    assert "logo_data" not in admin.get("/api/admin/settings").json()
    assert admin.delete("/api/admin/logo").status_code == 204
    assert admin.get("/api/branding/logo").status_code == 404
