"""v1.18: Rechte pro Person, NFC-Bänder, Studio-Terminals. Idempotent."""
import sqlalchemy as sa
from alembic import op

revision = "0021"
down_revision = "0020"
branch_labels = None
depends_on = None


def upgrade():
    tables = set(sa.inspect(op.get_bind()).get_table_names())
    if "user_permissions" not in tables:
        op.create_table(
            "user_permissions",
            sa.Column("user_id", sa.Integer, sa.ForeignKey("users.id"), primary_key=True),
            sa.Column("permission", sa.String(60), primary_key=True),
            sa.Column("tenant_id", sa.Integer, sa.ForeignKey("tenants.id"), index=True),
            sa.Column("allow", sa.Boolean, nullable=False, server_default=sa.true()),
        )
    if "nfc_tags" not in tables:
        op.create_table(
            "nfc_tags",
            sa.Column("id", sa.Integer, primary_key=True),
            sa.Column("tenant_id", sa.Integer, sa.ForeignKey("tenants.id"), index=True),
            sa.Column("user_id", sa.Integer, sa.ForeignKey("users.id"), index=True),
            sa.Column("uid_hash", sa.String(64)),
            sa.Column("label", sa.String(80)),
            sa.Column("active", sa.Boolean, nullable=False, server_default=sa.true()),
            sa.Column("created_at", sa.DateTime),
            sa.Column("last_used", sa.DateTime, nullable=True),
            sa.UniqueConstraint("tenant_id", "uid_hash"),
        )
    if "terminals" not in tables:
        op.create_table(
            "terminals",
            sa.Column("id", sa.Integer, primary_key=True),
            sa.Column("tenant_id", sa.Integer, sa.ForeignKey("tenants.id"), index=True),
            sa.Column("name", sa.String(80)),
            sa.Column("token_hash", sa.String(64), unique=True),
            sa.Column("active", sa.Boolean, nullable=False, server_default=sa.true()),
            sa.Column("created_by", sa.Integer, sa.ForeignKey("users.id"), nullable=True),
            sa.Column("created_at", sa.DateTime),
            sa.Column("last_seen", sa.DateTime, nullable=True),
        )


def downgrade():
    op.drop_table("terminals")
    op.drop_table("nfc_tags")
    op.drop_table("user_permissions")
