-- ModuIQ — Migration 025: Paid Ads Attribution & SEO Suite (v2.8 compatible)
-- Adds crm.ad_campaigns (with real ROAS/CPL calculation) and crm.seo_pages (with server-side SEO scoring).
-- Enforces FORCE ROW LEVEL SECURITY and least-privilege grants.

SET ROLE moduiq_migrator;
SET search_path = crm, platform, security, extensions, pg_catalog;

-- 1. Paid Ads Campaigns
CREATE TABLE IF NOT EXISTS crm.ad_campaigns (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id     UUID NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
    name          TEXT NOT NULL CHECK (char_length(trim(name)) BETWEEN 1 AND 160),
    platform      TEXT NOT NULL DEFAULT 'meta_ads'
        CHECK (platform IN ('meta_ads', 'google_ads', 'tiktok_ads', 'linkedin_ads', 'seo_organic')),
    utm_campaign  TEXT NOT NULL DEFAULT '' CHECK (char_length(utm_campaign) <= 120),
    status        TEXT NOT NULL DEFAULT 'active'
        CHECK (status IN ('draft', 'active', 'paused', 'ended')),
    currency      TEXT NOT NULL DEFAULT 'AED'
        CHECK (currency IN ('AED', 'INR', 'USD', 'EUR', 'SAR')),
    budget_amount NUMERIC(19, 2) NOT NULL DEFAULT 0.00 CHECK (budget_amount >= 0),
    spend_amount  NUMERIC(19, 2) NOT NULL DEFAULT 0.00 CHECK (spend_amount >= 0),
    impressions   BIGINT NOT NULL DEFAULT 0 CHECK (impressions >= 0),
    clicks        BIGINT NOT NULL DEFAULT 0 CHECK (clicks >= 0),
    landing_url   TEXT CHECK (landing_url IS NULL OR char_length(landing_url) <= 400),
    start_date    DATE,
    end_date      DATE,
    created_by    UUID REFERENCES platform.users(id) ON DELETE SET NULL,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    deleted_at    TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_crm_ad_campaigns_tenant
    ON crm.ad_campaigns (tenant_id, status, created_at DESC)
    WHERE deleted_at IS NULL;

DROP TRIGGER IF EXISTS trg_crm_ad_campaigns_updated_at ON crm.ad_campaigns;
CREATE TRIGGER trg_crm_ad_campaigns_updated_at
    BEFORE UPDATE ON crm.ad_campaigns
    FOR EACH ROW EXECUTE FUNCTION platform.set_updated_at();

-- 2. SEO Tracked Pages & Keyword Audit
CREATE TABLE IF NOT EXISTS crm.seo_pages (
    id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id        UUID NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
    url              TEXT NOT NULL CHECK (char_length(trim(url)) BETWEEN 1 AND 400),
    title            TEXT NOT NULL DEFAULT '' CHECK (char_length(title) <= 200),
    meta_description TEXT NOT NULL DEFAULT '' CHECK (char_length(meta_description) <= 400),
    primary_keyword  TEXT NOT NULL DEFAULT '' CHECK (char_length(primary_keyword) <= 120),
    current_rank     INT CHECK (current_rank IS NULL OR (current_rank >= 1 AND current_rank <= 500)),
    target_rank      INT CHECK (target_rank IS NULL OR (target_rank >= 1 AND target_rank <= 100)),
    monthly_traffic  INT NOT NULL DEFAULT 0 CHECK (monthly_traffic >= 0),
    seo_score        SMALLINT NOT NULL DEFAULT 0 CHECK (seo_score BETWEEN 0 AND 100),
    indexed          BOOLEAN NOT NULL DEFAULT TRUE,
    status           TEXT NOT NULL DEFAULT 'needs_work'
        CHECK (status IN ('optimized', 'needs_work', 'draft')),
    audit_issues     JSONB NOT NULL DEFAULT '[]'::jsonb,
    created_by       UUID REFERENCES platform.users(id) ON DELETE SET NULL,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    deleted_at       TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_crm_seo_pages_tenant
    ON crm.seo_pages (tenant_id, seo_score ASC, created_at DESC)
    WHERE deleted_at IS NULL;

DROP TRIGGER IF EXISTS trg_crm_seo_pages_updated_at ON crm.seo_pages;
CREATE TRIGGER trg_crm_seo_pages_updated_at
    BEFORE UPDATE ON crm.seo_pages
    FOR EACH ROW EXECUTE FUNCTION platform.set_updated_at();

-- 3. FORCE RLS + Policies
ALTER TABLE crm.ad_campaigns ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm.ad_campaigns FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS migrator_all ON crm.ad_campaigns;
CREATE POLICY migrator_all ON crm.ad_campaigns FOR ALL TO moduiq_migrator USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS ad_campaigns_runtime_tenant ON crm.ad_campaigns;
CREATE POLICY ad_campaigns_runtime_tenant ON crm.ad_campaigns
    FOR ALL TO moduiq_runtime
    USING (tenant_id = (SELECT security.verified_tenant_id()))
    WITH CHECK (tenant_id = (SELECT security.verified_tenant_id()));

ALTER TABLE crm.seo_pages ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm.seo_pages FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS migrator_all ON crm.seo_pages;
CREATE POLICY migrator_all ON crm.seo_pages FOR ALL TO moduiq_migrator USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS seo_pages_runtime_tenant ON crm.seo_pages;
CREATE POLICY seo_pages_runtime_tenant ON crm.seo_pages
    FOR ALL TO moduiq_runtime
    USING (tenant_id = (SELECT security.verified_tenant_id()))
    WITH CHECK (tenant_id = (SELECT security.verified_tenant_id()));

-- 4. Least-Privilege Grants
REVOKE ALL ON crm.ad_campaigns, crm.seo_pages FROM PUBLIC, moduiq_auth;
GRANT SELECT, INSERT, UPDATE ON crm.ad_campaigns, crm.seo_pages TO moduiq_runtime;

RESET ROLE;
