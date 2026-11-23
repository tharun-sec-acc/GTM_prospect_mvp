"""Add company_domains table and autonomous domain discovery fields to leads

Revision ID: b14dfc0ad980
Revises: a23dfc0ad970
Create Date: 2026-11-23 03:00:00.000000

"""
from alembic import op
import sqlalchemy as sa


revision = "b14dfc0ad980"
down_revision = "a23dfc0ad970"
branch_labels = None
depends_on = None


def upgrade():
    # 1. Add autonomous domain discovery & research tracking columns to leads
    with op.batch_alter_table("leads", schema=None) as batch_op:
        batch_op.add_column(sa.Column("domain_discovery_status", sa.String(length=32), nullable=False, server_default="not_started"))
        batch_op.add_column(sa.Column("domain_confidence_score", sa.Float(), nullable=True))
        batch_op.add_column(sa.Column("domain_source", sa.String(length=80), nullable=True))
        batch_op.add_column(sa.Column("domain_discovered_at", sa.DateTime(timezone=True), nullable=True))
        batch_op.add_column(sa.Column("research_status", sa.String(length=32), nullable=False, server_default="idle"))
        batch_op.add_column(sa.Column("research_job_id", sa.String(length=36), nullable=True))
        batch_op.add_column(sa.Column("last_researched_at", sa.DateTime(timezone=True), nullable=True))
        batch_op.add_column(sa.Column("research_error", sa.Text(), nullable=True))

    # 2. Create company_domains table
    op.create_table(
        "company_domains",
        sa.Column("id", sa.String(length=36), primary_key=True),
        sa.Column("lead_id", sa.String(length=36), sa.ForeignKey("leads.id", ondelete="CASCADE"), nullable=False, index=True),
        sa.Column("company_research_profile_id", sa.String(length=36), nullable=True, index=True),
        sa.Column("domain", sa.String(length=253), nullable=False),
        sa.Column("normalized_domain", sa.String(length=253), nullable=False, index=True),
        sa.Column("relationship_type", sa.String(length=50), nullable=False, server_default="primary_corporate"),
        sa.Column("associated_brand_or_unit", sa.String(length=500), nullable=True),
        sa.Column("verification_status", sa.String(length=32), nullable=False, server_default="pending_review"),
        sa.Column("confidence_score", sa.Float(), nullable=False, server_default="0.0"),
        sa.Column("discovery_source", sa.String(length=80), nullable=False, server_default="autonomous_discovery"),
        sa.Column("supporting_evidence", sa.JSON(), nullable=False, server_default="{}"),
        sa.Column("research_status", sa.String(length=32), nullable=False, server_default="unresearched"),
        sa.Column("last_researched_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("research_job_id", sa.String(length=36), nullable=True),
        sa.Column("is_primary", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("is_excluded", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.UniqueConstraint("lead_id", "normalized_domain", name="uq_lead_normalized_domain"),
    )
    op.create_index("ix_company_domains_lead_rel", "company_domains", ["lead_id", "relationship_type"])


def downgrade():
    op.drop_index("ix_company_domains_lead_rel", table_name="company_domains")
    op.drop_table("company_domains")
    with op.batch_alter_table("leads", schema=None) as batch_op:
        batch_op.drop_column("research_error")
        batch_op.drop_column("last_researched_at")
        batch_op.drop_column("research_job_id")
        batch_op.drop_column("research_status")
        batch_op.drop_column("domain_discovered_at")
        batch_op.drop_column("domain_source")
        batch_op.drop_column("domain_confidence_score")
        batch_op.drop_column("domain_discovery_status")
