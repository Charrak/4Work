"""Personalfragebogen per E-Mail-Link.

Die Leitung schickt einer (künftigen) Mitarbeiterin einen persönlichen Link. Sie füllt den Fragebogen
selbst aus; die Angaben liegen verschlüsselt bereit, bis die Leitung sie prüft und in die Personalakte
übernimmt (danach werden sie hier gelöscht). Der Link ist nur über HTTPS erlaubt, gilt 14 Tage und nur einmal.
"""
import hashlib
import json
import secrets
from datetime import timedelta
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..config import settings
from ..db import get_db
from ..deps import require
from ..models import FragebogenInvite, Setting, Tenant, User
from ..ratelimit import sensitive_limiter
from ..services.firma import get_visible_user
from ..services import personalbogen
from ..services.audit import audit
from ..services.common import notify_users
from ..services.mailer import load_config, send_mail_detail
from ..utils import utcnow
from .personnel import _record, store_fragebogen

router = APIRouter(prefix="/api", tags=["fragebogen-link"])
VALID = timedelta(days=14)


def _hash(t: str) -> str:
    return hashlib.sha256(t.encode()).hexdigest()


def https_ok() -> bool:
    return settings.app_url.startswith("https://") or settings.env == "test"


def _company(db: Session, tenant_id: int) -> str:
    return db.scalar(select(Setting.value).where(Setting.tenant_id == tenant_id, Setting.key == "company_name")) \
        or (db.get(Tenant, tenant_id).name if db.get(Tenant, tenant_id) else "")


def _out(i: FragebogenInvite) -> dict:
    status = "abgelaufen" if i.status == "offen" and i.expires_at < utcnow() else i.status
    return {"id": i.id, "user_id": i.user_id, "name": i.name, "email": i.email, "status": status,
            "created_at": i.created_at, "expires_at": i.expires_at, "submitted_at": i.submitted_at}


class InviteIn(BaseModel):
    email: str = Field(min_length=5, max_length=200)
    name: str = Field(min_length=1, max_length=120)
    user_id: Optional[int] = None
    send: bool = True


@router.post("/personnel/einladungen", status_code=201)
def create_invite(body: InviteIn, request: Request, user: User = Depends(require("users.manage")), db: Session = Depends(get_db)):
    if not https_ok():
        raise HTTPException(409, "Aus Datenschutzgründen geht der Fragebogen-Link nur über eine verschlüsselte Verbindung (HTTPS). "
                                 "Bitte zuerst die Domain mit HTTPS einrichten und APP_URL auf https://… setzen.")
    if body.user_id:
        get_visible_user(db, user, body.user_id)
    token = secrets.token_urlsafe(32)
    inv = FragebogenInvite(tenant_id=user.tenant_id, user_id=body.user_id, name=body.name.strip(), email=body.email.strip(),
                           token_hash=_hash(token), created_by=user.id, expires_at=utcnow() + VALID)
    db.add(inv)
    db.flush()
    link = f"{settings.app_url}/fragebogen/{token}"
    sent, msg = _send_invite_mail(db, user, inv, link) if body.send else (False, "")
    audit(db, user, "personnel.invite", f"einladung={inv.id} user={body.user_id or '-'} mail={'ja' if sent else 'nein'}", request)
    db.commit()
    return {**_out(inv), "link": link, "mail_sent": sent, "mail_message": msg}


def _send_invite_mail(db: Session, user: User, inv: FragebogenInvite, link: str) -> tuple[bool, str]:
    first = inv.name.split(" ")[0]
    company = _company(db, user.tenant_id)
    return send_mail_detail(inv.email, f"{company}: bitte Personalfragebogen ausfüllen", "\n".join([
        f"Hallo {first},", "",
        f"für deinen Start bei {company} brauchen wir ein paar Angaben für die Lohnabrechnung "
        "(z. B. Steuer-ID, Sozialversicherungsnummer, Krankenkasse, Bankverbindung).", "",
        "Bitte fülle den Fragebogen über diesen persönlichen Link aus (gültig 14 Tage, nur einmal):", link, "",
        "Die Verbindung ist verschlüsselt, deine Angaben werden verschlüsselt gespeichert und nur von der Personalverwaltung gesehen.", "",
        "Viele Grüße", user.name, company]), load_config(user.tenant_id))


@router.get("/personnel/einladungen")
def list_invites(user: User = Depends(require("users.manage")), db: Session = Depends(get_db)):
    rows = db.scalars(select(FragebogenInvite).where(FragebogenInvite.tenant_id == user.tenant_id,
                                                     FragebogenInvite.status.in_(("offen", "eingereicht")))
                      .order_by(FragebogenInvite.created_at.desc()).limit(100)).all()
    return {"https": https_ok(), "items": [_out(i) for i in rows]}


def _inv(db: Session, tenant_id: int, inv_id: int) -> FragebogenInvite:
    i = db.get(FragebogenInvite, inv_id)
    if not i or i.tenant_id != tenant_id:
        raise HTTPException(404, "Fragebogen nicht gefunden")
    return i


@router.get("/personnel/einladungen/{inv_id}")
def get_invite(inv_id: int, request: Request, user: User = Depends(require("users.manage")), db: Session = Depends(get_db)):
    i = _inv(db, user.tenant_id, inv_id)
    data = json.loads(i.data) if i.data else {}
    audit(db, user, "personnel.invite_view", f"einladung={i.id}", request)
    db.commit()
    return {**_out(i), "data": data, "hints": personalbogen.hints(data), **personalbogen.completeness(data)}


class TakeIn(BaseModel):
    user_id: int


@router.post("/personnel/einladungen/{inv_id}/uebernehmen")
def take_over(inv_id: int, body: TakeIn, request: Request, user: User = Depends(require("users.manage")), db: Session = Depends(get_db)):
    """Eingereichte Angaben in die Personalakte übernehmen (vorhandene Werte werden ergänzt/überschrieben)."""
    i = _inv(db, user.tenant_id, inv_id)
    if i.status != "eingereicht":
        raise HTTPException(409, "Es liegen (noch) keine eingereichten Angaben vor")
    t = get_visible_user(db, user, body.user_id)
    sent = {k: v for k, v in (json.loads(i.data) if i.data else {}).items() if k not in personalbogen.EMPLOYER_ONLY}
    merged = {**_record(db, t), **sent}
    try:
        data = personalbogen.validate(merged)
    except ValueError as e:
        raise HTTPException(422, str(e))
    store_fragebogen(db, user, t, data)
    i.status, i.user_id, i.data = "uebernommen", t.id, ""     # Kopie löschen (Datensparsamkeit)
    audit(db, user, "personnel.invite_take", f"einladung={i.id} user={t.id}", request)
    db.commit()
    return {"ok": True, "user_id": t.id, **personalbogen.completeness(data)}


@router.delete("/personnel/einladungen/{inv_id}", status_code=204)
def discard(inv_id: int, request: Request, user: User = Depends(require("users.manage")), db: Session = Depends(get_db)):
    i = _inv(db, user.tenant_id, inv_id)
    i.status, i.data = "verworfen", ""
    audit(db, user, "personnel.invite_discard", f"einladung={i.id}", request)
    db.commit()


@router.post("/personnel/einladungen/{inv_id}/erneut-senden")
def resend_invite(inv_id: int, request: Request, user: User = Depends(require("users.manage")), db: Session = Depends(get_db)):
    """Offenen Link erneut verschicken: neuer Token und neue Laufzeit, der alte Link wird ungültig."""
    if not https_ok():
        raise HTTPException(409, "Aus Datenschutzgründen geht der Fragebogen-Link nur über eine verschlüsselte Verbindung (HTTPS).")
    i = _inv(db, user.tenant_id, inv_id)
    if i.status != "offen":
        raise HTTPException(409, "Nur offene Fragebögen können erneut verschickt werden")
    token = secrets.token_urlsafe(32)
    i.token_hash, i.expires_at = _hash(token), utcnow() + VALID
    link = f"{settings.app_url}/fragebogen/{token}"
    sent, msg = _send_invite_mail(db, user, i, link)
    audit(db, user, "personnel.invite_resend", f"einladung={i.id} mail={'ja' if sent else 'nein'}", request)
    db.commit()
    return {**_out(i), "link": link, "mail_sent": sent, "mail_message": msg}


# ---------- öffentlich: über den Link ----------
def _by_token(db: Session, token: str) -> FragebogenInvite:
    i = db.scalar(select(FragebogenInvite).where(FragebogenInvite.token_hash == _hash(token or "")))
    if not i or i.status != "offen":
        raise HTTPException(404, "Dieser Link ist ungültig oder wurde schon benutzt.")
    if i.expires_at < utcnow():
        raise HTTPException(410, "Dieser Link ist abgelaufen – bitte bei der Personalverwaltung einen neuen anfordern.")
    return i


@router.get("/oeffentlich/fragebogen/{token}", dependencies=[Depends(sensitive_limiter)])
def public_form(token: str, db: Session = Depends(get_db)):
    i = _by_token(db, token)
    parts = i.name.rsplit(" ", 1)
    pre = {"vorname": parts[0], "nachname": parts[1]} if len(parts) == 2 else {"vorname": i.name}
    return {"name": i.name, "company": _company(db, i.tenant_id), "expires_at": i.expires_at,
            "sections": personalbogen.self_service_sections(), "prefill": pre}


class PublicIn(BaseModel):
    data: dict
    consent: bool


@router.post("/oeffentlich/fragebogen/{token}", dependencies=[Depends(sensitive_limiter)])
def public_submit(token: str, body: PublicIn, db: Session = Depends(get_db)):
    i = _by_token(db, token)
    if not body.consent:
        raise HTTPException(422, "Bitte bestätige den Datenschutzhinweis")
    own = {k: v for k, v in (body.data or {}).items() if k not in personalbogen.EMPLOYER_ONLY}   # Vertragsdaten legt die Leitung fest
    try:
        data = personalbogen.validate(own)
    except ValueError as e:
        raise HTTPException(422, str(e))
    i.data, i.status, i.submitted_at = json.dumps(data, ensure_ascii=False), "eingereicht", utcnow()
    db.commit()
    if i.created_by:
        notify_users(db, i.tenant_id, [i.created_by], "Personalfragebogen eingegangen",
                     f"{i.name} hat den Personalfragebogen ausgefüllt. Bitte prüfen und übernehmen (Verwaltung → Mitarbeiter).")
    miss = [m for m in personalbogen.completeness(data)["missing"]
            if m not in {personalbogen.FIELDS[k]["label"] for k in personalbogen.EMPLOYER_ONLY}]
    return {"ok": True, "missing": miss, "complete": not miss}
