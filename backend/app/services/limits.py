"""Betriebliche Grenzwerte aus den Einstellungen (mit gesetzlichen Standardwerten)."""
from datetime import date

from sqlalchemy import select

from ..models import Setting

DEFAULTS = {
    "minimum_wage": 13.90,      # gesetzlicher Mindestlohn 2026 (€/h) – bei Änderung bitte in den Einstellungen anpassen
    "max_daily_hours": 10.0,    # § 3 ArbZG: 8 h, bis 10 h verlängerbar (Ausgleich innerhalb 6 Monaten)
    "max_weekly_hours": 48.0,   # Obergrenze im Durchschnitt (6 Monate); hier als Wochenwarnung
    "surcharge_night_pct": 0.0,     # Zuschläge in % vom Stundensatz; 0 = keine (Tarif/Vertrag eintragen)
    "surcharge_sunday_pct": 0.0,
    "surcharge_holiday_pct": 0.0,
    "minijob_limit": 603.0,     # Minijob-Monatsgrenze 2026 (€); ändert sich mit dem Mindestlohn – bitte prüfen
    "period_start_day": 15.0,   # Abrechnungszeitraum: Starttag im Monat (15 = vom 15. bis 14.; 1 = Kalendermonat)
    "period_start_day_casual": 0.0,  # Abrechnungszeitraum für Aushilfen (16 = vom 16. bis 15.); 0 = wie alle anderen
    "block_clock_over_limit": 0.0,  # 1 = Einstempeln wird bei Überschreitung gesperrt
}


def get_limit(db, tenant_id: int, key: str) -> float:
    row = db.get(Setting, (tenant_id, key))
    try:
        return float(str(row.value).replace(",", ".")) if row and row.value not in (None, "") else DEFAULTS[key]
    except ValueError:
        return DEFAULTS[key]


def start_day_for(db, tenant_id: int, user=None, casual: bool | None = None) -> int:
    """Starttag des Abrechnungszeitraums – für Aushilfen ggf. eigener Rhythmus (z. B. 16. bis 15.)."""
    general = int(get_limit(db, tenant_id, "period_start_day"))
    is_casual = casual if casual is not None else bool(user is not None and getattr(user, "is_casual", False))
    if is_casual:
        c = int(get_limit(db, tenant_id, "period_start_day_casual"))
        if 1 <= c <= 28:
            return c
    return general


# Gesetzliche Werte mit Stichtag: Mindestlohn (§ 1 MiLoG, Mindestlohnanpassungsverordnungen) und
# Minijob-Verdienstgrenze (§ 8 Abs. 1a SGB IV: Mindestlohn × 130 ÷ 3, auf volle Euro aufgerundet).
LEGAL = [
    (date(2022, 10, 1), 12.00, 520.0),
    (date(2024, 1, 1), 12.41, 538.0),
    (date(2025, 1, 1), 12.82, 556.0),
    (date(2026, 1, 1), 13.90, 603.0),
    (date(2027, 1, 1), 14.60, 633.0),   # Fünfte Mindestlohnanpassungsverordnung
]


def legal_on(d: date) -> tuple[float, float]:
    """(Mindestlohn, Minijob-Grenze) am Tag d."""
    wage, limit = LEGAL[0][1], LEGAL[0][2]
    for since, w, lim in LEGAL:
        if d >= since:
            wage, limit = w, lim
    return wage, limit


def next_legal_change(d: date):
    """Nächste gesetzliche Änderung nach d: (Stichtag, Mindestlohn, Grenze) oder None."""
    for since, w, lim in LEGAL:
        if since > d:
            return since, w, lim
    return None


def _stored(db, tenant_id: int, key: str):
    row = db.get(Setting, (tenant_id, key))
    try:
        return float(str(row.value).replace(",", ".")) if row and row.value not in (None, "") else None
    except ValueError:
        return None


def minimum_wage_on(db, tenant_id: int, d: date) -> float:
    """Mindestlohn am Tag d: nie unter dem gesetzlichen Wert (eine höhere Firmenvorgabe, z. B. Tarif, gilt)."""
    stored = _stored(db, tenant_id, "minimum_wage")
    legal = legal_on(d)[0]
    return max(stored or 0.0, legal)


def minijob_limit_on(db, tenant_id: int, d: date, personal=None) -> float:
    """Minijob-Grenze am Tag d. Eine frühere gesetzliche Grenze in den Einstellungen gilt als „Standard“ und
    wächst mit dem Gesetz mit; eine bewusst niedrigere Firmen- oder Personenvorgabe gilt, aber nie mehr als das Gesetz."""
    legal = legal_on(d)[1]
    stored = _stored(db, tenant_id, "minijob_limit")
    legal_values = {lim for _, _, lim in LEGAL}
    base = legal if stored is None or stored in legal_values else min(stored, legal)
    if personal:
        base = min(float(personal), legal) if float(personal) not in legal_values else base
    return base


def casual_own_day(db, tenant_id: int):
    """Eigener Starttag für Aushilfen, falls eingestellt (sonst None)."""
    c = int(get_limit(db, tenant_id, "period_start_day_casual"))
    return c if 1 <= c <= 28 else None
