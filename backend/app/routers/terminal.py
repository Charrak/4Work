"""Studio-Terminal: Mitarbeiter stempeln mit hinterlegtem NFC-Armband – oder ohne Band mit Name + PIN.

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
from ..services.firma import firma_members, get_visible_user
from ..services import datev
from ..services.audit import audit
from ..services.common import changed, permissions_for
from ..deps import get_current_user
from ..security import hash_password, verify_password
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


def uid_variants(uid: str) -> set[str]:
    """Dieselbe Band-Kennung in den üblichen Schreibweisen: USB-Leser liefern oft eine Dezimalzahl
    (z. B. 0123456789), das Handy-NFC Hex mit Doppelpunkten (04:A2:3B:…) – teils in umgekehrter Byte-Reihenfolge."""
    u = norm_uid(uid)
    out = {u}
    try:
        if u.isdigit() and len(u) <= 20:
            n = int(u)
            if n:
                hx = format(n, "X")
                hx = hx.zfill(len(hx) + len(hx) % 2)
                b = bytes.fromhex(hx)
                out |= {hx, b[::-1].hex().upper()}
                if len(b) < 4:
                    b4 = b.rjust(4, b"\0")
                    out |= {b4.hex().upper(), b4[::-1].hex().upper()}
        if all(c in "0123456789ABCDEF" for c in u) and len(u) % 2 == 0 and len(u) <= 20:
            b = bytes.fromhex(u)
            for n in (int.from_bytes(b, "big"), int.from_bytes(b[::-1], "big")):
                out |= {str(n), str(n).zfill(10)}
            out.add(b[::-1].hex().upper())
    except ValueError:
        pass
    return {v for v in out if 4 <= len(v) <= 64}


def uid_hashes(tenant_id: int, uid: str) -> set[str]:
    return {hashlib.sha256(f"{tenant_id}:{v}".encode()).hexdigest() for v in uid_variants(uid)}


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
    get_visible_user(db, user, user_id)
    return [_tag_out(t) for t in db.scalars(select(NfcTag).where(NfcTag.user_id == user_id).order_by(NfcTag.id)).all()]


@router.post("/users/{user_id}/nfc", status_code=201)
def add_tag(user_id: int, body: TagIn, request: Request, user: User = Depends(require("users.manage")),
            db: Session = Depends(get_db)):
    target = get_visible_user(db, user, user_id)
    h = uid_hash(user.tenant_id, body.uid)
    other = db.scalar(select(NfcTag).where(NfcTag.tenant_id == user.tenant_id,
                                           NfcTag.uid_hash.in_(uid_hashes(user.tenant_id, body.uid))).limit(1))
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
    firma: Optional[str] = Field(default=None, max_length=20)   # Lohnfirma des Standorts (bei mehreren Firmen Pflicht)


def terminal_members(db: Session, t: Terminal) -> Optional[set[int]]:
    """Personen, die an diesem Terminal stempeln dürfen; None = alle (nur eine Firma)."""
    if not t.firma:
        return None
    return firma_members(db, t.tenant_id, t.firma)


@router.get("/terminals")
def list_terminals(user: User = Depends(require("settings.manage")), db: Session = Depends(get_db)):
    rows = db.scalars(select(Terminal).where(Terminal.tenant_id == user.tenant_id, Terminal.active.is_(True))
                      .order_by(Terminal.id)).all()
    return [{"id": t.id, "name": t.name, "firma": t.firma, "created_at": t.created_at, "last_seen": t.last_seen} for t in rows]


@router.post("/terminals", status_code=201)
def create_terminal(body: TerminalIn, request: Request, user: User = Depends(require("settings.manage")),
                    db: Session = Depends(get_db)):
    cfg = datev.load(db, user.tenant_id)
    keys = {f["key"] for f in cfg["firmen"]}
    firma = body.firma or None
    if len(keys) > 1 and not firma:
        raise HTTPException(422, "Bitte die Firma des Terminals wählen")
    if firma and firma not in keys:
        raise HTTPException(422, "Unbekannte Firma")
    token = "term_" + secrets.token_urlsafe(32)
    t = Terminal(tenant_id=user.tenant_id, name=body.name.strip(), token_hash=_tok(token), created_by=user.id,
                 firma=firma if len(keys) > 1 else None)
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
    from .hanti import load_config
    cfg = load_config(db, t.tenant_id)
    cfg_f = datev.load(db, t.tenant_id)
    firma_name = next((f["name"] or f["key"] for f in cfg_f["firmen"] if f["key"] == t.firma), "") if t.firma else ""
    return {"name": t.name, "company": tenant.name if tenant else "", "firma": firma_name,
            "hanti": {k: cfg[k] for k in ("studio", "kommen", "pause", "gehen")} | {"nur_eigene": cfg["nur_eigene"]}}


class TapIn(BaseModel):
    uid: str = Field(min_length=1, max_length=80)


def _person(db: Session, t: Terminal, uid: str) -> tuple[NfcTag, User]:
    tag = db.scalar(select(NfcTag).where(NfcTag.tenant_id == t.tenant_id, NfcTag.uid_hash.in_(uid_hashes(t.tenant_id, uid)),
                                         NfcTag.active.is_(True)).limit(1))
    members = terminal_members(db, t)
    if not tag or (members is not None and tag.user_id not in members):
        raise HTTPException(404, "Dieses Band ist nicht hinterlegt. Bitte bei der Studioleitung melden.")
    u = db.get(User, tag.user_id)
    if not u or not u.is_active or u.deleted_at:
        raise HTTPException(403, "Dieses Band gehört zu keinem aktiven Konto")
    if "time.clock" not in permissions_for(db, u):
        raise HTTPException(403, f"{u.name} darf nicht stempeln")
    return tag, u


def _first(name: str) -> str:
    return (name or "").split(" ")[0]


def _today(e, now) -> dict:
    """Kurzer Tagesstand für die Anzeige am Terminal: wann eingestempelt, Pause, bisher gearbeitet."""
    if not e:
        return {}
    brk = e.break_taken_min or 0
    running = int((now - e.break_start).total_seconds() // 60) if e.break_start else 0
    end = e.clock_out or now
    worked = max(0, int((end - e.clock_in).total_seconds() // 60) - brk - running)
    return {"kommen": to_local(e.clock_in).strftime("%H:%M"), "pause_min": brk + running,
            "pause_seit": to_local(e.break_start).strftime("%H:%M") if e.break_start else None,
            "gehen": to_local(e.clock_out).strftime("%H:%M") if e.clock_out else None,
            "bisher": f"{worked // 60}:{worked % 60:02d} h"}


def _do_tap(db: Session, request: Request, t: Terminal, u: User, how: str) -> dict:
    now = utcnow()
    via = f" via Terminal „{t.name}“ ({how})"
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
            "can_go": action == "break_start", "break_min": e.break_taken_min or 0, "heute": _today(e, now)}


@router.post("/terminal/tap")
def tap(body: TapIn, request: Request, t: Terminal = Depends(current_terminal), db: Session = Depends(get_db)):
    tag, u = _person(db, t, body.uid)
    now = utcnow()
    if tag.last_used and now - tag.last_used < DOUBLE_TAP:
        db.commit()
        return {"action": "ignored", "name": _first(u.name), "message": "Schon erfasst – bitte nur einmal antippen.",
                "at": to_local(tag.last_used).strftime("%H:%M"), "heute": _today(_open_entry(db, u), now)}
    tag.last_used = now
    return _do_tap(db, request, t, u, "Band")


# ---------- Ohne Band: Name + PIN ----------
PIN_MAX_FAILS = 5
PIN_LOCK = timedelta(minutes=10)


def _check_pin(pin: str) -> str:
    if not re.fullmatch(r"\d{6}", pin or ""):   # D5: mindestens 6 Ziffern
        raise HTTPException(422, "Die PIN hat 6 Ziffern")
    if len(set(pin)) == 1 or pin in "0123456789" or pin in "9876543210":
        raise HTTPException(422, "Bitte keine zu einfache PIN wie 1111 oder 1234")
    return pin


@router.get("/terminal/personen")
def terminal_people(t: Terminal = Depends(current_terminal), db: Session = Depends(get_db)):
    """Namensliste für „Ohne Band“: nur Personen mit PIN (Vorname + Initial des Nachnamens)."""
    rows = db.scalars(select(User).where(User.tenant_id == t.tenant_id, User.is_active.is_(True), User.deleted_at.is_(None),
                                         User.terminal_pin_hash.is_not(None)).order_by(User.name)).all()
    members = terminal_members(db, t)
    db.commit()
    out = []
    for u in rows:
        if members is not None and u.id not in members:
            continue
        if "time.clock" not in permissions_for(db, u):
            continue
        parts = u.name.split()
        out.append({"id": u.id, "label": parts[0] + (f" {parts[-1][0]}." if len(parts) > 1 else "")})
    return out


class PinIn(BaseModel):
    user_id: int
    pin: str = Field(min_length=4, max_length=6)


def _pin_person(db: Session, t: Terminal, body: PinIn) -> User:
    u = db.get(User, body.user_id)
    members = terminal_members(db, t)
    if not u or u.tenant_id != t.tenant_id or not u.is_active or u.deleted_at or not u.terminal_pin_hash \
            or (members is not None and u.id not in members):
        raise HTTPException(404, "Person nicht gefunden")
    now = utcnow()
    if u.terminal_pin_locked_until and u.terminal_pin_locked_until > now:
        raise HTTPException(429, "Zu viele falsche Versuche – bitte in ein paar Minuten erneut oder mit Band/App stempeln")
    if not verify_password(u.terminal_pin_hash, body.pin):
        u.terminal_pin_fails = (u.terminal_pin_fails or 0) + 1
        if u.terminal_pin_fails >= PIN_MAX_FAILS:
            u.terminal_pin_locked_until, u.terminal_pin_fails = now + PIN_LOCK, 0
        db.commit()
        raise HTTPException(401, "PIN falsch")
    u.terminal_pin_fails = 0
    if "time.clock" not in permissions_for(db, u):
        raise HTTPException(403, f"{u.name} darf nicht stempeln")
    return u


@router.post("/terminal/pin")
def tap_pin(body: PinIn, request: Request, t: Terminal = Depends(current_terminal), db: Session = Depends(get_db)):
    return _do_tap(db, request, t, _pin_person(db, t, body), "PIN")


class OwnPinIn(BaseModel):
    pin: str
    password: str = Field(min_length=1, max_length=200)


@router.put("/auth/terminal-pin")
def set_own_pin(body: OwnPinIn, request: Request, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    if not verify_password(user.password_hash, body.password):
        raise HTTPException(400, "Das Passwort ist falsch")
    user.terminal_pin_hash = hash_password(_check_pin(body.pin))
    user.terminal_pin_fails, user.terminal_pin_locked_until = 0, None
    audit(db, user, "auth.terminal_pin", "eigene PIN gesetzt", request)
    db.commit()
    return {"has_pin": True}


@router.get("/auth/terminal-pin")
def own_pin_status(user: User = Depends(get_current_user)):
    return {"has_pin": bool(user.terminal_pin_hash)}


@router.delete("/auth/terminal-pin")
def delete_own_pin(request: Request, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    user.terminal_pin_hash = None
    audit(db, user, "auth.terminal_pin", "eigene PIN gelöscht", request)
    db.commit()
    return {"has_pin": False}


class AdminPinIn(BaseModel):
    pin: Optional[str] = None     # None = PIN entfernen


@router.put("/users/{user_id}/terminal-pin")
def set_user_pin(user_id: int, body: AdminPinIn, request: Request, user: User = Depends(require("users.manage")),
                 db: Session = Depends(get_db)):
    target = get_visible_user(db, user, user_id)
    target.terminal_pin_hash = hash_password(_check_pin(body.pin)) if body.pin else None
    target.terminal_pin_fails, target.terminal_pin_locked_until = 0, None
    audit(db, user, "user.terminal_pin", f"user={target.id} {'gesetzt' if body.pin else 'entfernt'}", request)
    db.commit()
    return {"has_pin": bool(target.terminal_pin_hash)}


class GoIn(BaseModel):
    uid: Optional[str] = Field(default=None, max_length=80)
    user_id: Optional[int] = None
    pin: Optional[str] = Field(default=None, max_length=6)


@router.post("/terminal/gehen")
def go_home(body: GoIn, request: Request, t: Terminal = Depends(current_terminal), db: Session = Depends(get_db)):
    """Direkt nach „Pause“: stattdessen ausstempeln (Feierabend) – mit Band oder Name + PIN."""
    now = utcnow()
    if body.uid:
        tag, u = _person(db, t, body.uid)
        if not tag.last_used or now - tag.last_used > SWITCH_WINDOW:
            raise HTTPException(409, "Bitte das Band erneut antippen")
    elif body.user_id and body.pin:
        u = _pin_person(db, t, PinIn(user_id=body.user_id, pin=body.pin))
    else:
        raise HTTPException(422, "Band oder PIN fehlt")
    e = _open_entry(db, u)
    if not e or not e.break_start or now - e.break_start > SWITCH_WINDOW:
        raise HTTPException(409, "Feierabend bitte direkt nach dem Antippen wählen – oder in der App ausstempeln")
    e.break_start = None          # die eben gestartete Pause zählt nicht
    e.clock_out = now
    audit(db, u, "time.clock_out", f"entry={e.id} via Terminal „{t.name}“", request)
    db.commit()
    changed(u.tenant_id, "time")
    worked = int((e.clock_out - e.clock_in).total_seconds() // 60) - (e.break_taken_min or 0)
    return {"action": "out", "name": _first(u.name), "message": "Feierabend – bis bald!", "at": to_local(now).strftime("%H:%M"),
            "worked": f"{worked // 60}:{worked % 60:02d} h", "heute": _today(e, now)}
