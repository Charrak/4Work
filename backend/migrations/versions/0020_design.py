"""v1.17: Expert-Design pro Person. Idempotent."""
import sqlalchemy as sa
from alembic import op

revision = "0020"
down_revision = "0019"
branch_labels = None
depends_on = None


def upgrade():
    insp = sa.inspect(op.get_bind())
    if "design" not in {c["name"] for c in insp.get_columns("users")}:
        op.add_column("users", sa.Column("design", sa.Text, nullable=True))


def downgrade():
    op.drop_column("users", "design")
