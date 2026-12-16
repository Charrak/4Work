"""Dienstplan-Werkzeuge: markierte Schichten vervielfältigen (mehrere Wochen, mit Konfliktprüfung)
und Änderungen bei der eingeteilten Person anfragen."""
from datetime import datetime, timedelta, timezone
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field, model_validator
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db import get_db
from ..deps import get_current_user, require
from ..models import LeaveRequest, Shift, ShiftChangeRequest, User
from ..services.audit import audit
from ..services.common import (changed, check_assignable, get_department_or_404, has_overlap,
                               notify_users, permissions_for)
from ..services.firma import ensure_visible, shifts_query, user_scope, visible
from ..services.rules import shift_warnings
from ..utils import UTCDateTime, local_tz, to_local, utcnow

router = APIRouter(prefix="/api/shifts", tags=["planung"])
KIND_DE = {"vacation": "Urlaub", "sick": "krank", "special": "Sonderurlaub", "wish": "Wunschfrei"}


def move_local(v: datetime, days: int) -> datetime:
    """Gleiche Ortszeit n Tage später (auch über die Zeitumstellung)."""
    tz = local_tz()
    return (to_local(v) + timedelta(days=days)).replace(tzinfo=None).replace(tzinfo=tz) \
        .astimezone(timezone.utc).replace(tzinfo=None)


class Item(BaseModel):
    key: str = Field(default="", max_length=60)
    source_id: Optional[int] = None
    department_id: int
    user_id: Optional[int] = None
    start: UTCDateTime
    end: UTCDateTime
    break_minutes: int = Field(default=0, ge=0, le=240)
    note: str = Field(default="", max_length=500)
    claim_requires_approval: bool = True
    ignore_warnings: bool = False

    @model_validator(mode="after")
    def _check(self):
        if self.end <= self.start or (self.end - self.start) > timedelta(hours=24):
            raise ValueError("Schichtzeiten ungültig")
        return self


class CheckIn(BaseModel):
    """Entweder Schichten + Verschiebungen (in Tagen) – oder bereits bearbeitete Einträge erneut prüfen."""
    shift_ids: list[int] = Field(default=[], max_length=300)
    offsets_days: list[int] = Field(default=[], max_length=52)
    keep_people: bool = True
    items: list[Item] = Field(default=[], max_length=1000)


def _leave_on(db: Session, tenant_id: int, uid: int, start: datetime, end: datetime) -> Optional[LeaveRequest]:
    a, b = to_local(start).date(), to_local(end - timedelta(seconds=1)).date()
    return db.scalars(select(LeaveRequest).where(
        LeaveRequest.tenant_id == tenant_id, LeaveRequest.user_id == uid, LeaveRequest.status == "approved",
        LeaveRequest.start_date <= b, LeaveRequest.end_date >= a).limit(1)).first()


def _problems(db: Session, actor: User, it: Item, batch: list[Item], show_notes: bool, names: dict,
              scope=None) -> list[dict]:
    if not it.user_id:
        return []
    out = []
    u = db.get(User, it.user_id)
    if not u or u.tenant_id != actor.tenant_id or not u.is_active or u.deleted_at or not visible(scope, it.user_id):
        return [{"kind": "inaktiv", "text": "Person ist nicht (mehr) aktiv"}]
    lv = _leave_on(db, actor.tenant_id, it.user_id, it.start, it.end)
    if lv:
        out.append({"kind": "urlaub", "text": f"{u.name} hat {KIND_DE.get(lv.kind, 'Abwesenheit')} "
                                               f"({lv.start_date:%d.%m.} – {lv.end_date:%d.%m.%Y})", "leave_id": lv.id})
    if has_overlap(db, actor.tenant_id, it.user_id, it.start, it.end):
        out.append({"kind": "ueberschneidung", "text": "Überschneidet sich mit einer vorhandenen Schicht"})
    elif any(o is not it and o.user_id == it.user_id and o.start < it.end and o.end > it.start for o in batch):
        out.append({"kind": "ueberschneidung", "text": "Überschneidet sich mit einer anderen Kopie in dieser Auswahl"})
    if not out:
        for w in shift_warnings(db, actor.tenant_id, it.user_id, it.start, it.end, None, it.break_minutes, show_notes):
            out.append({"kind": "hinweis", "text": w})
    return out


@router.post("/vervielfaeltigen/pruefen")
def check_copies(body: CheckIn, user: User = Depends(require("shifts.manage")), db: Session = Depends(get_db)):
    items = list(body.items)
    if not items:
        if not body.shift_ids or not body.offsets_days:
            raise HTTPException(422, "Bitte Schichten markieren und ein Ziel wählen")
        if any(d == 0 or abs(d) > 400 for d in body.offsets_days):
            raise HTTPException(422, "Ungültiges Ziel")
        src = db.scalars(shifts_query(select(Shift).where(Shift.tenant_id == user.tenant_id, Shift.deleted_at.is_(None),
                                                          Shift.id.in_(body.shift_ids)),
                                      user_scope(db, user), db, user.tenant_id).order_by(Shift.start)).all()
        if not src:
            raise HTTPException(404, "Keine der markierten Schichten gefunden")
        for d in sorted(set(body.offsets_days)):
            for s in src:
                items.append(Item(key=f"{s.id}+{d}", source_id=s.id, department_id=s.department_id,
                                  user_id=s.user_id if body.keep_people else None,
                                  start=move_local(s.start, d), end=move_local(s.end, d), break_minutes=s.break_minutes,
                                  note=s.note, claim_requires_approval=s.claim_requires_approval))
    if len(items) > 1000:
        raise HTTPException(422, "Zu viele Schichten auf einmal (höchstens 1000)")
    show = "availability.manage" in permissions_for(db, user)
    names = dict(db.execute(select(User.id, User.name).where(User.tenant_id == user.tenant_id)).all())
    scope = user_scope(db, user)
    out = []
    for i, it in enumerate(items):
        if not it.key:
            it.key = f"n{i}"
        pr = _problems(db, user, it, items, show, names, scope)
        out.append({**it.model_dump(mode="json"), "user_name": names.get(it.user_id),
                    "problems": pr, "blocking": any(p["kind"] != "hinweis" for p in pr)})
    return {"items": out, "ok": sum(1 for o in out if not o["problems"]),
            "blocking": sum(1 for o in out if o["blocking"]), "hints": sum(1 for o in out if o["problems"] and not o["blocking"])}


class CreateIn(BaseModel):
    items: list[Item] = Field(min_length=1, max_length=1000)


@router.post("/vervielfaeltigen", status_code=201)
def create_copies(body: CreateIn, request: Request, user: User = Depends(require("shifts.manage")),
                  db: Session = Depends(get_db)):
    """Legt alle Einträge als Entwurf an – oder gar keinen, wenn noch ein Konflikt offen ist."""
    show = "availability.manage" in permissions_for(db, user)
    errors = []
    scope = user_scope(db, user)
    for i, it in enumerate(body.items):
        get_department_or_404(db, user.tenant_id, it.department_id)
        if it.user_id:
            u = db.get(User, it.user_id)
            if not u or u.tenant_id != user.tenant_id or not u.is_active or u.deleted_at or not visible(scope, it.user_id):
                errors.append({"key": it.key, "text": "Person ist nicht aktiv"})
                continue
            try:
                check_assignable(db, user.tenant_id, it.user_id, it.start, it.end)
            except HTTPException as e:
                errors.append({"key": it.key, "text": str(e.detail)})
                continue
            if _leave_on(db, user.tenant_id, it.user_id, it.start, it.end):
                errors.append({"key": it.key, "text": f"{u.name} hat an diesem Tag Urlaub/Abwesenheit"})
                continue
            w = shift_warnings(db, user.tenant_id, it.user_id, it.start, it.end, None, it.break_minutes, show)
            if w and not it.ignore_warnings:
                errors.append({"key": it.key, "text": "Planungshinweis nicht bestätigt: " + " ".join(w)})
                continue
            if w:
                audit(db, user, "shift.warning_ignored", f"user={it.user_id} {'; '.join(w)}"[:400])
        db.add(Shift(tenant_id=user.tenant_id, department_id=it.department_id, user_id=it.user_id, start=it.start,
                     end=it.end, note=it.note, claim_requires_approval=it.claim_requires_approval,
                     break_minutes=it.break_minutes))
        db.flush()   # spätere Einträge sehen die neuen Schichten (Überschneidung, Ruhezeit)
    if errors:
        db.rollback()
        raise HTTPException(409, detail={"message": f"{len(errors)} Einträge haben noch Konflikte – nichts wurde angelegt.",
                                         "errors": errors})
    n = len(body.items)
    audit(db, user, "shift.copy_many", f"neu={n} offen={sum(1 for i in body.items if not i.user_id)}", request)
    db.commit()
    changed(user.tenant_id)
    return {"created": n}


# ---------- Änderung bei der Person anfragen ----------
class ChangeIn(BaseModel):
    start: UTCDateTime
    end: UTCDateTime
    break_minutes: int = Field(default=0, ge=0, le=240)
    message: str = Field(default="", max_length=500)

    @model_validator(mode="after")
    def _check(self):
        if self.end <= self.start or (self.end - self.start) > timedelta(hours=24):
            raise ValueError("Schichtzeiten ungültig")
        return self


def _shift(db: Session, tenant_id: int, sid: int) -> Shift:
    s = db.get(Shift, sid)
    if not s or s.tenant_id != tenant_id or s.deleted_at:
        raise HTTPException(404, "Schicht nicht gefunden")
    return s


def _span(a: datetime, b: datetime) -> str:
    la, lb = to_local(a), to_local(b)
    return f"{la:%d.%m.%Y} {la:%H:%M}–{lb:%H:%M}"


def _cr_out(db: Session, c: ShiftChangeRequest, s: Shift, names: dict) -> dict:
    return {"id": c.id, "shift_id": c.shift_id, "user_id": c.user_id, "user_name": names.get(c.user_id),
            "old_start": s.start.isoformat() + "Z", "old_end": s.end.isoformat() + "Z", "old_break": s.break_minutes,
            "new_start": c.new_start.isoformat() + "Z", "new_end": c.new_end.isoformat() + "Z", "new_break": c.new_break,
            "message": c.message, "status": c.status, "kind": c.kind or "aenderung", "answer": c.answer, "by": names.get(c.created_by),
            "created_at": c.created_at.isoformat() + "Z"}


@router.post("/{shift_id}/aenderung", status_code=201)
def request_change(shift_id: int, body: ChangeIn, request: Request, user: User = Depends(require("shifts.manage")),
                   db: Session = Depends(get_db)):
    s = _shift(db, user.tenant_id, shift_id)
    ensure_visible(user_scope(db, user), s.user_id)
    if not s.user_id:
        raise HTTPException(422, "Die Schicht ist niemandem zugeteilt – Änderungen bitte direkt eintragen")
    if body.start == s.start and body.end == s.end and body.break_minutes == s.break_minutes:
        raise HTTPException(422, "Bitte neue Zeiten angeben")
    if _leave_on(db, user.tenant_id, s.user_id, body.start, body.end):
        raise HTTPException(409, "Die Person hat zu der neuen Zeit Urlaub/Abwesenheit")
    if has_overlap(db, user.tenant_id, s.user_id, body.start, body.end, s.id):
        raise HTTPException(409, "Die neuen Zeiten überschneiden sich mit einer anderen Schicht der Person")
    for old in db.scalars(select(ShiftChangeRequest).where(ShiftChangeRequest.shift_id == s.id,
                                                            ShiftChangeRequest.status == "pending", ShiftChangeRequest.kind != "abruf")).all():
        old.status = "cancelled"
    c = ShiftChangeRequest(tenant_id=user.tenant_id, shift_id=s.id, user_id=s.user_id, new_start=body.start,
                           new_end=body.end, new_break=body.break_minutes, message=body.message.strip(), created_by=user.id)
    db.add(c)
    db.flush()
    audit(db, user, "shift.change_request", f"shift={s.id} an={s.user_id}", request)
    db.commit()
    changed(user.tenant_id)
    notify_users(db, user.tenant_id, [s.user_id], "Änderung deiner Schicht angefragt",
                 f"{user.name} fragt: Schicht {_span(s.start, s.end)} → neu {_span(c.new_start, c.new_end)}. "
                 "Bitte im Dienstplan bestätigen oder ablehnen." + (f" Nachricht: {c.message}" if c.message else ""))
    names = {user.id: user.name, s.user_id: db.get(User, s.user_id).name}
    return _cr_out(db, c, s, names)


@router.get("/aenderungen")
def list_changes(alle: bool = False, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Offene Änderungsanfragen: eigene – oder mit Planungsrecht alle (auch kürzlich beantwortete)."""
    q = select(ShiftChangeRequest, Shift).join(Shift, Shift.id == ShiftChangeRequest.shift_id).where(
        ShiftChangeRequest.tenant_id == user.tenant_id, Shift.deleted_at.is_(None))
    if alle and "shifts.manage" in permissions_for(db, user):
        q = q.where((ShiftChangeRequest.status == "pending") | (ShiftChangeRequest.answered_at > utcnow() - timedelta(days=14)))
    else:
        q = q.where(ShiftChangeRequest.user_id == user.id, ShiftChangeRequest.status == "pending")
    rows = db.execute(q.order_by(ShiftChangeRequest.created_at.desc()).limit(200)).all()
    scope = user_scope(db, user)
    rows = [(c, s) for c, s in rows if visible(scope, c.user_id)]
    names = dict(db.execute(select(User.id, User.name).where(User.tenant_id == user.tenant_id)).all())
    return [_cr_out(db, c, s, names) for c, s in rows]


class AnswerIn(BaseModel):
    accept: bool
    comment: str = Field(default="", max_length=500)


@router.post("/aenderungen/{cr_id}/antwort")
def answer_change(cr_id: int, body: AnswerIn, request: Request, user: User = Depends(get_current_user),
                  db: Session = Depends(get_db)):
    c = db.get(ShiftChangeRequest, cr_id)
    if not c or c.tenant_id != user.tenant_id or c.user_id != user.id:
        raise HTTPException(404, "Anfrage nicht gefunden")
    if c.status != "pending":
        raise HTTPException(409, "Diese Anfrage ist nicht mehr offen")
    s = _shift(db, user.tenant_id, c.shift_id)
    if s.user_id != user.id:
        c.status = "cancelled"
        db.commit()
        raise HTTPException(409, "Die Schicht ist Ihnen nicht mehr zugeteilt")
    old = _span(s.start, s.end)
    if c.kind == "abruf":
        # Kurzfristiger Abruf einer Aushilfe: Zusage macht den Einsatz verbindlich, Absage gibt die Schicht frei
        c.status = "accepted" if body.accept else "declined"
        c.answer = body.comment.strip()
        c.answered_at = utcnow()
        if not body.accept:
            s.user_id = None
        audit(db, user, "shift.abruf_answer", f"shift={s.id} {'zugesagt' if body.accept else 'abgesagt – Schicht offen'}", request)
        db.commit()
        changed(user.tenant_id)
        notify_users(db, user.tenant_id, [c.created_by] if c.created_by else [],
                     "Kurzfristiger Einsatz " + ("zugesagt" if body.accept else "abgesagt"),
                     f"{user.name} hat für {old} " + ("zugesagt." if body.accept else "abgesagt – die Schicht ist jetzt offen.")
                     + (f" Kommentar: {c.answer}" if c.answer else ""))
        return {"status": c.status}
    if body.accept:
        check_assignable(db, user.tenant_id, user.id, c.new_start, c.new_end, exclude_id=s.id)
        s.start, s.end, s.break_minutes = c.new_start, c.new_end, c.new_break
    c.status = "accepted" if body.accept else "declined"
    c.answer = body.comment.strip()
    c.answered_at = utcnow()
    audit(db, user, "shift.change_answer", f"shift={s.id} {'angenommen' if body.accept else 'abgelehnt'}", request)
    db.commit()
    changed(user.tenant_id)
    notify_users(db, user.tenant_id, [c.created_by], "Schichtänderung " + ("bestätigt" if body.accept else "abgelehnt"),
                 f"{user.name} hat die Änderung ({old} → {_span(c.new_start, c.new_end)}) "
                 + ("bestätigt." if body.accept else "abgelehnt.") + (f" Kommentar: {c.answer}" if c.answer else ""))
    return {"status": c.status}


@router.post("/aenderungen/{cr_id}/zurueckziehen")
def cancel_change(cr_id: int, request: Request, user: User = Depends(require("shifts.manage")), db: Session = Depends(get_db)):
    c = db.get(ShiftChangeRequest, cr_id)
    if not c or c.tenant_id != user.tenant_id:
        raise HTTPException(404, "Anfrage nicht gefunden")
    if c.status != "pending":
        raise HTTPException(409, "Diese Anfrage ist nicht mehr offen")
    c.status = "cancelled"
    audit(db, user, "shift.change_cancel", f"anfrage={c.id}", request)
    db.commit()
    changed(user.tenant_id)
    notify_users(db, user.tenant_id, [c.user_id], "Änderungsanfrage zurückgezogen",
                 "Eine Anfrage zur Änderung deiner Schicht wurde zurückgezogen.")
    return {"status": "cancelled"}
