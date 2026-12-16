from datetime import date, datetime, timedelta
from typing import Optional

import csv
import io

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import Response
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..db import get_db
from ..deps import get_current_user, require
from ..models import LeaveAdjustment, LeaveEvent, LeaveRequest, Shift, SwapRequest, User
from ..schemas import AbsenceOut, LeaveBalance, LeaveCreate, LeaveDecision, LeaveOut
from ..services.audit import audit
from ..services.common import changed, notify_users, permissions_for
from ..services.firma import ensure_visible, get_visible_user, user_scope, visible
from ..utils import local_tz, parse_work_days, to_local, workdays

router = APIRouter(prefix="/api/leave", tags=["leave"])


def shift_days(db: Session, user_id: int, a: date, b: date) -> set[date]:
    """Tage mit eingeplanter Schicht (deutsche Zeit) im Zeitraum."""
    rows = db.scalars(select(Shift.start).where(
        Shift.user_id == user_id, Shift.start >= datetime.combine(a, datetime.min.time()) - timedelta(days=1),
        Shift.start < datetime.combine(b, datetime.min.time()) + timedelta(days=2))).all()
    return {d for d in (to_local(s).date() for s in rows) if a <= d <= b}


def leave_days(db: Session, user_id: int, work_days: str, a: date, b: date) -> int:
    """Urlaubstage: vertragliche Arbeitstage (ohne Feiertage) plus Tage, an denen eine Schicht geplant ist
    (z. B. Samstagsdienst im Studio bei einer Mo–Fr-Woche)."""
    base = workdays(a, b, work_days)
    wd = parse_work_days(work_days)
    from ..holidays import is_holiday
    extra = sum(1 for d in shift_days(db, user_id, a, b) if d.weekday() not in wd or is_holiday(d))
    return base + extra


def _used(db: Session, user: User, year: int, statuses: tuple) -> int:
    rows = db.scalars(select(LeaveRequest).where(
        LeaveRequest.user_id == user.id, LeaveRequest.kind == "vacation",
        LeaveRequest.status.in_(statuses))).all()
    return sum(leave_days(db, user.id, user.work_days, r.start_date, r.end_date) for r in rows if r.start_date.year == year)


def _adjusted(db: Session, user_id: int, year: int) -> int:
    return db.scalar(select(func.coalesce(func.sum(LeaveAdjustment.days), 0)).where(
        LeaveAdjustment.user_id == user_id, LeaveAdjustment.year == year)) or 0


def _balance(db: Session, user: User, year: int) -> LeaveBalance:
    used = _used(db, user, year, ("approved",))
    pending = _used(db, user, year, ("pending",))
    ent = user.vacation_days + _adjusted(db, user.id, year)
    return LeaveBalance(user_id=user.id, year=year, entitlement=ent, used=used,
                        pending=pending, remaining=ent - used - pending)


def min_entitlement(user: User) -> int:
    """Gesetzlicher Mindesturlaub (§ 3 BUrlG): 4 Wochen, umgerechnet auf die vertraglichen Arbeitstage pro Woche."""
    return 4 * len(parse_work_days(user.work_days))


HIDDEN = "🔒 vertraulich (Gesundheitsdaten)"


def note_for(db: Session, viewer: Optional[User], r: LeaveRequest, text: str) -> str:
    """Notizen zu Krankmeldungen sind Gesundheitsdaten: sichtbar nur für die Person selbst und mit Recht „health.view“."""
    if r.kind != "sick" or not text or viewer is None or viewer.id == r.user_id:
        return text
    return text if "health.view" in permissions_for(db, viewer) else HIDDEN


def _out(db: Session, r: LeaveRequest, name: str, wd: str = "12345", viewer: Optional[User] = None) -> LeaveOut:
    appr = db.get(User, r.approver_id) if r.approver_id else None
    return LeaveOut(id=r.id, user_id=r.user_id, user_name=name, start_date=r.start_date,
                    end_date=r.end_date, days=leave_days(db, r.user_id, wd, r.start_date, r.end_date), kind=r.kind,
                    note=note_for(db, viewer, r, r.note),
                    status=r.status, decision_comment=note_for(db, viewer, r, r.decision_comment),
                    approver_id=r.approver_id, approver_name=appr.name if appr else None)


def approvers(db: Session, tenant_id: int) -> list[User]:
    """Aktive Personen mit dem Recht „Urlaub genehmigen“."""
    rows = db.scalars(select(User).where(User.tenant_id == tenant_id, User.is_active.is_(True),
                                         User.deleted_at.is_(None)).order_by(User.name)).all()
    return [u for u in rows if "leave.approve" in permissions_for(db, u)]


def _event(db: Session, r: LeaveRequest, action: str, actor: Optional[User], to: Optional[int] = None, comment: str = "") -> None:
    db.add(LeaveEvent(tenant_id=r.tenant_id, leave_id=r.id, action=action, actor_id=actor.id if actor else None,
                      to_user_id=to, comment=comment or ""))


@router.post("", response_model=LeaveOut, status_code=201)
def create_leave(body: LeaveCreate, request: Request, user: User = Depends(require("leave.request")),
                 db: Session = Depends(get_db)):
    if body.kind != "sick" and body.start_date < date.today():
        raise HTTPException(422, "Rückwirkend kann nur eine Krankmeldung erfasst werden")
    clash = db.scalar(select(LeaveRequest.id).where(
        LeaveRequest.user_id == user.id, LeaveRequest.status.in_(("pending", "approved")),
        LeaveRequest.start_date <= body.end_date, LeaveRequest.end_date >= body.start_date))
    if clash:
        raise HTTPException(409, "Für diesen Zeitraum existiert bereits ein Antrag")
    days = leave_days(db, user.id, user.work_days, body.start_date, body.end_date)
    if days == 0:
        raise HTTPException(422, _no_workday_msg(user.work_days, body.start_date, body.end_date))
    if body.kind == "vacation":
        bal = _balance(db, user, body.start_date.year)
        if days > bal.remaining:
            raise HTTPException(409, f"Das Urlaubskonto reicht nicht aus (verbleibend: {bal.remaining} Tage)")
    sup = db.get(User, user.supervisor_id) if user.supervisor_id else None
    if sup and (not sup.is_active or sup.deleted_at or sup.id == user.id or "leave.approve" not in permissions_for(db, sup)):
        sup = None
    r = LeaveRequest(tenant_id=user.tenant_id, user_id=user.id, start_date=body.start_date,
                     end_date=body.end_date, kind=body.kind, note=body.note, approver_id=sup.id if sup else None)
    db.add(r)
    db.flush()
    _event(db, r, "created", user, r.approver_id)
    audit(db, user, "leave.create", f"leave={r.id} art={r.kind}" + (f" bei={sup.id}" if sup else ""), request)
    db.commit()
    changed(user.tenant_id, "leave")
    if sup:
        notify_users(db, user.tenant_id, [sup.id], "Neuer Urlaubsantrag",
                     f"{user.name}: {KIND_DE.get(r.kind, r.kind)} {r.start_date:%d.%m.%Y} bis {r.end_date:%d.%m.%Y} wartet auf deine Entscheidung.")
    return _out(db, r, user.name, user.work_days, viewer=user)


@router.get("", response_model=list[LeaveOut])
def list_leave(all: bool = False, status: Optional[str] = None, start: Optional[date] = None,
               end: Optional[date] = None, user_id: Optional[int] = None,
               user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    can_all = "leave.approve" in permissions_for(db, user)
    q = select(LeaveRequest, User.name, User.work_days).join(User, User.id == LeaveRequest.user_id).where(
        LeaveRequest.tenant_id == user.tenant_id)
    if not (all and can_all):
        q = q.where(LeaveRequest.user_id == user.id)
    if status:
        q = q.where(LeaveRequest.status == status)
    if start:
        q = q.where(LeaveRequest.end_date >= start)
    if end:
        q = q.where(LeaveRequest.start_date <= end)
    if user_id and all and can_all:
        q = q.where(LeaveRequest.user_id == user_id)
    scope = user_scope(db, user)
    if scope is not None:
        q = q.where(LeaveRequest.user_id.in_(list(scope)))
    return [_out(db, r, n, w, viewer=user) for r, n, w in db.execute(q.order_by(LeaveRequest.start_date.desc()).limit(500)).all()]


WD = ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"]


def _utc_midnight(d: date) -> datetime:
    """Mitternacht (deutsche Zeit) als naive UTC-Zeit."""
    from datetime import timezone
    return datetime.combine(d, datetime.min.time(), tzinfo=local_tz()).astimezone(timezone.utc).replace(tzinfo=None)


def release_shifts(db: Session, r: LeaveRequest) -> list[Shift]:
    """Genehmigte Abwesenheit in den Dienstplan übertragen: Schichten der Person im Zeitraum werden
    zu offenen Schichten (Ersatz kann sich melden), offene Tauschanfragen dazu werden zurückgezogen."""
    a, b = _utc_midnight(r.start_date), _utc_midnight(r.end_date + timedelta(days=1))
    rows = list(db.scalars(select(Shift).where(Shift.tenant_id == r.tenant_id, Shift.user_id == r.user_id,
                                               Shift.start < b, Shift.end > a)).all())
    label = KIND_DE.get(r.kind, "Abwesenheit")
    for s in rows:
        s.user_id = None
        hint = f"frei durch {label}"
        s.note = (f"{s.note} · {hint}" if s.note and hint not in s.note else (s.note or hint))[:500]
    if rows:
        for sw in db.scalars(select(SwapRequest).where(SwapRequest.shift_id.in_([s.id for s in rows]),
                                                        SwapRequest.status.in_(("open", "accepted")))).all():
            sw.status = "cancelled"
    return rows


def _no_workday_msg(work_days: str, a: date, b: date) -> str:
    wd = sorted(parse_work_days(work_days))
    plan = ", ".join(WD[i] for i in wd)
    when = f"{WD[a.weekday()]}, {a:%d.%m.%Y}" if a == b else f"{a:%d.%m.} bis {b:%d.%m.%Y}"
    return (f"{when} ist für Sie kein Arbeitstag (Ihre Arbeitstage: {plan}; Feiertage zählen nicht) und es ist keine Schicht geplant – "
            "dafür braucht es keinen Urlaub. Arbeiten Sie an dem Tag doch, bitte die Schicht im Dienstplan eintragen lassen.")


@router.get("/vorschau")
def preview(start: date, end: date, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Wie viele Urlaubstage kostet der Zeitraum? Für die Anzeige im Antragsformular."""
    if end < start or (end - start).days > 120:
        return {"days": 0, "message": "Bitte einen gültigen Zeitraum wählen"}
    days = leave_days(db, user.id, user.work_days, start, end)
    return {"days": days, "message": "" if days else _no_workday_msg(user.work_days, start, end)}


@router.get("/balance", response_model=LeaveBalance)
def balance(user_id: Optional[int] = None, year: Optional[int] = None,
            user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    target = user
    if user_id and user_id != user.id:
        if "leave.approve" not in permissions_for(db, user):
            raise HTTPException(403, "Keine Berechtigung")
        target = get_visible_user(db, user, user_id)
    return _balance(db, target, year or date.today().year)


@router.get("/absences", response_model=list[AbsenceOut])
def absences(start: date, end: date, user: User = Depends(require("shifts.view")),
             db: Session = Depends(get_db)):
    """Wer ist abwesend? Kollegen sehen nur "abwesend" (ohne Grund), Genehmiger sehen die Art."""
    if end < start or (end - start).days > 93:
        raise HTTPException(422, "Zeitraum ungültig (maximal 93 Tage)")
    manage = "leave.approve" in permissions_for(db, user)
    rows = db.execute(select(LeaveRequest, User).join(User, User.id == LeaveRequest.user_id).where(
        LeaveRequest.tenant_id == user.tenant_id, LeaveRequest.status == "approved",
        LeaveRequest.start_date <= end, LeaveRequest.end_date >= start,
        User.deleted_at.is_(None)).order_by(LeaveRequest.start_date)).all()
    mine = set(user.department_ids)
    out = []
    scope = user_scope(db, user)
    for r, u in rows:
        if not visible(scope, u.id):
            continue
        if not manage and u.id != user.id and not (mine & set(u.department_ids)):
            continue
        shown = r.kind if (manage or u.id == user.id) else "absent"
        out.append(AbsenceOut(user_id=u.id, user_name=u.name, start_date=r.start_date,
                              end_date=r.end_date, kind=shown, leave_id=r.id if (manage or u.id == user.id) else None))
    return out


@router.post("/{leave_id}/decide", response_model=LeaveOut)
def decide(leave_id: int, body: LeaveDecision, request: Request,
           user: User = Depends(require("leave.approve")), db: Session = Depends(get_db)):
    r = db.get(LeaveRequest, leave_id)
    if not r or r.tenant_id != user.tenant_id:
        raise HTTPException(404, "Antrag nicht gefunden")
    ensure_visible(user_scope(db, user), r.user_id)
    if r.user_id == user.id:
        raise HTTPException(403, "Eigene Anträge können nicht selbst entschieden werden")
    if r.status != "pending":
        raise HTTPException(409, "Der Antrag wurde bereits entschieden")
    r.status = "approved" if body.approve else "rejected"
    r.decided_by = user.id
    r.decision_comment = body.comment
    released = release_shifts(db, r) if body.approve else []
    _event(db, r, "approved" if body.approve else "rejected", user, None, body.comment)
    audit(db, user, "leave.decide", f"leave={r.id} approve={body.approve}"
          + (f" schichten_frei={','.join(str(s.id) for s in released)}" if released else ""), request)
    db.commit()
    changed(user.tenant_id, "leave")
    if released:
        changed(user.tenant_id, "shifts")
    notify_users(db, user.tenant_id, [r.user_id],
                 "Urlaub genehmigt" if body.approve else "Urlaub abgelehnt",
                 f"Dein Urlaub {r.start_date:%d.%m.%Y} bis {r.end_date:%d.%m.%Y} wurde "
                 f"{'genehmigt' if body.approve else 'abgelehnt'}.")
    _u = db.get(User, r.user_id)
    out = _out(db, r, _u.name, _u.work_days, viewer=user)
    out.released_shifts = len(released)
    return out


@router.post("/{leave_id}/cancel", response_model=LeaveOut)
def cancel(leave_id: int, request: Request, user: User = Depends(require("leave.request")),
           db: Session = Depends(get_db)):
    r = db.get(LeaveRequest, leave_id)
    if not r or r.user_id != user.id:
        raise HTTPException(404, "Antrag nicht gefunden")
    if r.status not in ("pending", "approved") or r.start_date <= date.today():
        raise HTTPException(409, "Dieser Antrag kann nicht mehr storniert werden")
    r.status = "cancelled"
    _event(db, r, "cancelled", user)
    audit(db, user, "leave.cancel", f"leave={r.id}", request)
    db.commit()
    changed(user.tenant_id, "leave")
    return _out(db, r, user.name, user.work_days, viewer=user)


# ---------- Übersicht für Genehmiger ----------
def _team(db: Session, actor: User) -> list[User]:
    scope = user_scope(db, actor)
    return [u for u in db.scalars(select(User).where(User.tenant_id == actor.tenant_id, User.deleted_at.is_(None),
                                                     User.is_active.is_(True)).order_by(User.name)).all()
            if visible(scope, u.id)]


@router.get("/uebersicht")
def overview(year: Optional[int] = None, user: User = Depends(require("leave.approve")), db: Session = Depends(get_db)):
    """Urlaubskonten aller aktiven Mitarbeiter eines Jahres."""
    y = year or date.today().year
    out = []
    for u in _team(db, user):
        b = _balance(db, u, y)
        out.append({**b.model_dump(), "name": u.name, "department_ids": u.department_ids,
                    "base": u.vacation_days, "adjusted": b.entitlement - u.vacation_days, "minimum": min_entitlement(u)})
    return out


class TransferIn(BaseModel):
    year: int = Field(ge=2000, le=2100)
    to_user_id: int
    from_user_id: Optional[int] = None
    days: int = Field(ge=-60, le=60)
    reason: str = Field(min_length=5, max_length=500)


@router.post("/uebertrag", status_code=201)
def transfer(body: TransferIn, request: Request, user: User = Depends(require("leave.approve")),
             db: Session = Depends(get_db)):
    """Urlaubstage von einem Mitarbeiter auf einen anderen übertragen – oder ohne Geber gutschreiben/abziehen."""
    if body.days == 0:
        raise HTTPException(422, "Bitte eine Anzahl Tage angeben")
    to = get_visible_user(db, user, body.to_user_id)
    reason = body.reason.strip()
    if body.from_user_id:
        if body.from_user_id == body.to_user_id:
            raise HTTPException(422, "Geber und Empfänger müssen verschiedene Personen sein")
        if body.days < 0:
            raise HTTPException(422, "Beim Übertrag ist nur eine positive Anzahl Tage möglich")
        frm = get_visible_user(db, user, body.from_user_id)
        bal = _balance(db, frm, body.year)
        if body.days > bal.remaining:
            raise HTTPException(409, f"{frm.name} hat nur noch {bal.remaining} freie Urlaubstage ({body.year})")
        mn = min_entitlement(frm)
        if bal.entitlement - body.days < mn:
            raise HTTPException(409, f"Nicht möglich: Der gesetzliche Mindesturlaub von {frm.name} ({mn} Tage bei "
                                     f"{len(parse_work_days(frm.work_days))} Arbeitstagen pro Woche) darf nicht abgegeben werden. "
                                     f"Übertragbar sind höchstens {max(0, min(bal.remaining, bal.entitlement - mn))} Tage.")
        db.add(LeaveAdjustment(tenant_id=user.tenant_id, user_id=frm.id, year=body.year, days=-body.days,
                               partner_id=to.id, reason=reason, created_by=user.id))
        db.add(LeaveAdjustment(tenant_id=user.tenant_id, user_id=to.id, year=body.year, days=body.days,
                               partner_id=frm.id, reason=reason, created_by=user.id))
        audit(db, user, "leave.transfer", f"von={frm.id} an={to.id} tage={body.days} jahr={body.year}", request)
        db.commit()
        notify_users(db, user.tenant_id, [to.id], "Urlaubstage erhalten",
                     f"{frm.name} hat dir {body.days} Urlaubstag{'e' if body.days != 1 else ''} ({body.year}) übertragen.")
        notify_users(db, user.tenant_id, [frm.id], "Urlaubstage übertragen",
                     f"{body.days} deiner Urlaubstage ({body.year}) wurden an {to.name} übertragen.")
    else:
        bal = _balance(db, to, body.year)
        if body.days < 0 and bal.remaining + body.days < 0:
            raise HTTPException(409, f"{to.name} hat nur noch {bal.remaining} freie Urlaubstage – so viel kann nicht abgezogen werden")
        if body.days < 0 and bal.entitlement + body.days < min_entitlement(to):
            raise HTTPException(409, f"Nicht möglich: Der Anspruch läge unter dem gesetzlichen Mindesturlaub ({min_entitlement(to)} Tage)")
        db.add(LeaveAdjustment(tenant_id=user.tenant_id, user_id=to.id, year=body.year, days=body.days,
                               reason=reason, created_by=user.id))
        audit(db, user, "leave.adjust", f"user={to.id} tage={body.days:+d} jahr={body.year}", request)
        db.commit()
        notify_users(db, user.tenant_id, [to.id], "Urlaubskonto geändert",
                     f"Dein Urlaubskonto {body.year} wurde um {body.days:+d} Tag{'e' if abs(body.days) != 1 else ''} angepasst.")
    changed(user.tenant_id, "leave")
    return {"ok": True, "balance": _balance(db, to, body.year).model_dump()}


@router.get("/anpassungen")
def adjustments(user_id: Optional[int] = None, year: Optional[int] = None,
                user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Buchungen auf dem Urlaubskonto (eigene, oder alle mit Genehmigungsrecht)."""
    target = user_id or user.id
    if target != user.id and "leave.approve" not in permissions_for(db, user):
        raise HTTPException(403, "Keine Berechtigung")
    ensure_visible(user_scope(db, user), target)
    q = select(LeaveAdjustment).where(LeaveAdjustment.tenant_id == user.tenant_id, LeaveAdjustment.user_id == target)
    if year:
        q = q.where(LeaveAdjustment.year == year)
    rows = db.scalars(q.order_by(LeaveAdjustment.created_at.desc()).limit(200)).all()
    names = dict(db.execute(select(User.id, User.name).where(User.tenant_id == user.tenant_id)).all())
    return [{"id": a.id, "year": a.year, "days": a.days, "reason": a.reason, "partner": names.get(a.partner_id),
             "by": names.get(a.created_by), "created_at": a.created_at} for a in rows]


STATUS_DE = {"pending": "beantragt", "approved": "genehmigt", "rejected": "abgelehnt", "cancelled": "storniert"}
KIND_DE = {"vacation": "Urlaub", "sick": "Krank", "special": "Sonderurlaub", "wish": "Wunschfrei"}


@router.get("/export.csv")
def export_csv(request: Request, year: Optional[int] = None, status: Optional[str] = None, user_id: Optional[int] = None,
               department_id: Optional[int] = None,
               user: User = Depends(require("leave.approve")), db: Session = Depends(get_db)):
    y = year or date.today().year
    q = select(LeaveRequest, User).join(User, User.id == LeaveRequest.user_id).where(
        LeaveRequest.tenant_id == user.tenant_id, LeaveRequest.start_date <= date(y, 12, 31),
        LeaveRequest.end_date >= date(y, 1, 1))
    scope = user_scope(db, user)
    if scope is not None:
        q = q.where(LeaveRequest.user_id.in_(list(scope)))
    if status:
        q = q.where(LeaveRequest.status == status)
    if user_id:
        q = q.where(LeaveRequest.user_id == user_id)
    buf = io.StringIO()
    w = csv.writer(buf, delimiter=";")
    w.writerow(["Mitarbeiter", "Art", "Von", "Bis", "Tage", "Status", "Notiz", "Kommentar"])
    n = 0
    for r, u in db.execute(q.order_by(User.name, LeaveRequest.start_date)).all():
        if department_id and department_id not in u.department_ids:
            continue
        w.writerow([u.name, KIND_DE.get(r.kind, r.kind), f"{r.start_date:%d.%m.%Y}", f"{r.end_date:%d.%m.%Y}",
                    leave_days(db, u.id, u.work_days, r.start_date, r.end_date), STATUS_DE.get(r.status, r.status),
                    note_for(db, user, r, r.note), note_for(db, user, r, r.decision_comment)])
        n += 1
    audit(db, user, "leave.export", f"jahr={y} zeilen={n}", request)
    db.commit()
    return Response("\ufeff" + buf.getvalue(), media_type="text/csv; charset=utf-8",
                    headers={"Content-Disposition": f'attachment; filename="urlaub-{y}.csv"'})


# ---------- Weiterleiten und Verlauf ----------
@router.get("/genehmiger")
def list_approvers(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Wer darf Urlaub genehmigen? Für Weiterleitung und die Auswahl der/des Vorgesetzten."""
    perms = permissions_for(db, user)
    if not ({"leave.approve", "users.manage"} & perms):
        raise HTTPException(403, "Keine Berechtigung")
    scope = user_scope(db, user)
    return [{"id": u.id, "name": u.name} for u in approvers(db, user.tenant_id) if visible(scope, u.id)]


class ForwardIn(BaseModel):
    to_user_id: int
    comment: str = Field(default="", max_length=500)


@router.post("/{leave_id}/weiterleiten", response_model=LeaveOut)
def forward(leave_id: int, body: ForwardIn, request: Request, user: User = Depends(require("leave.approve")),
            db: Session = Depends(get_db)):
    r = db.get(LeaveRequest, leave_id)
    if not r or r.tenant_id != user.tenant_id:
        raise HTTPException(404, "Antrag nicht gefunden")
    ensure_visible(user_scope(db, user), r.user_id)
    if r.status != "pending":
        raise HTTPException(409, "Nur offene Anträge können weitergeleitet werden")
    to = get_visible_user(db, user, body.to_user_id)
    if to.id == r.user_id:
        raise HTTPException(422, "Ein Antrag kann nicht an die antragstellende Person weitergeleitet werden")
    if to.id == r.approver_id:
        raise HTTPException(409, f"Der Antrag liegt bereits bei {to.name}")
    if not to.is_active or "leave.approve" not in permissions_for(db, to):
        raise HTTPException(422, f"{to.name} darf keine Urlaubsanträge genehmigen")
    r.approver_id = to.id
    _event(db, r, "forwarded", user, to.id, body.comment.strip())
    audit(db, user, "leave.forward", f"leave={r.id} an={to.id}", request)
    db.commit()
    changed(user.tenant_id, "leave")
    owner = db.get(User, r.user_id)
    span = f"{r.start_date:%d.%m.%Y} bis {r.end_date:%d.%m.%Y}"
    notify_users(db, user.tenant_id, [to.id], "Urlaubsantrag weitergeleitet",
                 f"{user.name} hat dir den Antrag von {owner.name} ({span}) weitergeleitet."
                 + (f" Hinweis: {body.comment.strip()}" if body.comment.strip() else ""))
    notify_users(db, user.tenant_id, [r.user_id], "Urlaubsantrag weitergeleitet",
                 f"Dein Antrag {span} liegt jetzt bei {to.name}.")
    return _out(db, r, owner.name, owner.work_days, viewer=user)


ACTION_DE = {"created": "Antrag gestellt", "forwarded": "weitergeleitet", "approved": "genehmigt",
             "rejected": "abgelehnt", "cancelled": "storniert"}


@router.get("/{leave_id}/verlauf")
def history(leave_id: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    r = db.get(LeaveRequest, leave_id)
    if not r or r.tenant_id != user.tenant_id:
        raise HTTPException(404, "Antrag nicht gefunden")
    if r.user_id != user.id and "leave.approve" not in permissions_for(db, user):
        raise HTTPException(404, "Antrag nicht gefunden")
    ensure_visible(user_scope(db, user), r.user_id)
    names = dict(db.execute(select(User.id, User.name).where(User.tenant_id == user.tenant_id)).all())
    rows = db.scalars(select(LeaveEvent).where(LeaveEvent.leave_id == r.id).order_by(LeaveEvent.created_at, LeaveEvent.id)).all()
    out = [{"action": e.action, "label": ACTION_DE.get(e.action, e.action), "at": e.created_at,
            "by": names.get(e.actor_id), "to": names.get(e.to_user_id), "comment": e.comment} for e in rows]
    if not out:  # ältere Anträge ohne Verlauf
        out.append({"action": "created", "label": "Antrag gestellt", "at": r.created_at, "by": names.get(r.user_id), "to": None, "comment": ""})
        if r.status in ("approved", "rejected"):
            out.append({"action": r.status, "label": ACTION_DE[r.status], "at": None, "by": names.get(r.decided_by), "to": None,
                        "comment": r.decision_comment})
    return out


@router.get("/feiertage")
def public_holidays(start: date, end: date, user: User = Depends(get_current_user)):
    """Gesetzliche Feiertage im Zeitraum für das eingestellte Bundesland."""
    from ..holidays import STATES, current_state, holidays_for
    if end < start or (end - start).days > 400:
        raise HTTPException(422, "Zeitraum ungültig")
    st = current_state()
    days = []
    for y in range(start.year, end.year + 1):
        days += [{"date": d.isoformat(), "name": n} for d, n in holidays_for(y, st).items() if start <= d <= end]
    return {"state": st, "state_name": STATES[st], "days": days}
