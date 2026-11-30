"""Expert-Design: helle ("sonnige") Farbschemata pro Person oder für die ganze Firma."""
import json
import re
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db import get_db
from ..deps import get_current_user, require
from ..models import Setting, User
from ..services.audit import audit
from ..services.common import permissions_for

router = APIRouter(prefix="/api/design", tags=["design"])
HEX = re.compile(r"^#[0-9a-fA-F]{6}$")
KEY = "design"


def _lum(h: str) -> float:
    def ch(v: int) -> float:
        c = v / 255
        return c / 12.92 if c <= 0.03928 else ((c + 0.055) / 1.055) ** 2.4
    r, g, b = (int(h[i:i + 2], 16) for i in (1, 3, 5))
    return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b)


def contrast(a: str, b: str) -> float:
    la, lb = sorted((_lum(a), _lum(b)), reverse=True)
    return (la + 0.05) / (lb + 0.05)


class DesignIn(BaseModel):
    preset: str = Field(default="eigen", max_length=40)
    name: str = Field(default="", max_length=60)
    primary: str
    accent: str
    bg: str
    radius: Literal["eckig", "standard", "rund"] = "standard"
    font_size: Literal["klein", "normal", "gross", "sehr_gross"] = "normal"
    font: Literal["standard", "modern", "freundlich", "klassisch", "kompakt"] = "standard"
    headings: Literal["leicht", "normal", "kraeftig"] = "leicht"
    line: Literal["eng", "normal", "weit"] = "normal"
    contrast: Literal["normal", "hoch"] = "normal"


def check(d: DesignIn) -> dict:
    for k in ("primary", "accent", "bg"):
        if not HEX.match(getattr(d, k)):
            raise HTTPException(422, "Farben bitte als #RRGGBB angeben")
    if _lum(d.bg) < 0.80:
        raise HTTPException(422, "Nur helle, sonnige Hintergründe sind erlaubt – bitte eine hellere Hintergrundfarbe wählen")
    if contrast(d.primary, "#ffffff") < 3.0:
        raise HTTPException(422, "Die Hauptfarbe ist zu hell für Schrift und Knöpfe auf Weiß – bitte eine kräftigere Farbe wählen")
    if contrast(d.primary, d.bg) < 3.0:
        raise HTTPException(422, "Hauptfarbe und Hintergrund sind sich zu ähnlich – Text wäre schlecht lesbar")
    return {k: (v.lower() if isinstance(v, str) and v.startswith("#") else v) for k, v in d.model_dump().items()}


def _load(raw: Optional[str]) -> Optional[dict]:
    try:
        return json.loads(raw) if raw else None
    except ValueError:
        return None


@router.get("")
def get_design(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    perms = permissions_for(db, user)
    company = _load(db.scalar(select(Setting.value).where(Setting.tenant_id == user.tenant_id, Setting.key == KEY)))
    mine = _load(user.design) if "design.expert" in perms else None
    return {"mine": mine, "company": company, "effective": mine or company,
            "can_edit": "design.expert" in perms, "can_company": "design.expert" in perms and "settings.manage" in perms}


def _mine(body: Optional[DesignIn], request: Request, user: User, db: Session):
    me = db.get(User, user.id)
    me.design = json.dumps(check(body)) if body else None
    audit(db, user, "design.mine", body.preset if body else "zurückgesetzt", request)
    db.commit()
    return get_design(me, db)


@router.put("/mein")
def set_mine(body: DesignIn, request: Request, user: User = Depends(require("design.expert")), db: Session = Depends(get_db)):
    return _mine(body, request, user, db)


@router.delete("/mein")
def reset_mine(request: Request, user: User = Depends(require("design.expert")), db: Session = Depends(get_db)):
    return _mine(None, request, user, db)


def _company(body: Optional[DesignIn], request: Request, user: User, db: Session):
    if "settings.manage" not in permissions_for(db, user):
        raise HTTPException(403, "Für das Firmen-Design braucht es zusätzlich das Recht „Einstellungen ändern“")
    row = db.get(Setting, (user.tenant_id, KEY))
    if body:
        val = json.dumps(check(body))
        if row:
            row.value = val
        else:
            db.add(Setting(tenant_id=user.tenant_id, key=KEY, value=val))
    elif row:
        db.delete(row)
    audit(db, user, "design.company", body.preset if body else "zurückgesetzt", request)
    db.commit()
    return get_design(user, db)


@router.put("/firma")
def set_company(body: DesignIn, request: Request, user: User = Depends(require("design.expert")), db: Session = Depends(get_db)):
    return _company(body, request, user, db)


@router.delete("/firma")
def reset_company(request: Request, user: User = Depends(require("design.expert")), db: Session = Depends(get_db)):
    return _company(None, request, user, db)
