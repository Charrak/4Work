"""v1.22: Lage der Pause im Dienstplan (Beginn der Pause je Schicht). Idempotent."""
import sqlalchemy as sa
from alembic import op

revision = "0025"
down_revision = "0024"
branch_labels = None
depends_on = None


def upgrade():
    if "break_start" not in {c["name"] for c in sa.inspect(op.get_bind()).get_columns("shifts")}:
        op.add_column("shifts", sa.Column("break_start", sa.DateTime, nullable=True))


def downgrade():
    op.drop_column("shifts", "break_start")
