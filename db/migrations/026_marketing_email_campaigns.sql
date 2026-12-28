-- ModuIQ — Migration 026: Marketing Email Campaigns linked to CRM Segments (v2.8 compatible)
-- Enforces FORCE ROW LEVEL SECURITY and least-privilege grants.

SET ROLE moduiq_migrator;
SET search_path = crm, platform, security, extensions, pg_catalog;

CREATE TABLE IF NOT EXISTS crm.email_campaigns (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id       UUID NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
    segment_id      UUID REFERENCES crm.segments(id) ON DELETE SET NULL,
    name            TEXT NOT NULL CHECK (char_length(trim(name)) BETWEEN 1 AND 160),
    subject         TEXT NOT NULL CHECK (char_length(trim(subject)) BETWEEN 1 AND 200),
    preview_text    TEXT NOT NULL DEFAULT '' CHECK (char_length(preview_text) <= 200),
    body_text       TEXT NOT NULL DEFAULT '' CHECK (char_length(body_text) <= 8000),
    status          TEXT NOT NULL DEFAULT 'draft'
        CHECK (status IN ('draft', 'scheduled', 'sent')),
    recipient_count INT NOT NULL DEFAULT 0 CHECK (recipient_count >= 0),
    sent_count      INT NOT NULL DEFAULT 0 CHECK (sent_count >= 0),
    open_count      INT NOT NULL DEFAULT 0 CHECK (open_count >= 0),
    click_count     INT NOT NULL DEFAULT 0 CHECK (click_count >= 0),
    scheduled_at    TIMESTAMPTZ,
    sent_at         TIMESTAMPTZ,
    created_by      UUID REFERENCES platform.users(id) ON DELETE SET NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    deleted_at      TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_crm_email_campaigns_tenant
    ON crm.email_campaigns (tenant_id, status, created_at DESC)
    WHERE deleted_at IS NULL;

DROP TRIGGER IF EXISTS trg_crm_email_campaigns_updated_at ON crm.email_campaigns;
CREATE TRIGGER trg_crm_email_campaigns_updated_at
    BEFORE UPDATE ON crm.email_campaigns
    FOR EACH ROW EXECUTE FUNCTION platform.set_updated_at();

ALTER TABLE crm.email_campaigns ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm.email_campaigns FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS migrator_all ON crm.email_campaigns;
CREATE POLICY migrator_all ON crm.email_campaigns FOR ALL TO moduiq_migrator USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS email_campaigns_runtime_tenant ON crm.email_campaigns;
CREATE POLICY email_campaigns_runtime_tenant ON crm.email_campaigns
    FOR ALL TO moduiq_runtime
    USING (tenant_id = (SELECT security.verified_tenant_id()))
    WITH CHECK (tenant_id = (SELECT security.verified_tenant_id()));

REVOKE ALL ON crm.email_campaigns FROM PUBLIC, moduiq_auth;
GRANT SELECT, INSERT, UPDATE ON crm.email_campaigns TO moduiq_runtime;

RESET ROLE;
