"""v1.20: Personalfragebogen per E-Mail-Link (verschlüsselt). Idempotent."""
import sqlalchemy as sa
from alembic import op

revision = "0023"
down_revision = "0022"
branch_labels = None
depends_on = None


def upgrade():
    if "fragebogen_invites" not in set(sa.inspect(op.get_bind()).get_table_names()):
        op.create_table(
            "fragebogen_invites",
            sa.Column("id", sa.Integer, primary_key=True),
            sa.Column("tenant_id", sa.Integer, sa.ForeignKey("tenants.id"), index=True),
            sa.Column("user_id", sa.Integer, sa.ForeignKey("users.id"), nullable=True),
            sa.Column("name", sa.Text),
            sa.Column("email", sa.Text),
            sa.Column("token_hash", sa.String(64), unique=True),
            sa.Column("status", sa.String(20)),
            sa.Column("data", sa.Text),
            sa.Column("created_by", sa.Integer, sa.ForeignKey("users.id"), nullable=True),
            sa.Column("created_at", sa.DateTime),
            sa.Column("expires_at", sa.DateTime),
            sa.Column("submitted_at", sa.DateTime, nullable=True),
        )


def downgrade():
    op.drop_table("fragebogen_invites")
