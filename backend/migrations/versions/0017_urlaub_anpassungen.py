"""v1.14: Urlaubskonto-Anpassungen (Übertrag zwischen Mitarbeitern, Gutschrift/Korrektur). Idempotent."""
import sqlalchemy as sa
from alembic import op

revision = "0017"
down_revision = "0016"
branch_labels = None
depends_on = None


def upgrade():
    insp = sa.inspect(op.get_bind())
    if "leave_adjustments" not in set(insp.get_table_names()):
        op.create_table(
            "leave_adjustments",
            sa.Column("id", sa.Integer, primary_key=True),
            sa.Column("tenant_id", sa.Integer, sa.ForeignKey("tenants.id"), index=True),
            sa.Column("user_id", sa.Integer, sa.ForeignKey("users.id"), index=True),
            sa.Column("year", sa.Integer),
            sa.Column("days", sa.Integer),
            sa.Column("partner_id", sa.Integer, sa.ForeignKey("users.id"), nullable=True),
            sa.Column("reason", sa.Text, nullable=True),
            sa.Column("created_by", sa.Integer, sa.ForeignKey("users.id"), nullable=True),
            sa.Column("created_at", sa.DateTime),
        )


def downgrade():
    op.drop_table("leave_adjustments")
