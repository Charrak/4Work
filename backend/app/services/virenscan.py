"""Virenprüfung hochgeladener Dateien mit ClamAV (clamd, INSTREAM-Protokoll über TCP).

Ist CLAMAV_HOST gesetzt (Produktion), wird jede hochgeladene Datei vor dem Speichern geprüft.
Ist der Scanner dann nicht erreichbar, wird der Upload abgelehnt (lieber kein Upload als ein
ungeprüfter). Ohne CLAMAV_HOST (Entwicklung/Tests) wird nicht geprüft.
"""
import logging
import socket
import struct

from fastapi import HTTPException

from ..config import settings

log = logging.getLogger("dienstplan.virenscan")
CHUNK = 64 * 1024


class ScanError(Exception):
    pass


def enabled() -> bool:
    return bool(settings.clamav_host)


def _talk(command: bytes, payload: bytes | None = None, timeout: float = 60) -> str:
    with socket.create_connection((settings.clamav_host, settings.clamav_port), timeout=timeout) as s:
        s.sendall(command)
        if payload is not None:
            for i in range(0, len(payload), CHUNK):
                part = payload[i:i + CHUNK]
                s.sendall(struct.pack("!I", len(part)) + part)
            s.sendall(struct.pack("!I", 0))
        buf = b""
        while not buf.endswith(b"\0"):
            got = s.recv(4096)
            if not got:
                break
            buf += got
    return buf.rstrip(b"\0").decode("utf-8", "replace").strip()


def scan_bytes(data: bytes) -> str | None:
    """Gibt den Namen des gefundenen Schädlings zurück oder None, wenn die Datei sauber ist."""
    try:
        answer = _talk(b"zINSTREAM\0", data)
    except OSError as e:
        raise ScanError(f"Virenscanner nicht erreichbar ({type(e).__name__})") from e
    if answer.endswith("OK"):
        return None
    if answer.endswith("FOUND"):
        return answer.split(":", 1)[-1].removesuffix("FOUND").strip() or "unbekannt"
    raise ScanError(f"Virenscanner meldet einen Fehler: {answer[:120]}")


def check_upload(data: bytes) -> None:
    """Für Upload-Endpunkte: wirft HTTPException, wenn infiziert oder nicht prüfbar."""
    if not enabled():
        return
    try:
        found = scan_bytes(data)
    except ScanError as e:
        log.error("Upload abgelehnt: %s", e)
        raise HTTPException(503, "Der Virenscanner ist gerade nicht erreichbar – die Datei wurde aus "
                                 "Sicherheitsgründen nicht gespeichert. Bitte später erneut versuchen.")
    if found:
        log.warning("Schadsoftware im Upload erkannt: %s", found)
        raise HTTPException(422, f"Die Datei enthält Schadsoftware ({found}) und wurde nicht gespeichert.")


def status() -> dict:
    if not enabled():
        return {"enabled": False, "ok": False, "version": ""}
    try:
        ver = _talk(b"zVERSION\0", timeout=5)
        return {"enabled": True, "ok": True, "version": ver}
    except OSError:
        return {"enabled": True, "ok": False, "version": ""}
