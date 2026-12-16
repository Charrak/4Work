"""Personalfragebogen auf fünf Angaben reduzieren: Vorname, Nachname, E-Mail, Telefon, Personalnummer.

Alle anderen gespeicherten Angaben im Personalfragebogen (und in Einladungen) werden gelöscht.
Die Daten sind verschlüsselt gespeichert; die Umwandlung läuft über den Typ EncryptedText.
Downgrade ist nicht möglich: die gelöschten Angaben kommen nicht zurück.
"""
import json

import sqlalchemy as sa
from alembic import op

from app.enc_types import EncryptedText

revision = "0032"
down_revision = "0031"
branch_labels = None
depends_on = None

KEEP = {"vorname", "nachname", "email_privat", "telefon", "personalnummer"}


def _reduce(bind, table: str, column: str) -> None:
    t = sa.table(table, sa.column("user_id" if table == "personnel_records" else "id", sa.Integer),
                 sa.column(column, EncryptedText))
    key = "user_id" if table == "personnel_records" else "id"
    rows = bind.execute(sa.select(sa.column(key), sa.column(column)).select_from(t)).fetchall()
    for rid, raw in rows:
        if not raw:
            continue
        try:
            data = json.loads(raw)
        except (TypeError, ValueError):
            data = {}
        kept = {k: v for k, v in (data or {}).items() if k in KEEP}
        if kept != data:
            bind.execute(sa.update(t).where(sa.column(key) == rid).values({column: json.dumps(kept, ensure_ascii=False)}))


def upgrade():
    bind = op.get_bind()
    insp = sa.inspect(bind)
    tables = set(insp.get_table_names())
    if "personnel_records" in tables:
        _reduce(bind, "personnel_records", "data")
    if "fragebogen_invites" in tables:
        t = sa.table("fragebogen_invites", sa.column("id", sa.Integer), sa.column("data", EncryptedText))
        rows = bind.execute(sa.select(sa.column("id"), sa.column("data")).select_from(t)).fetchall()
        for rid, raw in rows:
            if not raw:
                continue
            try:
                data = json.loads(raw)
            except (TypeError, ValueError):
                data = {}
            kept = {k: v for k, v in (data or {}).items() if k in KEEP}
            if kept != data:
                bind.execute(sa.update(t).where(sa.column("id") == rid).values({"data": json.dumps(kept, ensure_ascii=False)}))


def downgrade():
    raise NotImplementedError("Die gelöschten Angaben lassen sich nicht wiederherstellen.")
