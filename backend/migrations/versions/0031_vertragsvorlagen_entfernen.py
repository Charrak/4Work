"""Gespeicherte Vertragsvorlagen entfernen: Tabelle, verschlüsselte PDF-Dateien und Verweis an Verträgen.

Die Dateien liegen im Dokumentenordner (DOCUMENTS_DIR). Sie werden erst nach erfolgreichem Umbau gelöscht.
Downgrade stellt nur Tabelle und Spalte wieder her; gelöschte Vorlagen kommen nicht zurück.
"""
import os
from pathlib import Path

import sqlalchemy as sa
from alembic import op

revision = "0031"
down_revision = "0030"
branch_labels = None
depends_on = None


def _docs_dir() -> Path:
    return Path(os.environ.get("DOCUMENTS_DIR", "./documents"))


def upgrade():
    bind = op.get_bind()
    insp = sa.inspect(bind)
    stored = []
    if "contract_templates" in insp.get_table_names():
        stored = [r[0] for r in bind.execute(sa.text(
            "SELECT stored_name FROM contract_templates WHERE stored_name IS NOT NULL")).fetchall()]
    if "contracts" in insp.get_table_names() and "template_id" in {c["name"] for c in insp.get_columns("contracts")}:
        op.drop_column("contracts", "template_id")
    if "contract_templates" in insp.get_table_names():
        op.drop_table("contract_templates")
    # Dateien erst nach dem Umbau entfernen
    for name in stored:
        if name:
            (_docs_dir() / name).unlink(missing_ok=True)


def downgrade():
    op.create_table(
        "contract_templates",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("tenant_id", sa.Integer(), sa.ForeignKey("tenants.id"), nullable=False, index=True),
        sa.Column("name", sa.String(200), nullable=False),
        sa.Column("kind", sa.String(30), nullable=True),
        sa.Column("filename", sa.String(255), nullable=True),
        sa.Column("stored_name", sa.String(64), nullable=True, unique=True),
        sa.Column("size", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("fields", sa.Text(), nullable=False, server_default="[]"),
        sa.Column("text", sa.Text(), nullable=True),
        sa.Column("created_by", sa.Integer(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=True),
        sa.Column("updated_at", sa.DateTime(), nullable=True),
        sa.Column("deleted_at", sa.DateTime(), nullable=True),
    )
    op.add_column("contracts", sa.Column("template_id", sa.Integer(), nullable=True))
