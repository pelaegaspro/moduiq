-- ModuIQ — Migration 023: B2B Companies, Transactional Outbox (App Events) & Optimistic Locking
-- Implements Phase 2 & 3 core schema from moduiq_enterprise_architecture.md (v2.8 compatible).

SET ROLE moduiq_migrator;
SET search_path = crm, platform, security, extensions, pg_catalog;

-- 1. B2B Companies Object
CREATE TABLE IF NOT EXISTS crm.companies (
    id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id          UUID NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
    name               TEXT NOT NULL CHECK (char_length(trim(name)) BETWEEN 1 AND 160),
    domain             TEXT CHECK (domain IS NULL OR char_length(domain) <= 160),
    industry           TEXT CHECK (industry IS NULL OR char_length(industry) <= 80),
    country            TEXT NOT NULL DEFAULT 'UAE' CHECK (char_length(country) <= 60),
    phone              TEXT CHECK (phone IS NULL OR char_length(phone) <= 40),
    annual_revenue_aed NUMERIC(19, 2) NOT NULL DEFAULT 0.00 CHECK (annual_revenue_aed >= 0),
    owner_id           UUID REFERENCES platform.users(id) ON DELETE SET NULL,
    custom_data        JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_by         UUID REFERENCES platform.users(id) ON DELETE SET NULL,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    deleted_at         TIMESTAMPTZ,
    CONSTRAINT uq_crm_companies_tenant_id UNIQUE (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_crm_companies_tenant_active
    ON crm.companies (tenant_id, name ASC)
    WHERE deleted_at IS NULL;

DROP TRIGGER IF EXISTS trg_crm_companies_updated_at ON crm.companies;
CREATE TRIGGER trg_crm_companies_updated_at
    BEFORE UPDATE ON crm.companies
    FOR EACH ROW EXECUTE FUNCTION platform.set_updated_at();

-- 2. Link crm.leads to crm.companies + add optimistic locking version column
ALTER TABLE crm.leads
    ADD COLUMN IF NOT EXISTS company_id UUID,
    ADD COLUMN IF NOT EXISTS version INT NOT NULL DEFAULT 1;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'fk_crm_leads_tenant_company'
    ) THEN
        ALTER TABLE crm.leads
            ADD CONSTRAINT fk_crm_leads_tenant_company
            FOREIGN KEY (tenant_id, company_id)
            REFERENCES crm.companies (tenant_id, id)
            ON DELETE SET NULL (company_id);
    END IF;
END $$;

-- 3. Transactional Outbox / App Events
CREATE TABLE IF NOT EXISTS crm.domain_events (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id      UUID NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
    event_type     TEXT NOT NULL CHECK (char_length(trim(event_type)) BETWEEN 2 AND 80),
    aggregate_type TEXT NOT NULL CHECK (char_length(trim(aggregate_type)) BETWEEN 2 AND 60),
    aggregate_id   UUID NOT NULL,
    payload        JSONB NOT NULL DEFAULT '{}'::jsonb,
    status         TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'processed', 'failed')),
    attempts       INT NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    last_error     TEXT,
    available_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    processed_at   TIMESTAMPTZ,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_crm_domain_events_poll
    ON crm.domain_events (status, available_at ASC)
    WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS idx_crm_domain_events_tenant_recent
    ON crm.domain_events (tenant_id, created_at DESC);

-- 4. FORCE RLS + Tenant Policies
ALTER TABLE crm.companies ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm.companies FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS migrator_all ON crm.companies;
CREATE POLICY migrator_all ON crm.companies FOR ALL TO moduiq_migrator USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS companies_runtime_tenant ON crm.companies;
CREATE POLICY companies_runtime_tenant ON crm.companies
    FOR ALL TO moduiq_runtime
    USING (tenant_id = (SELECT security.verified_tenant_id()))
    WITH CHECK (tenant_id = (SELECT security.verified_tenant_id()));

ALTER TABLE crm.domain_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm.domain_events FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS migrator_all ON crm.domain_events;
CREATE POLICY migrator_all ON crm.domain_events FOR ALL TO moduiq_migrator USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS domain_events_runtime_tenant ON crm.domain_events;
CREATE POLICY domain_events_runtime_tenant ON crm.domain_events
    FOR ALL TO moduiq_runtime
    USING (tenant_id = (SELECT security.verified_tenant_id()))
    WITH CHECK (tenant_id = (SELECT security.verified_tenant_id()));

-- 5. Least-Privilege Grants
REVOKE ALL ON crm.companies, crm.domain_events FROM PUBLIC, moduiq_auth;
GRANT SELECT, INSERT, UPDATE ON crm.companies TO moduiq_runtime;
GRANT SELECT, INSERT, UPDATE ON crm.domain_events TO moduiq_runtime;

GRANT SELECT (company_id, version) ON crm.leads TO moduiq_runtime, moduiq_worker, moduiq_readonly;
GRANT INSERT (company_id, version) ON crm.leads TO moduiq_runtime;
GRANT UPDATE (company_id, version) ON crm.leads TO moduiq_runtime;

RESET ROLE;
