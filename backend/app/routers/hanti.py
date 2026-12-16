"""Hanti, der Hilfe-Begleiter: kurzer persönlicher Überblick und neue Aufgaben, über die er informieren soll."""
from datetime import timedelta

from typing import Optional

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from ..db import get_db
from ..deps import get_current_user
from ..services.firma import user_scope
from ..models import Department, LeaveRequest, Reminder, Shift, SwapRequest, Task, TimeEntry, User
from ..services.common import permissions_for
from ..utils import utcnow

router = APIRouter(prefix="/api/hanti", tags=["hanti"])


def _mine(user: User):
    """Aufgaben, die direkt mir oder einer meiner Abteilungen (ohne feste Person) gehören."""
    conds = [Task.assignee_id == user.id]
    if user.department_ids:
        conds.append((Task.assignee_id.is_(None)) & (Task.department_id.in_(user.department_ids)))
    return or_(*conds)


@router.get("/lage")
def lage(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    now = utcnow()
    perms = permissions_for(db, user)
    base = select(Task).where(Task.tenant_id == user.tenant_id, Task.deleted_at.is_(None), Task.status == "open", _mine(user))
    open_tasks = db.scalars(base).all()
    # Neue Aufgaben, bei denen die Leitung „Hanti informiert und motiviert“ gewählt hat
    new = [t for t in open_tasks if t.hanti and t.assignee_id == user.id and t.hanti_seen_at is None]
    names = {}
    ids = {t.created_by for t in new if t.created_by}
    if ids:
        names = dict(db.execute(select(User.id, User.name).where(User.id.in_(ids))).all())
    shift = db.scalars(select(Shift).where(
        Shift.tenant_id == user.tenant_id, Shift.user_id == user.id, Shift.deleted_at.is_(None),
        Shift.published.is_(True), Shift.end > now).order_by(Shift.start).limit(1)).first()
    dept = db.get(Department, shift.department_id) if shift else None
    clocked = db.scalar(select(func.count(TimeEntry.id)).where(
        TimeEntry.user_id == user.id, TimeEntry.clock_out.is_(None), TimeEntry.deleted_at.is_(None))) or 0
    done_today = db.scalar(select(func.count(Task.id)).where(
        Task.tenant_id == user.tenant_id, Task.completed_by == user.id,
        Task.completed_at >= now - timedelta(hours=16))) or 0
    out = {
        "new_tasks": [{"id": t.id, "title": t.title, "due_at": t.due_at.isoformat() + "Z" if t.due_at else None,
                       "priority": t.priority, "from": (names.get(t.created_by) or "").split(" ")[0],
                       "note": t.hanti_note or "", "items": len(t.items or "[]") > 2} for t in new],
        "open_tasks": len(open_tasks),
        "overdue_tasks": sum(1 for t in open_tasks if t.due_at and t.due_at < now),
        "due_today": sum(1 for t in open_tasks if t.due_at and now <= t.due_at < now + timedelta(hours=14)),
        "done_today": done_today,
        "next_shift": {"start": shift.start.isoformat() + "Z", "end": shift.end.isoformat() + "Z",
                       "department": dept.name if dept else ""} if shift else None,
        "clocked_in": bool(clocked),
        "leave_to_decide": 0, "swaps_to_decide": 0,
        "reminders_due": [_rem_out(r) for r in db.scalars(select(Reminder).where(
            Reminder.user_id == user.id, Reminder.done_at.is_(None), Reminder.due_at <= now)
            .order_by(Reminder.due_at).limit(5)).all()],
    }
    scope = user_scope(db, user)   # Zählungen nur für den Sichtbereich (Firma)
    if "leave.approve" in perms:
        lq = select(func.count(LeaveRequest.id)).where(
            LeaveRequest.tenant_id == user.tenant_id, LeaveRequest.status == "pending",
            or_(LeaveRequest.approver_id == user.id, LeaveRequest.approver_id.is_(None)))
        if scope is not None:
            lq = lq.where(LeaveRequest.user_id.in_(list(scope)))
        out["leave_to_decide"] = db.scalar(lq) or 0
    if "shifts.manage" in perms:
        sq = select(func.count(SwapRequest.id)).where(
            SwapRequest.tenant_id == user.tenant_id, SwapRequest.status == "accepted")
        if scope is not None:
            sq = sq.where(SwapRequest.from_user_id.in_(list(scope)))
        out["swaps_to_decide"] = db.scalar(sq) or 0
    return out


class SeenIn(BaseModel):
    ids: list[int] = Field(default_factory=list, max_length=50)


@router.post("/gesehen")
def gesehen(body: SeenIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Hanti hat die Aufgabe gezeigt → nicht noch einmal melden (nur eigene Aufgaben)."""
    if body.ids:
        for t in db.scalars(select(Task).where(Task.id.in_(body.ids), Task.tenant_id == user.tenant_id,
                                               Task.assignee_id == user.id)).all():
            t.hanti_seen_at = t.hanti_seen_at or utcnow()
        db.commit()
    return {"ok": True}


# ---------- Einstellungen (Verwaltung → Hanti) ----------
import json as _json

from fastapi import HTTPException, Request

from ..models import Setting
from ..services.audit import audit

CONFIG_KEY = "hanti_config"
TEXT_LISTS = ("begruessung", "motivation", "jubel", "zwischendurch", "studio", "kommen", "pause", "gehen", "nachrichten")
FREQ = ("aus", "selten", "normal", "oft")


def load_config(db: Session, tenant_id: int) -> dict:
    row = db.get(Setting, (tenant_id, CONFIG_KEY))
    try:
        cfg = _json.loads(row.value) if row and row.value else {}
    except ValueError:
        cfg = {}
    out = {k: [str(x) for x in cfg.get(k, []) if str(x).strip()] for k in TEXT_LISTS}
    out["aufgaben"] = [a for a in cfg.get("aufgaben", []) if isinstance(a, dict) and a.get("titel")]
    out["haeufigkeit"] = cfg.get("haeufigkeit") if cfg.get("haeufigkeit") in FREQ else "normal"
    out["nur_eigene"] = bool(cfg.get("nur_eigene", False))
    out["rundgang_auto"] = bool(cfg.get("rundgang_auto", True))
    return out


class AufgabeVorschlag(BaseModel):
    titel: str = Field(min_length=1, max_length=200)
    checkliste: list[str] = Field(default_factory=list, max_length=30)
    prioritaet: int = Field(default=1, ge=0, le=2)


class ConfigIn(BaseModel):
    begruessung: list[str] = Field(default_factory=list, max_length=60)
    motivation: list[str] = Field(default_factory=list, max_length=60)
    jubel: list[str] = Field(default_factory=list, max_length=60)
    zwischendurch: list[str] = Field(default_factory=list, max_length=60)
    studio: list[str] = Field(default_factory=list, max_length=60)
    kommen: list[str] = Field(default_factory=list, max_length=60)
    pause: list[str] = Field(default_factory=list, max_length=60)
    gehen: list[str] = Field(default_factory=list, max_length=60)
    nachrichten: list[str] = Field(default_factory=list, max_length=60)
    aufgaben: list[AufgabeVorschlag] = Field(default_factory=list, max_length=80)
    haeufigkeit: str = "normal"
    nur_eigene: bool = False
    rundgang_auto: bool = True     # Rundgang bei der ersten Anmeldung automatisch zeigen


@router.get("/einstellungen")
def get_config(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return load_config(db, user.tenant_id)


@router.put("/einstellungen")
def put_config(body: ConfigIn, request: Request, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    if "settings.manage" not in permissions_for(db, user):
        raise HTTPException(403, "Keine Berechtigung")
    if body.haeufigkeit not in FREQ:
        raise HTTPException(422, "Häufigkeit: aus, selten, normal oder oft")
    data = body.model_dump()
    for k in TEXT_LISTS:
        data[k] = [t.strip()[:200] for t in data[k] if t.strip()]
    for a in data["aufgaben"]:
        a["titel"] = a["titel"].strip()
        a["checkliste"] = [x.strip()[:200] for x in a["checkliste"] if x.strip()]
    row = db.get(Setting, (user.tenant_id, CONFIG_KEY))
    value = _json.dumps(data, ensure_ascii=False)
    if row:
        row.value = value
    else:
        db.add(Setting(tenant_id=user.tenant_id, key=CONFIG_KEY, value=value))
    audit(db, user, "hanti.einstellungen", f"aufgaben={len(data['aufgaben'])} haeufigkeit={data['haeufigkeit']}", request)
    db.commit()
    return load_config(db, user.tenant_id)


# ---------- Rundgang: pro Person merken, ob er schon gezeigt wurde ----------
def _tour_key(user: User) -> str:
    return f"rundgang_fertig_{user.id}"


@router.get("/rundgang")
def rundgang_status(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    done = db.get(Setting, (user.tenant_id, _tour_key(user))) is not None
    return {"fertig": done, "automatisch": load_config(db, user.tenant_id)["rundgang_auto"]}


class TourIn(BaseModel):
    fertig: bool = True


@router.post("/rundgang")
def rundgang_setzen(body: TourIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    row = db.get(Setting, (user.tenant_id, _tour_key(user)))
    if body.fertig and not row:
        db.add(Setting(tenant_id=user.tenant_id, key=_tour_key(user), value=utcnow().isoformat()))
    elif not body.fertig and row:
        db.delete(row)
    db.commit()
    return {"fertig": body.fertig}


# ---------- Erinnerungen / Wiedervorlage ----------
from ..utils import UTCDateTime  # noqa: E402


def _rem_out(r: Reminder) -> dict:
    return {"id": r.id, "text": r.text, "due_at": r.due_at.isoformat() + "Z", "task_id": r.task_id,
            "done": r.done_at is not None}


def _rem(db: Session, user: User, rid: int) -> Reminder:
    r = db.get(Reminder, rid)
    if not r or r.user_id != user.id:
        raise HTTPException(404, "Erinnerung nicht gefunden")
    return r


class ReminderIn(BaseModel):
    text: str = Field(default="", max_length=300)
    due_at: UTCDateTime
    task_id: Optional[int] = None


class SnoozeIn(BaseModel):
    due_at: UTCDateTime


@router.get("/erinnerungen")
def list_reminders(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    rows = db.scalars(select(Reminder).where(Reminder.user_id == user.id, Reminder.done_at.is_(None))
                      .order_by(Reminder.due_at).limit(100)).all()
    return [_rem_out(r) for r in rows]


@router.post("/erinnerungen", status_code=201)
def create_reminder(body: ReminderIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    text = body.text.strip()
    if body.task_id:
        t = db.get(Task, body.task_id)
        if not t or t.tenant_id != user.tenant_id:
            raise HTTPException(404, "Aufgabe nicht gefunden")
        text = text or t.title
        if t.assignee_id == user.id and t.hanti_seen_at is None:
            t.hanti_seen_at = utcnow()      # Meldung ist erledigt – es kommt die Wiedervorlage
    if not text:
        raise HTTPException(422, "Bitte einen Text für die Erinnerung eingeben")
    if body.due_at < utcnow() - timedelta(minutes=1):
        raise HTTPException(422, "Der Zeitpunkt liegt in der Vergangenheit")
    r = Reminder(tenant_id=user.tenant_id, user_id=user.id, text=text, due_at=body.due_at, task_id=body.task_id)
    db.add(r)
    db.commit()
    return _rem_out(r)


@router.post("/erinnerungen/{rid}/verschieben")
def snooze_reminder(rid: int, body: SnoozeIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    r = _rem(db, user, rid)
    r.due_at, r.pushed_at, r.done_at = body.due_at, None, None
    db.commit()
    return _rem_out(r)


@router.post("/erinnerungen/{rid}/erledigt")
def done_reminder(rid: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    r = _rem(db, user, rid)
    r.done_at = r.done_at or utcnow()
    db.commit()
    return _rem_out(r)


@router.delete("/erinnerungen/{rid}", status_code=204)
def delete_reminder(rid: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    db.delete(_rem(db, user, rid))
    db.commit()


def push_due_reminders(db: Session) -> int:
    """Fällige Erinnerungen einmal als Benachrichtigung (App + Handy) schicken."""
    from ..services.common import notify_users
    rows = db.scalars(select(Reminder).where(Reminder.done_at.is_(None), Reminder.pushed_at.is_(None),
                                             Reminder.due_at <= utcnow()).limit(200)).all()
    for r in rows:
        notify_users(db, r.tenant_id, [r.user_id], "⏰ Erinnerung", r.text)
        r.pushed_at = utcnow()
    db.commit()
    return len(rows)
