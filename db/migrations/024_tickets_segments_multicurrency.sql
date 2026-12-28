-- ModuIQ — Migration 024: Support Ticketing, CRM Segments & Multi-Currency (v2.8 compatible)
-- Enforces FORCE ROW LEVEL SECURITY and least-privilege grants.

SET ROLE moduiq_migrator;
SET search_path = crm, platform, security, extensions, pg_catalog;

-- 1. Multi-Currency support on crm.leads (5 Starter currencies: AED, INR, USD, EUR, SAR)
ALTER TABLE crm.leads
    ADD COLUMN IF NOT EXISTS currency TEXT NOT NULL DEFAULT 'AED'
        CHECK (currency IN ('AED', 'INR', 'USD', 'EUR', 'SAR'));

-- 2. Customer Support Tickets
CREATE TABLE IF NOT EXISTS crm.tickets (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id     UUID NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
    lead_id       UUID,
    company_id    UUID,
    ticket_number TEXT NOT NULL CHECK (char_length(trim(ticket_number)) BETWEEN 2 AND 40),
    subject       TEXT NOT NULL CHECK (char_length(trim(subject)) BETWEEN 1 AND 200),
    description   TEXT NOT NULL DEFAULT '' CHECK (char_length(description) <= 4000),
    channel       TEXT NOT NULL DEFAULT 'whatsapp'
        CHECK (channel IN ('whatsapp', 'email', 'phone', 'web_chat', 'manual')),
    priority      TEXT NOT NULL DEFAULT 'medium'
        CHECK (priority IN ('low', 'medium', 'high', 'urgent')),
    status        TEXT NOT NULL DEFAULT 'open'
        CHECK (status IN ('open', 'in_progress', 'waiting', 'resolved', 'closed')),
    assigned_to   UUID REFERENCES platform.users(id) ON DELETE SET NULL,
    due_at        TIMESTAMPTZ,
    resolved_at   TIMESTAMPTZ,
    created_by    UUID REFERENCES platform.users(id) ON DELETE SET NULL,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    deleted_at    TIMESTAMPTZ,
    CONSTRAINT fk_crm_tickets_tenant_lead
        FOREIGN KEY (tenant_id, lead_id)
        REFERENCES crm.leads (tenant_id, id)
        ON DELETE SET NULL (lead_id),
    CONSTRAINT fk_crm_tickets_tenant_company
        FOREIGN KEY (tenant_id, company_id)
        REFERENCES crm.companies (tenant_id, id)
        ON DELETE SET NULL (company_id),
    CONSTRAINT uq_crm_tickets_number UNIQUE (tenant_id, ticket_number)
);

CREATE INDEX IF NOT EXISTS idx_crm_tickets_tenant_status
    ON crm.tickets (tenant_id, status, priority, created_at DESC)
    WHERE deleted_at IS NULL;

DROP TRIGGER IF EXISTS trg_crm_tickets_updated_at ON crm.tickets;
CREATE TRIGGER trg_crm_tickets_updated_at
    BEFORE UPDATE ON crm.tickets
    FOR EACH ROW EXECUTE FUNCTION platform.set_updated_at();

-- 3. Dynamic CRM Segments
CREATE TABLE IF NOT EXISTS crm.segments (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id   UUID NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
    name        TEXT NOT NULL CHECK (char_length(trim(name)) BETWEEN 1 AND 120),
    description TEXT NOT NULL DEFAULT '' CHECK (char_length(description) <= 400),
    filter_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_by  UUID REFERENCES platform.users(id) ON DELETE SET NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    deleted_at  TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_crm_segments_tenant_active
    ON crm.segments (tenant_id, created_at DESC)
    WHERE deleted_at IS NULL;

DROP TRIGGER IF EXISTS trg_crm_segments_updated_at ON crm.segments;
CREATE TRIGGER trg_crm_segments_updated_at
    BEFORE UPDATE ON crm.segments
    FOR EACH ROW EXECUTE FUNCTION platform.set_updated_at();

-- 4. FORCE RLS + Policies
ALTER TABLE crm.tickets ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm.tickets FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS migrator_all ON crm.tickets;
CREATE POLICY migrator_all ON crm.tickets FOR ALL TO moduiq_migrator USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS tickets_runtime_tenant ON crm.tickets;
CREATE POLICY tickets_runtime_tenant ON crm.tickets
    FOR ALL TO moduiq_runtime
    USING (tenant_id = (SELECT security.verified_tenant_id()))
    WITH CHECK (tenant_id = (SELECT security.verified_tenant_id()));

ALTER TABLE crm.segments ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm.segments FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS migrator_all ON crm.segments;
CREATE POLICY migrator_all ON crm.segments FOR ALL TO moduiq_migrator USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS segments_runtime_tenant ON crm.segments;
CREATE POLICY segments_runtime_tenant ON crm.segments
    FOR ALL TO moduiq_runtime
    USING (tenant_id = (SELECT security.verified_tenant_id()))
    WITH CHECK (tenant_id = (SELECT security.verified_tenant_id()));

-- 5. Least-Privilege Grants
REVOKE ALL ON crm.tickets, crm.segments FROM PUBLIC, moduiq_auth;
GRANT SELECT, INSERT, UPDATE ON crm.tickets TO moduiq_runtime;
GRANT SELECT, INSERT, UPDATE ON crm.segments TO moduiq_runtime;

GRANT SELECT (currency) ON crm.leads TO moduiq_runtime, moduiq_worker, moduiq_readonly;
GRANT INSERT (currency) ON crm.leads TO moduiq_runtime;
GRANT UPDATE (currency) ON crm.leads TO moduiq_runtime;

RESET ROLE;
