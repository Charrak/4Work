"""v1.13: Personalfragebogen und Verträge (Inhalte verschlüsselt). Idempotent."""
import sqlalchemy as sa
from alembic import op

revision = "0016"
down_revision = "0015"
branch_labels = None
depends_on = None


def upgrade():
    insp = sa.inspect(op.get_bind())
    tables = set(insp.get_table_names())
    if "personnel_records" not in tables:
        op.create_table(
            "personnel_records",
            sa.Column("user_id", sa.Integer, sa.ForeignKey("users.id"), primary_key=True),
            sa.Column("tenant_id", sa.Integer, sa.ForeignKey("tenants.id"), index=True),
            sa.Column("data", sa.Text, nullable=True),
            sa.Column("updated_at", sa.DateTime),
            sa.Column("updated_by", sa.Integer, sa.ForeignKey("users.id"), nullable=True),
        )
    if "contracts" not in tables:
        op.create_table(
            "contracts",
            sa.Column("id", sa.Integer, primary_key=True),
            sa.Column("tenant_id", sa.Integer, sa.ForeignKey("tenants.id"), index=True),
            sa.Column("user_id", sa.Integer, sa.ForeignKey("users.id"), index=True),
            sa.Column("kind", sa.String(30)),
            sa.Column("status", sa.String(20)),
            sa.Column("start_date", sa.Date),
            sa.Column("end_date", sa.Date, nullable=True),
            sa.Column("terms", sa.Text, nullable=True),
            sa.Column("text", sa.Text, nullable=True),
            sa.Column("signed_at", sa.Date, nullable=True),
            sa.Column("created_by", sa.Integer, sa.ForeignKey("users.id"), nullable=True),
            sa.Column("created_at", sa.DateTime),
            sa.Column("updated_at", sa.DateTime),
        )


def downgrade():
    op.drop_table("contracts")
    op.drop_table("personnel_records")
