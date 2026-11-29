"""Studio-Terminal: Mitarbeiter stempeln mit hinterlegtem NFC-Armband.

1. Antippen = Kommen, 2. = Pause, 3. = Pause zurück (danach wieder Pause/Pause zurück).
Nach „Pause“ bietet das Terminal kurz „Stattdessen Feierabend“ an (= Gehen).
"""
import hashlib
import re
import secrets
from datetime import timedelta
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db import get_db
from ..deps import require
from ..models import NfcTag, Tenant, Terminal, User
from ..schemas import ClockIn
from ..services.audit import audit
from ..services.common import changed, get_user_or_404, permissions_for
from ..utils import to_local, utcnow
from .time import _end_break, _open_entry, perform_clock_in

router = APIRouter(prefix="/api", tags=["terminal"])
SWITCH_WINDOW = timedelta(seconds=45)   # so lange darf „Pause“ in „Feierabend“ geändert werden
DOUBLE_TAP = timedelta(seconds=4)       # versehentliches Doppel-Antippen ignorieren


def norm_uid(uid: str) -> str:
    u = re.sub(r"[^0-9A-Za-z]", "", uid or "").upper()
    if len(u) < 4 or len(u) > 64:
        raise HTTPException(422, "Band-Kennung ungültig – bitte das Band erneut an das Lesegerät halten")
    return u


def uid_hash(tenant_id: int, uid: str) -> str:
    return hashlib.sha256(f"{tenant_id}:{norm_uid(uid)}".encode()).hexdigest()


def _tok(t: str) -> str:
    return hashlib.sha256(t.encode()).hexdigest()


# ---------- Bänder verwalten ----------
class TagIn(BaseModel):
    uid: str = Field(min_length=4, max_length=80)
    label: str = Field(default="", max_length=80)


def _tag_out(t: NfcTag) -> dict:
    return {"id": t.id, "user_id": t.user_id, "label": t.label, "active": t.active,
            "created_at": t.created_at, "last_used": t.last_used}


@router.get("/users/{user_id}/nfc")
def list_tags(user_id: int, user: User = Depends(require("users.manage")), db: Session = Depends(get_db)):
    get_user_or_404(db, user.tenant_id, user_id)
    return [_tag_out(t) for t in db.scalars(select(NfcTag).where(NfcTag.user_id == user_id).order_by(NfcTag.id)).all()]


@router.post("/users/{user_id}/nfc", status_code=201)
def add_tag(user_id: int, body: TagIn, request: Request, user: User = Depends(require("users.manage")),
            db: Session = Depends(get_db)):
    target = get_user_or_404(db, user.tenant_id, user_id)
    h = uid_hash(user.tenant_id, body.uid)
    other = db.scalar(select(NfcTag).where(NfcTag.tenant_id == user.tenant_id, NfcTag.uid_hash == h))
    if other:
        owner = db.get(User, other.user_id)
        raise HTTPException(409, f"Dieses Band ist bereits {owner.name if owner else 'jemandem'} zugeordnet")
    t = NfcTag(tenant_id=user.tenant_id, user_id=target.id, uid_hash=h, label=body.label.strip() or "Armband")
    db.add(t)
    db.flush()
    audit(db, user, "nfc.add", f"user={target.id} band={t.id}", request)
    db.commit()
    return _tag_out(t)


@router.delete("/nfc/{tag_id}", status_code=204)
def delete_tag(tag_id: int, request: Request, user: User = Depends(require("users.manage")), db: Session = Depends(get_db)):
    t = db.get(NfcTag, tag_id)
    if not t or t.tenant_id != user.tenant_id:
        raise HTTPException(404, "Band nicht gefunden")
    db.delete(t)
    audit(db, user, "nfc.delete", f"user={t.user_id} band={t.id}", request)
    db.commit()


# ---------- Terminals verwalten ----------
class TerminalIn(BaseModel):
    name: str = Field(min_length=1, max_length=80)


@router.get("/terminals")
def list_terminals(user: User = Depends(require("settings.manage")), db: Session = Depends(get_db)):
    rows = db.scalars(select(Terminal).where(Terminal.tenant_id == user.tenant_id, Terminal.active.is_(True))
                      .order_by(Terminal.id)).all()
    return [{"id": t.id, "name": t.name, "created_at": t.created_at, "last_seen": t.last_seen} for t in rows]


@router.post("/terminals", status_code=201)
def create_terminal(body: TerminalIn, request: Request, user: User = Depends(require("settings.manage")),
                    db: Session = Depends(get_db)):
    token = "term_" + secrets.token_urlsafe(32)
    t = Terminal(tenant_id=user.tenant_id, name=body.name.strip(), token_hash=_tok(token), created_by=user.id)
    db.add(t)
    db.flush()
    audit(db, user, "terminal.create", f"terminal={t.id} {t.name}", request)
    db.commit()
    return {"id": t.id, "name": t.name, "token": token}   # Token nur einmal – wird im Gerät gespeichert


@router.delete("/terminals/{terminal_id}", status_code=204)
def delete_terminal(terminal_id: int, request: Request, user: User = Depends(require("settings.manage")),
                    db: Session = Depends(get_db)):
    t = db.get(Terminal, terminal_id)
    if not t or t.tenant_id != user.tenant_id:
        raise HTTPException(404, "Terminal nicht gefunden")
    t.active = False
    audit(db, user, "terminal.delete", f"terminal={t.id}", request)
    db.commit()


# ---------- Am Terminal stempeln ----------
def current_terminal(request: Request, db: Session = Depends(get_db)) -> Terminal:
    tok = request.headers.get("x-terminal-token", "")
    t = db.scalar(select(Terminal).where(Terminal.token_hash == _tok(tok), Terminal.active.is_(True))) if tok else None
    if not t:
        raise HTTPException(401, "Dieses Gerät ist kein (aktives) Studio-Terminal mehr")
    t.last_seen = utcnow()
    return t


@router.get("/terminal/info")
def terminal_info(t: Terminal = Depends(current_terminal), db: Session = Depends(get_db)):
    tenant = db.get(Tenant, t.tenant_id)
    db.commit()
    return {"name": t.name, "company": tenant.name if tenant else ""}


class TapIn(BaseModel):
    uid: str = Field(min_length=1, max_length=80)


def _person(db: Session, t: Terminal, uid: str) -> tuple[NfcTag, User]:
    tag = db.scalar(select(NfcTag).where(NfcTag.tenant_id == t.tenant_id, NfcTag.uid_hash == uid_hash(t.tenant_id, uid),
                                         NfcTag.active.is_(True)))
    if not tag:
        raise HTTPException(404, "Dieses Band ist nicht hinterlegt. Bitte bei der Studioleitung melden.")
    u = db.get(User, tag.user_id)
    if not u or not u.is_active or u.deleted_at:
        raise HTTPException(403, "Dieses Band gehört zu keinem aktiven Konto")
    if "time.clock" not in permissions_for(db, u):
        raise HTTPException(403, f"{u.name} darf nicht stempeln")
    return tag, u


def _first(name: str) -> str:
    return (name or "").split(" ")[0]


@router.post("/terminal/tap")
def tap(body: TapIn, request: Request, t: Terminal = Depends(current_terminal), db: Session = Depends(get_db)):
    tag, u = _person(db, t, body.uid)
    now = utcnow()
    via = f" via Terminal „{t.name}“"
    if tag.last_used and now - tag.last_used < DOUBLE_TAP:
        db.commit()
        return {"action": "ignored", "name": _first(u.name), "message": "Schon erfasst – bitte nur einmal antippen."}
    tag.last_used = now
    e = _open_entry(db, u)
    if not e:
        e = perform_clock_in(db, u, request, ClockIn(), via)
        action, msg = "in", "Willkommen! Du bist eingestempelt."
    elif not e.break_start:
        e.break_start = now
        audit(db, u, "time.break_start", f"entry={e.id}{via}", request)
        action, msg = "break_start", "Pause gestartet – guten Appetit!"
    else:
        _end_break(e, now)
        audit(db, u, "time.break_end", f"entry={e.id} pause={e.break_taken_min}{via}", request)
        action, msg = "break_end", "Pause beendet – weiter geht's!"
    db.commit()
    changed(u.tenant_id, "time")
    return {"action": action, "name": _first(u.name), "message": msg, "at": to_local(now).strftime("%H:%M"),
            "can_go": action == "break_start", "break_min": e.break_taken_min or 0}


@router.post("/terminal/gehen")
def go_home(body: TapIn, request: Request, t: Terminal = Depends(current_terminal), db: Session = Depends(get_db)):
    """Direkt nach „Pause“: stattdessen ausstempeln (Feierabend)."""
    tag, u = _person(db, t, body.uid)
    now = utcnow()
    e = _open_entry(db, u)
    if not e or not tag.last_used or now - tag.last_used > SWITCH_WINDOW:
        raise HTTPException(409, "Bitte das Band erneut antippen")
    if e.break_start and now - e.break_start <= SWITCH_WINDOW:
        e.break_start = None          # die eben gestartete Pause zählt nicht
    _end_break(e, now)
    e.clock_out = now
    audit(db, u, "time.clock_out", f"entry={e.id} via Terminal „{t.name}“", request)
    db.commit()
    changed(u.tenant_id, "time")
    worked = int((e.clock_out - e.clock_in).total_seconds() // 60) - (e.break_taken_min or 0)
    return {"action": "out", "name": _first(u.name), "message": "Feierabend – bis bald!", "at": to_local(now).strftime("%H:%M"),
            "worked": f"{worked // 60}:{worked % 60:02d} h"}
