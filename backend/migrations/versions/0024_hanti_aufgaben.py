"""v1.21: Hanti informiert und motiviert bei neuen Aufgaben. Idempotent."""
import sqlalchemy as sa
from alembic import op

revision = "0024"
down_revision = "0023"
branch_labels = None
depends_on = None


def upgrade():
    have = {c["name"] for c in sa.inspect(op.get_bind()).get_columns("tasks")}
    if "hanti" not in have:
        op.add_column("tasks", sa.Column("hanti", sa.Boolean, nullable=False, server_default=sa.false()))
    if "hanti_note" not in have:
        op.add_column("tasks", sa.Column("hanti_note", sa.String(300), nullable=False, server_default=""))
    if "hanti_seen_at" not in have:
        op.add_column("tasks", sa.Column("hanti_seen_at", sa.DateTime, nullable=True))


def downgrade():
    for c in ("hanti_seen_at", "hanti_note", "hanti"):
        op.drop_column("tasks", c)
