"""v1.24: Anfragen an Aushilfen bei kurzfristigem Abruf (§ 12 Abs. 3 TzBfG) – Art der Schicht-Anfrage. Idempotent."""
import sqlalchemy as sa
from alembic import op

revision = "0027"
down_revision = "0026"
branch_labels = None
depends_on = None


def upgrade():
    if "kind" not in {c["name"] for c in sa.inspect(op.get_bind()).get_columns("shift_change_requests")}:
        op.add_column("shift_change_requests",
                      sa.Column("kind", sa.String(20), nullable=False, server_default="aenderung"))


def downgrade():
    op.drop_column("shift_change_requests", "kind")
