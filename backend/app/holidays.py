"""Gesetzliche Feiertage je Bundesland (Standard: Nordrhein-Westfalen, Standort Eschweiler).

Das Bundesland wird in den Einstellungen gewählt („bundesland“). Regionale Feiertage, die nur in
einzelnen Gemeinden gelten (z. B. Mariä Himmelfahrt in Teilen Bayerns, Fronleichnam in Teilen
Sachsens/Thüringens, Augsburger Friedensfest), sind nicht enthalten.
"""
from datetime import date, timedelta
from functools import lru_cache

STATES = {
    "BW": "Baden-Württemberg", "BY": "Bayern", "BE": "Berlin", "BB": "Brandenburg", "HB": "Bremen",
    "HH": "Hamburg", "HE": "Hessen", "MV": "Mecklenburg-Vorpommern", "NI": "Niedersachsen",
    "NW": "Nordrhein-Westfalen", "RP": "Rheinland-Pfalz", "SL": "Saarland", "SN": "Sachsen",
    "ST": "Sachsen-Anhalt", "SH": "Schleswig-Holstein", "TH": "Thüringen",
}
_current = {"state": "NW"}


def set_state(code: str) -> None:
    if code in STATES:
        _current["state"] = code


def current_state() -> str:
    return _current["state"]


def easter(year: int) -> date:
    """Ostersonntag (Gaußsche Osterformel, Anonymous-Algorithmus)."""
    a, b, c = year % 19, year // 100, year % 100
    d, e = b // 4, b % 4
    f = (b + 8) // 25
    g = (b - f + 1) // 3
    h = (19 * a + b - d - g + 15) % 30
    i, k = c // 4, c % 4
    l = (32 + 2 * e + 2 * i - h - k) % 7
    m = (a + 11 * h + 22 * l) // 451
    month = (h + l - 7 * m + 114) // 31
    day = (h + l - 7 * m + 114) % 31 + 1
    return date(year, month, day)


def _buss_und_bettag(year: int) -> date:
    d = date(year, 11, 22)            # Mittwoch vor dem 23. November
    while d.weekday() != 2:
        d -= timedelta(days=1)
    return d


@lru_cache(maxsize=512)
def holidays_for(year: int, state: str = "NW") -> dict:
    e = easter(year)
    h = {
        date(year, 1, 1): "Neujahr",
        e - timedelta(days=2): "Karfreitag",
        e + timedelta(days=1): "Ostermontag",
        date(year, 5, 1): "Tag der Arbeit",
        e + timedelta(days=39): "Christi Himmelfahrt",
        e + timedelta(days=50): "Pfingstmontag",
        date(year, 10, 3): "Tag der Deutschen Einheit",
        date(year, 12, 25): "1. Weihnachtstag",
        date(year, 12, 26): "2. Weihnachtstag",
    }
    if state in ("BW", "BY", "ST"):
        h[date(year, 1, 6)] = "Heilige Drei Könige"
    if state == "BE" or (state == "MV" and year >= 2023):
        h[date(year, 3, 8)] = "Internationaler Frauentag"
    if state == "BB":
        h[e] = "Ostersonntag"
        h[e + timedelta(days=49)] = "Pfingstsonntag"
    if state in ("BW", "BY", "HE", "NW", "RP", "SL"):
        h[e + timedelta(days=60)] = "Fronleichnam"
    if state == "SL":
        h[date(year, 8, 15)] = "Mariä Himmelfahrt"
    if state == "TH" and year >= 2019:
        h[date(year, 9, 20)] = "Weltkindertag"
    if state in ("BB", "MV", "SN", "ST", "TH") or (state in ("HB", "HH", "NI", "SH") and year >= 2018):
        h[date(year, 10, 31)] = "Reformationstag"
    if state in ("BW", "BY", "NW", "RP", "SL"):
        h[date(year, 11, 1)] = "Allerheiligen"
    if state == "SN":
        h[_buss_und_bettag(year)] = "Buß- und Bettag"
    if year == 2017:
        h[date(2017, 10, 31)] = "Reformationstag (500 Jahre)"
    return dict(sorted(h.items()))


def holidays_nrw(year: int) -> dict:   # alter Name, bleibt für Kompatibilität
    return holidays_for(year, "NW")


def is_holiday(d: date) -> bool:
    return d in holidays_for(d.year, current_state())
