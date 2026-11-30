"""v1.15: Vorgesetzte, Urlaubsantrag liegt bei, Verlauf (Weiterleitung). Idempotent."""
import sqlalchemy as sa
from alembic import op

revision = "0018"
down_revision = "0017"
branch_labels = None
depends_on = None


def upgrade():
    insp = sa.inspect(op.get_bind())
    if "supervisor_id" not in {c["name"] for c in insp.get_columns("users")}:
        op.add_column("users", sa.Column("supervisor_id", sa.Integer, sa.ForeignKey("users.id"), nullable=True))
    if "approver_id" not in {c["name"] for c in insp.get_columns("leave_requests")}:
        op.add_column("leave_requests", sa.Column("approver_id", sa.Integer, sa.ForeignKey("users.id"), nullable=True))
    if "leave_events" not in set(insp.get_table_names()):
        op.create_table(
            "leave_events",
            sa.Column("id", sa.Integer, primary_key=True),
            sa.Column("tenant_id", sa.Integer, sa.ForeignKey("tenants.id"), index=True),
            sa.Column("leave_id", sa.Integer, sa.ForeignKey("leave_requests.id"), index=True),
            sa.Column("action", sa.String(20)),
            sa.Column("actor_id", sa.Integer, sa.ForeignKey("users.id"), nullable=True),
            sa.Column("to_user_id", sa.Integer, sa.ForeignKey("users.id"), nullable=True),
            sa.Column("comment", sa.Text, nullable=True),
            sa.Column("created_at", sa.DateTime),
        )


def downgrade():
    op.drop_table("leave_events")
    op.drop_column("leave_requests", "approver_id")
    op.drop_column("users", "supervisor_id")
