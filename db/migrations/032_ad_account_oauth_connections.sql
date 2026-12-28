-- ModuIQ — Migration 032: 1-Click Authorized Ad Account Connections
-- Stores per-tenant connected status for Meta Ads, Google Ads, TikTok Ads,
-- LinkedIn Ads, and Snapchat Ads with FORCE ROW LEVEL SECURITY.

SET ROLE moduiq_migrator;
SET search_path = crm, platform, security, extensions, pg_catalog;

CREATE TABLE IF NOT EXISTS crm.ad_accounts (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id           UUID NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
    provider            TEXT NOT NULL
        CHECK (provider IN ('meta_ads', 'google_ads', 'tiktok_ads', 'linkedin_ads', 'snapchat_ads')),
    status              TEXT NOT NULL DEFAULT 'disconnected'
        CHECK (status IN ('disconnected', 'connected')),
    connection_mode     TEXT NOT NULL DEFAULT 'sandbox'
        CHECK (connection_mode IN ('oauth_live', 'sandbox')),
    account_label       TEXT NOT NULL DEFAULT '',
    external_account_id TEXT,
    connected_by        UUID REFERENCES platform.users(id) ON DELETE SET NULL,
    connected_at        TIMESTAMPTZ,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (tenant_id, provider)
);

CREATE INDEX IF NOT EXISTS idx_crm_ad_accounts_tenant
    ON crm.ad_accounts (tenant_id, provider);

DROP TRIGGER IF EXISTS trg_crm_ad_accounts_updated_at ON crm.ad_accounts;
CREATE TRIGGER trg_crm_ad_accounts_updated_at
    BEFORE UPDATE ON crm.ad_accounts
    FOR EACH ROW EXECUTE FUNCTION platform.set_updated_at();

ALTER TABLE crm.ad_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm.ad_accounts FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS migrator_all ON crm.ad_accounts;
CREATE POLICY migrator_all ON crm.ad_accounts
    FOR ALL TO moduiq_migrator USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS ad_accounts_runtime_tenant ON crm.ad_accounts;
CREATE POLICY ad_accounts_runtime_tenant ON crm.ad_accounts
    FOR ALL TO moduiq_runtime
    USING (tenant_id = (SELECT security.verified_tenant_id()))
    WITH CHECK (tenant_id = (SELECT security.verified_tenant_id()));

REVOKE ALL ON crm.ad_accounts FROM PUBLIC, moduiq_auth;
GRANT SELECT, INSERT, UPDATE, DELETE ON crm.ad_accounts TO moduiq_runtime;

RESET ROLE;
