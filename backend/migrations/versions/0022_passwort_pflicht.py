"""v1.19: Passwortwechsel nach Erstanmeldung. Idempotent. Bestehende Konten sind nicht betroffen."""
import sqlalchemy as sa
from alembic import op

revision = "0022"
down_revision = "0021"
branch_labels = None
depends_on = None


def upgrade():
    if "must_change_password" not in {c["name"] for c in sa.inspect(op.get_bind()).get_columns("users")}:
        op.add_column("users", sa.Column("must_change_password", sa.Boolean, nullable=False, server_default=sa.false()))


def downgrade():
    op.drop_column("users", "must_change_password")
