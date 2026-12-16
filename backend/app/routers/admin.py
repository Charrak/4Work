import re
import shutil
import time
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..config import settings
from ..db import engine, get_db
from ..deps import require
from ..models import AuditLog, LeaveRequest, Setting, Shift, SwapRequest, TimeEntry, User
from ..schemas import SettingsIn
from ..services import backup as backup_service
from ..services.audit import audit
from ..utils import utcnow

router = APIRouter(prefix="/api/admin", tags=["admin"])
STARTED = time.time()
ALLOWED_SETTINGS = {"company_name": 200, "timezone": 64, "default_vacation_days": 3, "privacy_contact": 300, "company_address": 300, "company_representative": 200, "company_betriebsnummer": 8,
                    "minimum_wage": 8, "max_daily_hours": 5, "max_weekly_hours": 5,
                    "surcharge_night_pct": 6, "surcharge_sunday_pct": 6, "surcharge_holiday_pct": 6,
                    "minijob_limit": 8, "block_clock_over_limit": 1, "period_start_day": 2, "period_start_day_casual": 2, "bundesland": 2}


@router.get("/audit/verify")
def audit_verify(user: User = Depends(require("admin.audit")), db: Session = Depends(get_db)):
    """D3: prüft die Hash-Kette des Protokolls auf nachträgliche Änderungen."""
    from ..services.audit import verify_chain
    return verify_chain(db)


@router.get("/audit")
def audit_log(limit: int = Query(100, ge=1, le=500), offset: int = Query(0, ge=0),
              action: Optional[str] = None, user_id: Optional[int] = None,
              since: Optional[date] = None, until: Optional[date] = None,
              user: User = Depends(require("admin.audit")), db: Session = Depends(get_db)):
    """Aktionsprotokoll. Liefert zusätzlich den Namen der handelnden Person (user_name) und
    die Namen der im Detail genannten Mitarbeiter (refs: {"3": "Anna Muster"})."""
    q = select(AuditLog).where(AuditLog.tenant_id == user.tenant_id)
    if action:
        q = q.where(AuditLog.action.like(f"{action}%"))
    if user_id:
        q = q.where(AuditLog.user_id == user_id)
    if since:
        q = q.where(AuditLog.created_at >= datetime.combine(since, datetime.min.time()) - timedelta(hours=14))
    if until:
        q = q.where(AuditLog.created_at < datetime.combine(until + timedelta(days=1), datetime.min.time()) + timedelta(hours=14))
    rows = db.scalars(q.order_by(AuditLog.id.desc()).limit(limit).offset(offset)).all()
    ids = {r.user_id for r in rows if r.user_id}
    for r in rows:
        ids |= {int(m) for m in re.findall(r"\buser=(\d+)", r.detail or "")}
    names = {u.id: u.name for u in db.scalars(select(User).where(User.id.in_(ids or {0}),
                                                                User.tenant_id == user.tenant_id))}
    out = []
    for r in rows:
        refs = {str(i): names.get(i, "gelöschter Mitarbeiter")
                for i in {int(m) for m in re.findall(r"\buser=(\d+)", r.detail or "")}}
        out.append({"id": r.id, "user_id": r.user_id, "user_name": names.get(r.user_id) if r.user_id else None,
                    "action": r.action, "detail": r.detail, "ip": r.ip, "refs": refs,
                    "created_at": r.created_at.isoformat() + "Z"})
    return out


@router.get("/settings")
def get_settings(user: User = Depends(require("settings.manage")), db: Session = Depends(get_db)):
    rows = db.scalars(select(Setting).where(Setting.tenant_id == user.tenant_id)).all()
    return {r.key: r.value for r in rows
            if not r.key.startswith(("logo_", "smtp_"))}   # Logo und E-Mail haben eigene Endpunkte (Passwort nie ausliefern)


@router.put("/settings")
def put_settings(body: SettingsIn, request: Request, user: User = Depends(require("settings.manage")),
                 db: Session = Depends(get_db)):
    for key, value in body.values.items():
        if key not in ALLOWED_SETTINGS:
            raise HTTPException(422, f"Unbekannte Einstellung: {key}")
        if len(value) > ALLOWED_SETTINGS[key]:
            raise HTTPException(422, f"Wert für {key} ist zu lang")
        if key == "default_vacation_days" and not (value.isdigit() and int(value) <= 365):
            raise HTTPException(422, "default_vacation_days muss eine Zahl bis 365 sein")
        if key == "company_betriebsnummer" and value and not (value.isdigit() and len(value) == 8):
            raise HTTPException(422, "Die Betriebsnummer hat genau 8 Ziffern")
        if key == "bundesland":
            from ..holidays import STATES
            if value not in STATES:
                raise HTTPException(422, "Bitte ein Bundesland aus der Liste wählen")
        if key == "period_start_day":
            if not (value.isdigit() and 1 <= int(value) <= 28):
                raise HTTPException(422, "period_start_day muss eine Zahl von 1 bis 28 sein")
            value = str(int(value))
        elif key == "period_start_day_casual":
            if value.strip() in ("", "0"):
                value = ""
            elif not (value.isdigit() and 1 <= int(value) <= 28):
                raise HTTPException(422, "Abrechnungszeitraum Aushilfen: Tag von 1 bis 28 (leer = wie alle)")
            else:
                value = str(int(value))
        elif key == "block_clock_over_limit":
            value = "1" if value.strip().lower() in ("1", "true", "ja") else "0"
        elif key in ("minimum_wage", "max_daily_hours", "max_weekly_hours", "surcharge_night_pct",
                     "surcharge_sunday_pct", "surcharge_holiday_pct", "minijob_limit"):
            try:
                num = float(value.replace(",", "."))
            except ValueError:
                raise HTTPException(422, f"{key} muss eine Zahl sein")
            limits = {"minimum_wage": (0, 100), "max_daily_hours": (0, 10), "max_weekly_hours": (0, 48),
                      "surcharge_night_pct": (-1, 500), "surcharge_sunday_pct": (-1, 500),
                      "surcharge_holiday_pct": (-1, 500), "minijob_limit": (0, 5000)}[key]
            if not (limits[0] < num <= limits[1]):  # untere Grenze exklusiv
                raise HTTPException(422, f"{key} muss zwischen {limits[0]} und {limits[1]} liegen")
            value = str(num)
        row = db.get(Setting, (user.tenant_id, key))
        if row:
            row.value = value
        else:
            db.add(Setting(tenant_id=user.tenant_id, key=key, value=value))
    audit(db, user, "settings.update", ",".join(sorted(body.values)), request)
    db.commit()
    if "bundesland" in body.values:
        from ..holidays import set_state
        set_state(body.values["bundesland"])
    return {"ok": True}


@router.get("/system")
def system_info(user: User = Depends(require("admin.audit")), db: Session = Depends(get_db)):
    now = utcnow()
    t = user.tenant_id
    count = lambda q: db.scalar(q) or 0
    disk = shutil.disk_usage(Path(settings.backup_dir).parent if Path(settings.backup_dir).parent.exists() else ".")
    return {
        "version": settings.version,
        "environment": settings.env,
        "database": engine.url.get_backend_name(),
        "uptime_seconds": int(time.time() - STARTED),
        "disk_free_gb": round(disk.free / 1e9, 1),
        "backups": len(backup_service.list_backups()),
        "stats": {
            "users_active": count(select(func.count(User.id)).where(
                User.tenant_id == t, User.is_active.is_(True), User.deleted_at.is_(None))),
            "shifts_next_7_days": count(select(func.count(Shift.id)).where(
                Shift.tenant_id == t, Shift.deleted_at.is_(None), Shift.start >= now,
                Shift.start < now + timedelta(days=7))),
            "open_shifts": count(select(func.count(Shift.id)).where(
                Shift.tenant_id == t, Shift.deleted_at.is_(None), Shift.user_id.is_(None),
                Shift.start >= now)),
            "leave_pending": count(select(func.count(LeaveRequest.id)).where(
                LeaveRequest.tenant_id == t, LeaveRequest.status == "pending")),
            "swaps_waiting_approval": count(select(func.count(SwapRequest.id)).where(
                SwapRequest.tenant_id == t, SwapRequest.status == "accepted")),
            "clocked_in_now": count(select(func.count(TimeEntry.id)).where(
                TimeEntry.tenant_id == t, TimeEntry.clock_out.is_(None), TimeEntry.deleted_at.is_(None))),
        },
    }


@router.get("/logs")
def server_logs(lines: int = Query(200, ge=1, le=2000), user: User = Depends(require("admin.audit"))):
    """Letzte Zeilen des Anwendungsprotokolls (Fehlerprotokoll)."""
    path = Path(settings.log_dir) / "app.log"
    if not path.is_file():
        return {"lines": []}
    with path.open("rb") as f:
        f.seek(0, 2)
        size = f.tell()
        f.seek(max(0, size - 512 * 1024))
        tail = f.read().decode("utf-8", errors="replace").splitlines()
    return {"lines": tail[-lines:]}


@router.get("/backups")
def list_backups(user: User = Depends(require("admin.backup"))):
    return [{**b, "created_at": b["created_at"].isoformat() + "Z"} for b in backup_service.list_backups()]


@router.post("/backups", status_code=201)
def create_backup(request: Request, user: User = Depends(require("admin.backup")),
                  db: Session = Depends(get_db)):
    try:
        path = backup_service.create_backup()
    except Exception as e:
        raise HTTPException(500, f"Backup fehlgeschlagen: {type(e).__name__}")
    audit(db, user, "backup.create", path.name, request)
    db.commit()
    return {"name": path.name, "size_bytes": path.stat().st_size}


@router.get("/backups/{name}")
def download_backup(name: str, request: Request, user: User = Depends(require("admin.backup")),
                    db: Session = Depends(get_db)):
    path = backup_service.backup_path(name)
    if not path:
        raise HTTPException(404, "Backup nicht gefunden")
    audit(db, user, "backup.download", name, request)
    db.commit()
    return FileResponse(path, filename=name, media_type="application/octet-stream")


# ---------- E-Mail-Versand (in der App einstellbar) ----------
class MailIn(BaseModel):
    host: str = Field(default="", max_length=200)
    port: int = Field(default=587, ge=1, le=65535)
    user: str = Field(default="", max_length=200)
    password: Optional[str] = Field(default=None, max_length=300)   # None = unverändert lassen
    sender: str = Field(default="", max_length=200)
    sender_name: str = Field(default="", max_length=120)


def _mail_out(db: Session, tenant_id: int) -> dict:
    from ..config import settings as cfg
    from ..services.mailer import load_config
    c = load_config(tenant_id)
    has_pw = bool(db.scalar(select(Setting.value).where(Setting.tenant_id == tenant_id, Setting.key == "smtp_password")))
    return {"configured": bool(c.host), "source": c.source, "host": c.host, "port": c.port, "user": c.user,
            "from": c.sender, "from_name": c.sender_name, "password_set": has_pw if c.source == "app" else bool(c.password),
            "app_url": cfg.app_url}


@router.get("/mail")
def mail_status(user: User = Depends(require("settings.manage")), db: Session = Depends(get_db)):
    return _mail_out(db, user.tenant_id)


@router.put("/mail")
def mail_save(body: MailIn, request: Request, user: User = Depends(require("settings.manage")), db: Session = Depends(get_db)):
    """Zugangsdaten speichern – nur Administratoren (das Passwort wird verschlüsselt abgelegt und nie zurückgegeben)."""
    import re as _re
    from ..services.crypto import encrypt_field
    if user.role != "admin":
        raise HTTPException(403, "Die E-Mail-Zugangsdaten darf nur ein Administrator ändern")
    host = body.host.strip()
    if host and not _re.fullmatch(r"[A-Za-z0-9.-]+", host):
        raise HTTPException(422, "Mailserver bitte ohne http:// angeben, z. B. smtpout.secureserver.net")
    if body.port == 25:
        raise HTTPException(422, "Port 25 ist bei Oracle Cloud gesperrt – bitte 465 oder 587 verwenden")
    for k, v in (("sender", body.sender), ("user", body.user)):
        if v and k == "sender" and not _re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", v.strip()):
            raise HTTPException(422, "Absender bitte als E-Mail-Adresse angeben")
    values = {"smtp_host": host, "smtp_port": str(body.port), "smtp_user": body.user.strip(),
              "smtp_from": body.sender.strip(), "smtp_from_name": body.sender_name.strip()}
    if body.password is not None:
        values["smtp_password"] = encrypt_field(body.password) if body.password else ""
    for k, v in values.items():
        row = db.get(Setting, (user.tenant_id, k))
        if row:
            row.value = v
        else:
            db.add(Setting(tenant_id=user.tenant_id, key=k, value=v))
    audit(db, user, "mail.settings", f"server={host or '-'}:{body.port}" + (" passwort" if body.password is not None else ""), request)
    db.commit()
    return _mail_out(db, user.tenant_id)


@router.post("/mail/test")
def mail_test(request: Request, user: User = Depends(require("settings.manage")), db: Session = Depends(get_db)):
    from ..services.mailer import load_config, send_mail_detail
    ok, msg = send_mail_detail(user.email, "Test-E-Mail aus dem Dienstplan",
                               f"Hallo {user.name},\n\ndiese Test-E-Mail zeigt: Der E-Mail-Versand funktioniert.\n\nDein Dienstplan",
                               load_config(user.tenant_id))
    audit(db, user, "mail.test", "ok" if ok else "fehler", request)
    db.commit()
    return {"ok": ok, "message": msg if not ok else f"Test-E-Mail an {user.email} gesendet – bitte Posteingang (und Spam) prüfen."}


# ---------- Datenschutz & Sicherheit ----------
@router.get("/sicherheit")
def security_status(user: User = Depends(require("admin.audit")), db: Session = Depends(get_db)):
    from ..services import virenscan
    from ..services.common import permissions_for
    people = db.scalars(select(User).where(User.tenant_id == user.tenant_id, User.is_active.is_(True),
                                           User.deleted_at.is_(None)).order_by(User.name)).all()
    st = backup_service.read_status()
    return {
        "virenscan": virenscan.status(),
        "backup": {
            "encrypted": bool(settings.backup_passphrase),
            "auto_hour": settings.backup_auto_hour,
            "count": len(backup_service.list_backups()),
            "last_run": st.get("last_run"), "last_ok": st.get("last_ok"), "last_detail": st.get("last_detail"),
            "last_name": st.get("last_name"), "last_source": st.get("last_source"),
        },
        "https": settings.cookie_secure and settings.app_url.startswith("https://"),
        "health_people": [{"id": u.id, "name": u.name, "role": u.role} for u in people
                          if "health.view" in permissions_for(db, u)],
    }


@router.post("/backups/test")
def backup_now_and_test(request: Request, user: User = Depends(require("admin.backup")), db: Session = Depends(get_db)):
    st = backup_service.backup_and_verify(source="manuell")
    audit(db, user, "backup.test", f"ok={st.get('last_ok')} {st.get('last_name', '')}", request)
    db.commit()
    return st


class FristenIn(BaseModel):
    values: dict[str, int]


@router.get("/loeschfristen")
def get_fristen(user: User = Depends(require("settings.manage")), db: Session = Depends(get_db)):
    from ..services import loeschfristen as lf
    vals = lf.get_rules(db, user.tenant_id)
    preview = lf.run(db, user.tenant_id, dry_run=True)
    db.rollback()
    return {"rules": [{"key": k, **meta, "value": vals[k], "pending": preview[k]} for k, meta in lf.RULES.items()]}


@router.put("/loeschfristen")
def put_fristen(body: FristenIn, request: Request, user: User = Depends(require("settings.manage")),
                db: Session = Depends(get_db)):
    from ..services import loeschfristen as lf
    if user.role != "admin":
        raise HTTPException(403, "Löschfristen darf nur ein Administrator festlegen")
    for k, v in body.values.items():
        if k not in lf.RULES:
            raise HTTPException(422, f"Unbekannte Frist: {k}")
        if not (0 <= v <= lf.RULES[k]["max"]):
            raise HTTPException(422, f"{lf.RULES[k]['label']}: 0 bis {lf.RULES[k]['max']} {lf.RULES[k]['unit']}")
        row = db.get(Setting, (user.tenant_id, k))
        if row:
            row.value = str(v)
        else:
            db.add(Setting(tenant_id=user.tenant_id, key=k, value=str(v)))
    audit(db, user, "loeschfristen.update", " ".join(f"{k.removeprefix('loeschfrist_')}={v}" for k, v in body.values.items()), request)
    db.commit()
    return get_fristen(user, db)


@router.post("/loeschfristen/jetzt")
def run_fristen(request: Request, user: User = Depends(require("settings.manage")), db: Session = Depends(get_db)):
    from ..services import loeschfristen as lf
    if user.role != "admin":
        raise HTTPException(403, "Nur ein Administrator darf Löschungen auslösen")
    res = lf.run(db, user.tenant_id, dry_run=False)
    audit(db, user, "loeschfristen.manuell", " ".join(f"{k.removeprefix('loeschfrist_')}={v}" for k, v in res.items()), request)
    db.commit()
    return res
