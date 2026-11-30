"""Eigenes Firmenlogo: hochladen (Einstellungen), öffentlich abrufbar (Anmeldeseite, Menü, Ausdrucke).

Gespeichert wird das Bild in der Datenbank (Tabelle settings) – so ist es automatisch in jedem Backup enthalten.
Erlaubt sind nur PNG, JPG und WebP (kein SVG: das könnte Skripte enthalten).
"""
import base64
import time

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db import get_db
from ..deps import require
from ..models import Setting, User
from ..services.audit import audit
from ..services.common import changed

router = APIRouter(tags=["branding"])
MAX_LOGO_BYTES = 1024 * 1024
KEYS = ("logo_data", "logo_mime", "logo_version")


def _detect(data: bytes):
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        return "image/png"
    if data[:3] == b"\xff\xd8\xff":
        return "image/jpeg"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    return None


def _get(db: Session, key: str, tenant_id=None):
    q = select(Setting).where(Setting.key == key)
    if tenant_id is not None:
        q = q.where(Setting.tenant_id == tenant_id)
    return db.scalars(q.order_by(Setting.tenant_id)).first()


@router.get("/api/branding")
def branding_info(db: Session = Depends(get_db)):
    """Öffentlich (auch vor der Anmeldung): Version des Logos, damit Browser ein neues Logo sofort laden."""
    v = _get(db, "logo_version")
    return {"logo_version": v.value if v and v.value else None}


@router.get("/api/branding/logo")
def branding_logo(db: Session = Depends(get_db)):
    data, mime = _get(db, "logo_data"), _get(db, "logo_mime")
    if not data or not data.value or not mime:
        raise HTTPException(404, "Kein eigenes Logo hinterlegt")
    return Response(base64.b64decode(data.value), media_type=mime.value,
                    headers={"Cache-Control": "public, max-age=86400", "X-Content-Type-Options": "nosniff"})


@router.post("/api/admin/logo", status_code=201)
async def upload_logo(request: Request, user: User = Depends(require("settings.manage")), db: Session = Depends(get_db)):
    data = bytearray()
    async for chunk in request.stream():
        data.extend(chunk)
        if len(data) > MAX_LOGO_BYTES:
            raise HTTPException(413, "Das Logo ist zu groß (maximal 1 MB)")
    mime = _detect(bytes(data))
    if not mime:
        raise HTTPException(422, "Bitte ein Bild als PNG, JPG oder WebP hochladen")
    from fastapi.concurrency import run_in_threadpool
    from ..services import virenscan
    await run_in_threadpool(virenscan.check_upload, bytes(data))
    version = str(int(time.time()))
    for key, value in (("logo_data", base64.b64encode(bytes(data)).decode()), ("logo_mime", mime), ("logo_version", version)):
        row = _get(db, key, user.tenant_id)
        if row:
            row.value = value
        else:
            db.add(Setting(tenant_id=user.tenant_id, key=key, value=value))
    audit(db, user, "settings.logo", f"neues Logo {mime} {len(data)} Bytes", request)
    db.commit()
    changed(user.tenant_id, "branding")
    return {"logo_version": version}


@router.delete("/api/admin/logo", status_code=204)
def delete_logo(request: Request, user: User = Depends(require("settings.manage")), db: Session = Depends(get_db)):
    for key in KEYS:
        row = _get(db, key, user.tenant_id)
        if row:
            db.delete(row)
    audit(db, user, "settings.logo", "Logo zurückgesetzt", request)
    db.commit()
    changed(user.tenant_id, "branding")
