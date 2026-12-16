"""v1.26: Prüfbericht Teil 2 – Hash-Kette im Protokoll (D3), Datum der arbeitsmedizinischen Untersuchung (§ 6 Abs. 3 ArbZG). Idempotent."""
import sqlalchemy as sa
from alembic import op

revision = "0029"
down_revision = "0028"
branch_labels = None
depends_on = None


def upgrade():
    insp = sa.inspect(op.get_bind())
    audit_cols = {c["name"] for c in insp.get_columns("audit_log")}
    if "prev_hash" not in audit_cols:
        op.add_column("audit_log", sa.Column("prev_hash", sa.String(64), nullable=True))
    if "hash" not in audit_cols:
        op.add_column("audit_log", sa.Column("hash", sa.String(64), nullable=True))
    user_cols = {c["name"] for c in insp.get_columns("users")}
    if "arbeitsmedizin_datum" not in user_cols:
        op.add_column("users", sa.Column("arbeitsmedizin_datum", sa.Date(), nullable=True))


def downgrade():
    op.drop_column("users", "arbeitsmedizin_datum")
    op.drop_column("audit_log", "hash")
    op.drop_column("audit_log", "prev_hash")
