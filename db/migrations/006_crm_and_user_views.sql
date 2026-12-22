-- ModuIQ Phase 1B — CRM Leads, Tasks & JSONB User Views (v2.8 compatible)
-- Run as neondb_owner with -v ON_ERROR_STOP=1 after 000–005.
-- Enforces FORCE RLS, column-level grants, and strict role separation.

CREATE SCHEMA IF NOT EXISTS crm AUTHORIZATION moduiq_migrator;

SET ROLE moduiq_migrator;
SET search_path = crm, platform, application_engine, extensions, pg_catalog;

-- 1. CRM Leads
CREATE TABLE crm.leads (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
    full_name TEXT NOT NULL CHECK (char_length(trim(full_name)) BETWEEN 1 AND 160),
    phone TEXT CHECK (phone IS NULL OR char_length(phone) <= 40),
    email extensions.citext,
    company_name TEXT CHECK (company_name IS NULL OR char_length(company_name) <= 160),
    source TEXT NOT NULL DEFAULT 'whatsapp'
        CHECK (source IN ('whatsapp', 'meta_ads', 'website', 'manual', 'referral')),
    stage TEXT NOT NULL DEFAULT 'new'
        CHECK (stage IN ('new', 'qualified', 'proposal', 'negotiation', 'won', 'lost')),
    position INT NOT NULL DEFAULT 0,
    estimated_value_aed NUMERIC(19, 2) NOT NULL DEFAULT 0.00 CHECK (estimated_value_aed >= 0),
    ai_score SMALLINT CHECK (ai_score IS NULL OR ai_score BETWEEN 0 AND 100),
    assigned_to UUID REFERENCES platform.users(id) ON DELETE SET NULL,
    notes TEXT NOT NULL DEFAULT '',
    activity_log JSONB NOT NULL DEFAULT '[]'::jsonb,
    created_by UUID REFERENCES platform.users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_crm_leads_tenant_id UNIQUE (tenant_id, id)
);

CREATE INDEX idx_crm_leads_tenant_stage_pos
    ON crm.leads (tenant_id, stage, position, created_at DESC);

-- 2. CRM Tasks & Follow-ups
CREATE TABLE crm.tasks (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
    lead_id UUID,
    title TEXT NOT NULL CHECK (char_length(trim(title)) BETWEEN 1 AND 200),
    description TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'open'
        CHECK (status IN ('open', 'in_progress', 'done')),
    priority TEXT NOT NULL DEFAULT 'medium'
        CHECK (priority IN ('low', 'medium', 'high', 'urgent')),
    due_date DATE,
    assigned_to UUID REFERENCES platform.users(id) ON DELETE SET NULL,
    created_by UUID REFERENCES platform.users(id) ON DELETE SET NULL,
    completed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT fk_crm_tasks_tenant_lead
        FOREIGN KEY (tenant_id, lead_id)
        REFERENCES crm.leads (tenant_id, id)
        ON DELETE SET NULL (lead_id)
);

CREATE INDEX idx_crm_tasks_tenant_due
    ON crm.tasks (tenant_id, status, due_date ASC NULLS LAST, created_at DESC);
CREATE INDEX idx_crm_tasks_tenant_lead
    ON crm.tasks (tenant_id, lead_id)
    WHERE lead_id IS NOT NULL;

-- 3. Per-user JSONB Layout Persistence (Kanban stages, dashboard widgets, table columns)
CREATE TABLE application_engine.user_views (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES platform.users(id) ON DELETE CASCADE,
    view_key TEXT NOT NULL CHECK (view_key ~ '^[a-z0-9][a-z0-9_.:-]{1,63}$'),
    layout_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (tenant_id, user_id, view_key)
);

CREATE INDEX idx_user_views_tenant_user
    ON application_engine.user_views (tenant_id, user_id);

-- 4. updated_at Triggers
DROP TRIGGER IF EXISTS trg_crm_leads_updated_at ON crm.leads;
CREATE TRIGGER trg_crm_leads_updated_at
    BEFORE UPDATE ON crm.leads
    FOR EACH ROW EXECUTE FUNCTION platform.set_updated_at();

DROP TRIGGER IF EXISTS trg_crm_tasks_updated_at ON crm.tasks;
CREATE TRIGGER trg_crm_tasks_updated_at
    BEFORE UPDATE ON crm.tasks
    FOR EACH ROW EXECUTE FUNCTION platform.set_updated_at();

DROP TRIGGER IF EXISTS trg_user_views_updated_at ON application_engine.user_views;
CREATE TRIGGER trg_user_views_updated_at
    BEFORE UPDATE ON application_engine.user_views
    FOR EACH ROW EXECUTE FUNCTION platform.set_updated_at();

-- 5. FORCE RLS + Tenant / User Policies
ALTER TABLE crm.leads ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm.leads FORCE ROW LEVEL SECURITY;
CREATE POLICY migrator_all ON crm.leads
    FOR ALL TO moduiq_migrator USING (true) WITH CHECK (true);
CREATE POLICY leads_runtime_tenant_all ON crm.leads
    FOR ALL TO moduiq_runtime
    USING (tenant_id = (SELECT security.verified_tenant_id()))
    WITH CHECK (tenant_id = (SELECT security.verified_tenant_id()));
CREATE POLICY leads_ro_tenant_select ON crm.leads
    FOR SELECT TO moduiq_worker, moduiq_readonly
    USING (tenant_id = (SELECT security.verified_tenant_id()));

ALTER TABLE crm.tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm.tasks FORCE ROW LEVEL SECURITY;
CREATE POLICY migrator_all ON crm.tasks
    FOR ALL TO moduiq_migrator USING (true) WITH CHECK (true);
CREATE POLICY tasks_runtime_tenant_all ON crm.tasks
    FOR ALL TO moduiq_runtime
    USING (tenant_id = (SELECT security.verified_tenant_id()))
    WITH CHECK (tenant_id = (SELECT security.verified_tenant_id()));
CREATE POLICY tasks_ro_tenant_select ON crm.tasks
    FOR SELECT TO moduiq_worker, moduiq_readonly
    USING (tenant_id = (SELECT security.verified_tenant_id()));

ALTER TABLE application_engine.user_views ENABLE ROW LEVEL SECURITY;
ALTER TABLE application_engine.user_views FORCE ROW LEVEL SECURITY;
CREATE POLICY migrator_all ON application_engine.user_views
    FOR ALL TO moduiq_migrator USING (true) WITH CHECK (true);
CREATE POLICY user_views_owner_all ON application_engine.user_views
    FOR ALL TO moduiq_runtime
    USING (
        tenant_id = (SELECT security.verified_tenant_id())
        AND user_id = (SELECT security.verified_user_id())
    )
    WITH CHECK (
        tenant_id = (SELECT security.verified_tenant_id())
        AND user_id = (SELECT security.verified_user_id())
    );

-- 6. ExplicitLeast-Privilege Column-Level Grants (zero access for PUBLIC or moduiq_auth)
REVOKE ALL ON SCHEMA crm FROM PUBLIC, moduiq_auth;
REVOKE ALL ON ALL TABLES IN SCHEMA crm FROM PUBLIC, moduiq_auth;
REVOKE ALL ON application_engine.user_views FROM PUBLIC, moduiq_auth;

GRANT USAGE ON SCHEMA crm TO moduiq_runtime, moduiq_worker, moduiq_readonly;

GRANT SELECT (
    id, tenant_id, full_name, phone, email, company_name, source, stage,
    position, estimated_value_aed, ai_score, assigned_to, notes, activity_log,
    created_by, created_at, updated_at
) ON crm.leads TO moduiq_runtime, moduiq_worker, moduiq_readonly;

GRANT INSERT (
    tenant_id, full_name, phone, email, company_name, source, stage,
    position, estimated_value_aed, ai_score, assigned_to, notes, activity_log,
    created_by
) ON crm.leads TO moduiq_runtime;

GRANT UPDATE (
    full_name, phone, email, company_name, source, stage,
    position, estimated_value_aed, ai_score, assigned_to, notes, activity_log,
    updated_at
) ON crm.leads TO moduiq_runtime;

GRANT DELETE ON crm.leads TO moduiq_runtime;

GRANT SELECT (
    id, tenant_id, lead_id, title, description, status, priority,
    due_date, assigned_to, created_by, completed_at, created_at, updated_at
) ON crm.tasks TO moduiq_runtime, moduiq_worker, moduiq_readonly;

GRANT INSERT (
    tenant_id, lead_id, title, description, status, priority,
    due_date, assigned_to, created_by, completed_at
) ON crm.tasks TO moduiq_runtime;

GRANT UPDATE (
    lead_id, title, description, status, priority,
    due_date, assigned_to, completed_at, updated_at
) ON crm.tasks TO moduiq_runtime;

GRANT DELETE ON crm.tasks TO moduiq_runtime;

GRANT SELECT (id, tenant_id, user_id, view_key, layout_json, updated_at)
    ON application_engine.user_views TO moduiq_runtime;

GRANT INSERT (tenant_id, user_id, view_key, layout_json)
    ON application_engine.user_views TO moduiq_runtime;

GRANT UPDATE (layout_json, updated_at)
    ON application_engine.user_views TO moduiq_runtime;

GRANT DELETE ON application_engine.user_views TO moduiq_runtime;

RESET ROLE;
