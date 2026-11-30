import asyncio
import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException, Request, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import text
from sqlalchemy.orm.exc import StaleDataError

from .config import settings
from .db import Base, SessionLocal, engine
from .deps import user_from_token
from .hub import hub
from .ratelimit import api_limiter
from .logging_setup import setup_logging
from . import models  # noqa: F401  (registriert alle Tabellen)
from .routers import (admin, auth, design, hanti, terminal, fragebogen_link, autoplan, availability, branding, documents, vertragsvorlagen, personnel, leave, messages, planwerkzeuge, printlog, reports, shifts, swaps, tasks, templates, time,
                      users)

setup_logging()
log = logging.getLogger("dienstplan")


def _add_missing_columns() -> None:
    """Nur Entwicklung (ohne Alembic): neue, optionale Spalten an bestehende Tabellen anfügen,
    damit eine vorhandene dienstplan.db nach Updates weiter funktioniert."""
    import sqlalchemy as sa
    insp = sa.inspect(engine)
    for table in Base.metadata.sorted_tables:
        if not insp.has_table(table.name):
            continue
        have = {c["name"] for c in insp.get_columns(table.name)}
        for col in table.columns:
            if col.name not in have and col.nullable:
                ddl = f'ALTER TABLE "{table.name}" ADD COLUMN "{col.name}" {col.type.compile(engine.dialect)}'
                with engine.begin() as con:
                    con.execute(sa.text(ddl))
                log.info("Spalte ergänzt: %s.%s", table.name, col.name)


@asynccontextmanager
async def lifespan(app: FastAPI):
    hub.loop = asyncio.get_running_loop()
    if settings.auto_create_tables:
        Base.metadata.create_all(engine)
        _add_missing_columns()
    _load_bundesland()
    task = asyncio.create_task(_nightly()) if settings.backup_auto_hour >= 0 else None
    rem_task = asyncio.create_task(_reminders())
    log.info("Dienstplan %s gestartet (%s)", settings.version, settings.env)
    yield
    rem_task.cancel()
    if task:
        task.cancel()


async def _reminders() -> None:
    """Jede Minute: fällige Erinnerungen als Benachrichtigung verschicken."""
    from .db import SessionLocal
    from .routers.hanti import push_due_reminders
    while True:
        await asyncio.sleep(60)
        try:
            def run():
                with SessionLocal() as db:
                    push_due_reminders(db)
            await asyncio.to_thread(run)
        except Exception:  # noqa: BLE001
            log.exception("Erinnerungen konnten nicht verschickt werden")


def _nightly_once() -> None:
    """Nachts: verschlüsselte Sicherung + Wiederherstellungstest, danach Löschfristen anwenden."""
    from datetime import datetime as _dt
    from .services import backup as backup_service
    last = backup_service.read_status().get("last_run")
    recent = False
    try:
        recent = bool(last) and (_dt.utcnow() - _dt.fromisoformat(last)).total_seconds() < 20 * 3600 \
            and backup_service.read_status().get("last_ok")
    except ValueError:
        pass
    if not recent:   # z. B. schon per cron (scripts/backup.sh) gesichert → nicht doppelt
        st = backup_service.backup_and_verify(source="auto")
        log.info("Nächtliche Sicherung: ok=%s %s", st.get("last_ok"), st.get("last_detail"))
    from sqlalchemy import select as _sel
    from .db import SessionLocal
    from .models import Tenant
    from .services import loeschfristen
    with SessionLocal() as db:
        for tid in db.scalars(_sel(Tenant.id)).all():
            res = loeschfristen.run(db, tid, dry_run=False)
            db.commit()
            if any(res.values()):
                log.info("Löschfristen Betrieb %s: %s", tid, res)


async def _nightly() -> None:
    from datetime import datetime, timedelta
    while True:
        now = datetime.now()
        nxt = now.replace(hour=settings.backup_auto_hour, minute=7, second=0, microsecond=0)
        if nxt <= now:
            nxt += timedelta(days=1)
        await asyncio.sleep((nxt - now).total_seconds())
        try:
            await asyncio.to_thread(_nightly_once)
        except Exception:  # noqa: BLE001
            log.exception("Nächtlicher Lauf fehlgeschlagen")


def _load_bundesland() -> None:
    """Gewähltes Bundesland für die Feiertage laden (Standard NRW)."""
    try:
        from sqlalchemy import select as _sel
        from .db import SessionLocal
        from .holidays import set_state
        from .models import Setting
        with SessionLocal() as db:
            v = db.scalar(_sel(Setting.value).where(Setting.key == "bundesland").limit(1))
            if v:
                set_state(v)
    except Exception:  # noqa: BLE001 – Feiertage fallen dann auf NRW zurück
        log.warning("Bundesland konnte nicht geladen werden – nutze NRW")


app = FastAPI(title="Dienstplan API", version=settings.version, lifespan=lifespan,
              docs_url="/api/docs" if settings.enable_api_docs else None,
              redoc_url="/api/redoc" if settings.enable_api_docs else None,
              openapi_url="/api/openapi.json" if settings.enable_api_docs else None)

if settings.allowed_origins:
    app.add_middleware(CORSMiddleware, allow_origins=list(settings.allowed_origins),
                       allow_credentials=True, allow_methods=["*"], allow_headers=["*"])


@app.middleware("http")
async def global_rate_limit(request: Request, call_next):
    """Allgemeine Obergrenze je Client-IP (zusätzlich zu den strengeren Limits für Login, Upload usw.)."""
    if request.url.path.startswith("/api/") and request.url.path != "/api/health":
        try:
            api_limiter(request)
        except HTTPException as e:
            return JSONResponse(status_code=e.status_code, content={"detail": e.detail}, headers=e.headers or {})
    return await call_next(request)


@app.middleware("http")
async def security_headers(request: Request, call_next):
    response = await call_next(request)
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    if request.url.path.startswith("/api/") and not request.url.path.startswith(("/api/docs", "/api/redoc", "/api/openapi")):
        response.headers.setdefault("Cache-Control", "private, no-cache")
    response.headers.setdefault("X-Frame-Options", "DENY")
    response.headers.setdefault("Referrer-Policy", "same-origin")
    response.headers.setdefault("Permissions-Policy", "geolocation=(self), camera=(), microphone=()")
    if not request.url.path.startswith("/api/docs") and not request.url.path.startswith("/api/redoc"):
        response.headers.setdefault("Content-Security-Policy",
                                    "default-src 'none'; frame-ancestors 'none'")
    if settings.cookie_secure:
        response.headers.setdefault("Strict-Transport-Security", "max-age=31536000; includeSubDomains")
    return response


@app.exception_handler(StaleDataError)
async def stale_handler(request: Request, exc: StaleDataError):
    return JSONResponse(status_code=409, content={"detail": {
        "message": "Der Datensatz wurde gleichzeitig geändert. Bitte neu laden.", "current_version": None}})


@app.exception_handler(Exception)
async def unhandled(request: Request, exc: Exception):
    log.exception("Unbehandelter Fehler bei %s %s", request.method, request.url.path)
    return JSONResponse(status_code=500, content={"detail": "Interner Serverfehler"})


@app.get("/api/health", tags=["system"])
def health():
    try:
        with engine.connect() as conn:
            conn.execute(text("SELECT 1"))
    except Exception:
        return JSONResponse(status_code=503, content={"status": "error", "database": "down"})
    return {"status": "ok", "database": "up", "version": settings.version}


for r in (fragebogen_link.router, auth.router, users.router, users.roles_router, users.dept_router, planwerkzeuge.router, shifts.router, swaps.router,
          leave.router, time.router, reports.router, messages.router, admin.router,
          templates.router, documents.router, availability.router, personnel.router,
          tasks.router, tasks.template_router, autoplan.router, printlog.router, branding.router,
          vertragsvorlagen.router, design.router, terminal.router, hanti.router):
    app.include_router(r)


@app.websocket("/api/ws")
async def ws_endpoint(ws: WebSocket):
    origin = ws.headers.get("origin")
    allowed = settings.allowed_origins or ((settings.app_url,) if settings.env == "production" else ())
    if allowed and origin and origin not in allowed:
        await ws.close(code=4403)
        return
    with SessionLocal() as db:
        user = user_from_token(db, ws.cookies.get("access_token"))
        ident = (user.tenant_id, user.id) if user else None
    if not ident:
        await ws.close(code=4401)
        return
    tenant_id, user_id = ident
    await hub.connect(ws, tenant_id, user_id)
    try:
        while True:
            msg = await ws.receive_text()
            if msg == "ping":
                await ws.send_text("pong")
    except WebSocketDisconnect:
        pass
    finally:
        hub.disconnect(ws, tenant_id)
