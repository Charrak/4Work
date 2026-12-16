"""Personalfragebogen – reduziert auf die Angaben, die die App wirklich braucht.

Erfasst werden nur: Vorname, Nachname, E-Mail-Adresse, Telefonnummer und Personalnummer.
Alle anderen Angaben (Geburtsdaten, Adresse, Steuer- und Bankdaten, Krankenkasse, Notfallkontakt usw.)
werden nicht mehr erhoben und beim Speichern verworfen. Die Feldliste wird an die Oberfläche geliefert.
"""
import re

EMAIL_PATTERN = r"[^@\s]+@[^@\s]+\.[^@\s]+"

SECTIONS = [
    {"id": "stamm", "title": "Stammdaten", "fields": [
        {"key": "vorname", "label": "Vorname", "required": True},
        {"key": "nachname", "label": "Nachname", "required": True},
        {"key": "email_privat", "label": "E-Mail-Adresse", "required": True, "pattern": EMAIL_PATTERN,
         "pattern_msg": "bitte eine gültige E-Mail-Adresse eingeben"},
        {"key": "telefon", "label": "Telefonnummer", "required": True},
        {"key": "personalnummer", "label": "Personalnummer"},
    ]},
]

FIELDS = {f["key"]: f for s in SECTIONS for f in s["fields"]}

# Keine Angaben mehr, die nur der Arbeitgeber festlegt – alle Felder sind von der Person selbst ausfüllbar.
EMPLOYER_ONLY: set = set()


def self_service_sections() -> list:
    return SECTIONS


def hints(data: dict) -> list[str]:
    """Keine Hinweise mehr nötig – es gibt keine fachlichen Abhängigkeiten zwischen den verbleibenden Feldern."""
    return []


def normalize(key: str, value):
    if value is None:
        return None
    f = FIELDS[key]
    v = str(value).strip()
    if not v:
        return None
    if len(v) > 200:
        raise ValueError(f"{f['label']}: zu lang")
    if key == "telefon":
        v = re.sub(r"\s+", " ", v)
    if f.get("pattern") and not re.fullmatch(f["pattern"], v):
        raise ValueError(f"{f['label']}: {f.get('pattern_msg', 'ungültiges Format')}")
    return v


def validate(data: dict) -> dict:
    """Unbekannte Felder werden verworfen, bekannte geprüft und vereinheitlicht. Leere Werte entfallen."""
    out = {}
    errors = []
    for key, value in (data or {}).items():
        if key not in FIELDS:
            continue
        try:
            v = normalize(key, value)
        except ValueError as e:
            errors.append(str(e))
            continue
        if v is not None:
            out[key] = v
    if errors:
        raise ValueError(" · ".join(errors))
    return out


def completeness(data: dict) -> dict:
    required = [k for k, f in FIELDS.items() if f.get("required")]
    missing = [FIELDS[k]["label"] for k in required if not data.get(k)]
    return {"missing": missing, "complete": not missing}
