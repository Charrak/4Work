"""PDF-Vertragsvorlagen: leere Arbeitsverträge hochladen und Ausfüllfelder festlegen.

Hochladen und Felder bearbeiten nur mit Recht „contracts.templates“. Lesen (zum Ausfüllen in der
Personalakte) zusätzlich mit „users.manage“. Die PDF-Datei liegt verschlüsselt im Dokumentenordner.
Ausgefüllt wird im Browser (pdf-lib); das fertige PDF wird an den Vertrag in der Personalakte gehängt.
"""
import json
import uuid
from pathlib import Path
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import Response
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..config import settings
from ..db import get_db
from ..deps import get_current_user, require
from ..models import ContractTemplate, User
from ..ratelimit import upload_limiter
from ..services import crypto, vorlagenfelder
from ..services.audit import audit
from ..services.common import permissions_for
from ..utils import utcnow
from .documents import storage_dir

router = APIRouter(prefix="/api/vertragsvorlagen", tags=["vertragsvorlagen"])
KINDS = {"unbefristet", "befristet", "minijob", "aenderung"}


def can_read(user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> User:
    perms = permissions_for(db, user)
    if "contracts.templates" not in perms and "users.manage" not in perms:
        raise HTTPException(403, "Keine Berechtigung")
    return user


async def read_pdf(request: Request) -> bytes:
    max_bytes = settings.max_upload_mb * 1024 * 1024
    cl = request.headers.get("content-length")
    if cl and cl.isdigit() and int(cl) > max_bytes:
        raise HTTPException(413, f"Datei zu groß (maximal {settings.max_upload_mb} MB)")
    data = bytearray()
    async for chunk in request.stream():
        data.extend(chunk)
        if len(data) > max_bytes:
            raise HTTPException(413, f"Datei zu groß (maximal {settings.max_upload_mb} MB)")
    if not bytes(data[:4]) == b"%PDF":
        raise HTTPException(422, "Bitte eine PDF-Datei hochladen")
    return bytes(data)


def _get(db: Session, user: User, tid: int) -> ContractTemplate:
    t = db.get(ContractTemplate, tid)
    if not t or t.tenant_id != user.tenant_id or t.deleted_at:
        raise HTTPException(404, "Vorlage nicht gefunden")
    return t


def _out(t: ContractTemplate) -> dict:
    return {"id": t.id, "name": t.name, "kind": t.kind, "filename": t.filename, "size": t.size,
            "fields": json.loads(t.fields or "[]"), "created_at": t.created_at.isoformat() + "Z",
            "updated_at": t.updated_at.isoformat() + "Z" if t.updated_at else None}


@router.get("/quellen")
def quellen(user: User = Depends(can_read)):
    return {"groups": vorlagenfelder.schema()}


@router.get("")
def list_templates(user: User = Depends(can_read), db: Session = Depends(get_db)):
    rows = db.scalars(select(ContractTemplate).where(ContractTemplate.tenant_id == user.tenant_id,
                                                     ContractTemplate.deleted_at.is_(None))
                      .order_by(ContractTemplate.name)).all()
    return [_out(t) for t in rows]


@router.post("", status_code=201, dependencies=[Depends(upload_limiter)])
async def upload_template(request: Request, filename: str = Query(..., min_length=1, max_length=255),
                          name: str = Query("", max_length=200), kind: Optional[str] = Query(None),
                          user: User = Depends(require("contracts.templates")), db: Session = Depends(get_db)):
    """Leeren Vertrag als PDF hochladen (roher Request-Body)."""
    if kind and kind not in KINDS:
        raise HTTPException(422, "Unbekannte Vertragsart")
    fname = Path(filename.replace("\\", "/")).name
    if not fname.lower().endswith(".pdf"):
        raise HTTPException(422, "Bitte eine PDF-Datei hochladen")
    data = await read_pdf(request)
    stored = uuid.uuid4().hex
    await run_in_threadpool((storage_dir() / stored).write_bytes, crypto.encrypt_doc(data))
    t = ContractTemplate(tenant_id=user.tenant_id, name=(name.strip() or Path(fname).stem)[:200], kind=kind,
                         filename=fname, stored_name=stored, size=len(data), fields="[]", created_by=user.id)
    db.add(t)
    db.flush()
    audit(db, user, "contract_template.upload", f"vorlage={t.id}", request)
    db.commit()
    return _out(t)


@router.get("/{tid}/pdf")
def template_pdf(tid: int, user: User = Depends(can_read), db: Session = Depends(get_db)):
    t = _get(db, user, tid)
    path = Path(settings.documents_dir) / t.stored_name
    if not path.is_file():
        raise HTTPException(404, "Die Datei fehlt auf dem Server")
    try:
        content = crypto.decrypt_doc(path.read_bytes())
    except crypto.CryptoError as e:
        raise HTTPException(500, str(e))
    return Response(content, media_type="application/pdf",
                    headers={"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
                             "Content-Disposition": "attachment; filename=\"vorlage.pdf\""})


class TemplateIn(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    kind: Optional[str] = None
    fields: list = []


@router.put("/{tid}")
def update_template(tid: int, body: TemplateIn, request: Request, user: User = Depends(require("contracts.templates")),
                    db: Session = Depends(get_db)):
    t = _get(db, user, tid)
    if body.kind and body.kind not in KINDS:
        raise HTTPException(422, "Unbekannte Vertragsart")
    try:
        fields = vorlagenfelder.check_fields(body.fields)
    except ValueError as e:
        raise HTTPException(422, str(e))
    t.name, t.kind, t.fields = body.name.strip(), body.kind or None, json.dumps(fields, ensure_ascii=False)
    audit(db, user, "contract_template.update", f"vorlage={t.id} felder={len(fields)}", request)
    db.commit()
    return _out(t)


@router.delete("/{tid}", status_code=204)
def delete_template(tid: int, request: Request, user: User = Depends(require("contracts.templates")),
                    db: Session = Depends(get_db)):
    """Vorlage ausblenden. Die Datei bleibt erhalten, damit bereits erzeugte Verträge nachvollziehbar bleiben."""
    t = _get(db, user, tid)
    t.deleted_at = utcnow()
    audit(db, user, "contract_template.delete", f"vorlage={t.id}", request)
    db.commit()
