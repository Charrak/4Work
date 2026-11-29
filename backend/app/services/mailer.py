import logging
import smtplib
from email.message import EmailMessage

from ..config import settings

log = logging.getLogger("dienstplan.mail")


def send_mail(to: str, subject: str, body: str) -> bool:
    """Sendet per SMTP. Ohne SMTP-Konfiguration wird nur ein Hinweis ins Server-Log geschrieben."""
    return send_mail_detail(to, subject, body)[0]


def send_mail_detail(to: str, subject: str, body: str) -> tuple[bool, str]:
    """Wie send_mail, liefert aber eine verständliche Fehlermeldung (für „Test-E-Mail senden“)."""
    if not settings.smtp_host:
        log.warning("SMTP nicht konfiguriert – Mail an %s (%s) wurde nicht verschickt", to, subject)
        return False, "E-Mail-Versand ist noch nicht eingerichtet (SMTP_HOST fehlt in der .env auf dem Server)."
    msg = EmailMessage()
    msg["From"], msg["To"], msg["Subject"] = settings.smtp_from, to, subject
    msg.set_content(body)
    try:
        if settings.smtp_port == 465:          # SSL von Anfang an (z. B. IONOS, GoDaddy, Strato)
            with smtplib.SMTP_SSL(settings.smtp_host, 465, timeout=15) as s:
                if settings.smtp_user:
                    s.login(settings.smtp_user, settings.smtp_password)
                s.send_message(msg)
        else:                                   # 587: STARTTLS
            with smtplib.SMTP(settings.smtp_host, settings.smtp_port, timeout=15) as s:
                s.starttls()
                if settings.smtp_user:
                    s.login(settings.smtp_user, settings.smtp_password)
                s.send_message(msg)
        return True, "gesendet"
    except smtplib.SMTPAuthenticationError:
        log.exception("E-Mail-Versand fehlgeschlagen (Anmeldung)")
        return False, "Anmeldung am Mailserver abgelehnt – SMTP_USER/SMTP_PASSWORD prüfen (bei Gmail/Outlook: App-Passwort nötig)."
    except smtplib.SMTPSenderRefused:
        log.exception("E-Mail-Versand fehlgeschlagen (Absender)")
        return False, "Absender abgelehnt – SMTP_FROM muss zur Mail-Adresse des Kontos passen."
    except (OSError, smtplib.SMTPException) as e:
        log.exception("E-Mail-Versand fehlgeschlagen")
        return False, f"Mailserver nicht erreichbar ({type(e).__name__}: {e}). Host/Port prüfen – Oracle Cloud sperrt Port 25, bitte 587 oder 465 nutzen."
