"""v1.25: Originalpause bei Korrekturen festhalten (Nachvollziehbarkeit, § 16 Abs. 2 ArbZG). Idempotent."""
import sqlalchemy as sa
from alembic import op

revision = "0028"
down_revision = "0027"
branch_labels = None
depends_on = None


def upgrade():
    if "orig_break_taken_min" not in {c["name"] for c in sa.inspect(op.get_bind()).get_columns("time_entries")}:
        op.add_column("time_entries", sa.Column("orig_break_taken_min", sa.Integer(), nullable=True))


def downgrade():
    op.drop_column("time_entries", "orig_break_taken_min")
