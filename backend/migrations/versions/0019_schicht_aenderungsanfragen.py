"""v1.16: Änderungsanfragen an Mitarbeiter für Schichten. Idempotent."""
import sqlalchemy as sa
from alembic import op

revision = "0019"
down_revision = "0018"
branch_labels = None
depends_on = None


def upgrade():
    insp = sa.inspect(op.get_bind())
    if "shift_change_requests" not in set(insp.get_table_names()):
        op.create_table(
            "shift_change_requests",
            sa.Column("id", sa.Integer, primary_key=True),
            sa.Column("tenant_id", sa.Integer, sa.ForeignKey("tenants.id"), index=True),
            sa.Column("shift_id", sa.Integer, sa.ForeignKey("shifts.id"), index=True),
            sa.Column("user_id", sa.Integer, sa.ForeignKey("users.id"), index=True),
            sa.Column("new_start", sa.DateTime),
            sa.Column("new_end", sa.DateTime),
            sa.Column("new_break", sa.Integer),
            sa.Column("message", sa.String(500)),
            sa.Column("status", sa.String(20)),
            sa.Column("answer", sa.String(500)),
            sa.Column("created_by", sa.Integer, sa.ForeignKey("users.id"), nullable=True),
            sa.Column("created_at", sa.DateTime),
            sa.Column("answered_at", sa.DateTime, nullable=True),
        )


def downgrade():
    op.drop_table("shift_change_requests")
