"""Hanti, der Hilfe-Begleiter: kurzer persönlicher Überblick und neue Aufgaben, über die er informieren soll."""
from datetime import timedelta

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from ..db import get_db
from ..deps import get_current_user
from ..models import Department, LeaveRequest, Shift, SwapRequest, Task, TimeEntry, User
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
    }
    if "leave.approve" in perms:
        out["leave_to_decide"] = db.scalar(select(func.count(LeaveRequest.id)).where(
            LeaveRequest.tenant_id == user.tenant_id, LeaveRequest.status == "pending",
            or_(LeaveRequest.approver_id == user.id, LeaveRequest.approver_id.is_(None)))) or 0
    if "shifts.manage" in perms:
        out["swaps_to_decide"] = db.scalar(select(func.count(SwapRequest.id)).where(
            SwapRequest.tenant_id == user.tenant_id, SwapRequest.status == "accepted")) or 0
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
