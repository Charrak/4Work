"""E-Mail-Versand per SMTP.

Zugangsdaten kommen aus den Einstellungen in der App (Verwaltung → Einstellungen → E-Mail-Versand,
Passwort verschlüsselt gespeichert) – oder, wenn dort nichts eingetragen ist, aus der .env (SMTP_*).
"""
import logging
import smtplib
import socket
import ssl
from dataclasses import dataclass
from email.message import EmailMessage
from email.utils import formataddr
from typing import Optional

from ..config import settings

log = logging.getLogger("dienstplan.mail")
KEYS = ("smtp_host", "smtp_port", "smtp_user", "smtp_password", "smtp_from", "smtp_from_name")


@dataclass
class MailConfig:
    host: str
    port: int
    user: str
    password: str
    sender: str
    sender_name: str
    source: str            # "app" | "env" | ""


def load_config(tenant_id: Optional[int] = None) -> MailConfig:
    """Einstellungen aus der App haben Vorrang vor der .env."""
    try:
        from sqlalchemy import select
        from ..db import SessionLocal
        from ..models import Setting
        from .crypto import decrypt_field
        with SessionLocal() as db:
            q = select(Setting.key, Setting.value).where(Setting.key.in_(KEYS))
            if tenant_id:
                q = q.where(Setting.tenant_id == tenant_id)
            vals = dict(db.execute(q).all())
        if vals.get("smtp_host"):
            return MailConfig(vals["smtp_host"], int(vals.get("smtp_port") or 587), vals.get("smtp_user", ""),
                              decrypt_field(vals.get("smtp_password") or "") or "", vals.get("smtp_from") or vals.get("smtp_user", ""),
                              vals.get("smtp_from_name", ""), "app")
    except Exception:  # noqa: BLE001 – dann .env
        log.exception("Mail-Einstellungen aus der Datenbank nicht lesbar")
    return MailConfig(settings.smtp_host, settings.smtp_port, settings.smtp_user, settings.smtp_password,
                      settings.smtp_from, "", "env" if settings.smtp_host else "")


def _ipv4(host: str, port: int) -> str:
    """Docker-Container auf Oracle Cloud haben oft kein IPv6 – Gmail & Co. liefern aber zuerst IPv6. Daher fest IPv4."""
    return socket.getaddrinfo(host, port, socket.AF_INET, socket.SOCK_STREAM)[0][4][0]


class _SMTP4(smtplib.SMTP):
    def _get_socket(self, host, port, timeout):
        return socket.create_connection((_ipv4(host, port), port), timeout, self.source_address)


class _SMTPSSL4(smtplib.SMTP_SSL):
    def _get_socket(self, host, port, timeout):
        sock = socket.create_connection((_ipv4(host, port), port), timeout, self.source_address)
        return self.context.wrap_socket(sock, server_hostname=host)


def send_mail(to: str, subject: str, body: str) -> bool:
    """Sendet per SMTP. Ohne Konfiguration wird nur ein Hinweis ins Server-Log geschrieben."""
    return send_mail_detail(to, subject, body)[0]


def send_mail_detail(to: str, subject: str, body: str, cfg: Optional[MailConfig] = None) -> tuple[bool, str]:
    """Wie send_mail, liefert aber eine verständliche Fehlermeldung (für „Test-E-Mail senden“)."""
    cfg = cfg or load_config()
    if not cfg.host:
        log.warning("SMTP nicht konfiguriert – Mail an %s (%s) wurde nicht verschickt", to, subject)
        return False, "E-Mail-Versand ist noch nicht eingerichtet – bitte unter Verwaltung → Einstellungen → E-Mail-Versand eintragen."
    msg = EmailMessage()
    msg["From"] = formataddr((cfg.sender_name, cfg.sender)) if cfg.sender_name else cfg.sender
    msg["To"], msg["Subject"] = to, subject
    msg.set_content(body)
    try:
        if cfg.port == 465:          # SSL von Anfang an (z. B. GoDaddy, IONOS, Strato)
            with _SMTPSSL4(cfg.host, 465, timeout=20, context=ssl.create_default_context()) as s:
                if cfg.user:
                    s.login(cfg.user, cfg.password)
                s.send_message(msg)
        else:                        # 587: STARTTLS
            with _SMTP4(cfg.host, cfg.port, timeout=20) as s:
                s.starttls(context=ssl.create_default_context())
                if cfg.user:
                    s.login(cfg.user, cfg.password)
                s.send_message(msg)
        return True, "gesendet"
    except smtplib.SMTPAuthenticationError:
        log.exception("E-Mail-Versand fehlgeschlagen (Anmeldung)")
        return False, "Anmeldung am Mailserver abgelehnt – Benutzer/Passwort prüfen (Gmail/Outlook: App-Passwort nötig, Microsoft 365: „SMTP AUTH“ fürs Postfach aktivieren)."
    except smtplib.SMTPSenderRefused:
        log.exception("E-Mail-Versand fehlgeschlagen (Absender)")
        return False, "Absender abgelehnt – die Absender-Adresse muss zum Mail-Konto passen."
    except socket.gaierror:
        log.exception("E-Mail-Versand fehlgeschlagen (DNS)")
        return False, f"Mailserver „{cfg.host}“ nicht gefunden – Schreibweise prüfen."
    except (TimeoutError, socket.timeout):
        log.exception("E-Mail-Versand fehlgeschlagen (Zeitüberschreitung)")
        return False, (f"Keine Antwort von {cfg.host}:{cfg.port}. Vermutlich blockiert eine Firewall den Ausgang – "
                       "bitte den anderen Port probieren (465 statt 587 oder umgekehrt) bzw. in Oracle Cloud die Egress-Regeln prüfen.")
    except ssl.SSLError as e:
        log.exception("E-Mail-Versand fehlgeschlagen (TLS)")
        return False, f"Verschlüsselung mit dem Mailserver fehlgeschlagen ({e.reason or e}). Port prüfen: 465 = SSL, 587 = STARTTLS."
    except (OSError, smtplib.SMTPException) as e:
        log.exception("E-Mail-Versand fehlgeschlagen")
        return False, f"Mailserver nicht erreichbar ({type(e).__name__}: {e}). Server/Port prüfen – Oracle Cloud sperrt Port 25, bitte 587 oder 465."
