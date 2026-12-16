"""v1.27: Firmenbezogene Sichtbarkeit – Firmendokumente tragen die Lohnfirma (leer = alle Firmen). Idempotent."""
import sqlalchemy as sa
from alembic import op

revision = "0030"
down_revision = "0029"
branch_labels = None
depends_on = None


def upgrade():
    insp = sa.inspect(op.get_bind())
    doc_cols = {c["name"] for c in insp.get_columns("documents")}
    if "firma" not in doc_cols:
        op.add_column("documents", sa.Column("firma", sa.String(20), nullable=True))


def downgrade():
    op.drop_column("documents", "firma")
