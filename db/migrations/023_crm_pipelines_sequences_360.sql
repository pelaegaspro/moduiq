-- ModuIQ — Migration 023: Multi-Pipeline Deals, 360° Timeline & Sequences (v2.8 compatible)
-- 1. Multi-Pipeline Deals & Stage Probabilities (crm.pipelines, crm.pipeline_stages)
-- 2. Contact 360° Multi-Channel Activity Log (crm.lead_activities)
-- 3. Email & WhatsApp Follow-Up Sequences (crm.sequences, crm.sequence_steps, crm.sequence_enrollments)
-- 4. Lead Scoring Breakdown & Deal Close/Loss Tracking on crm.leads
-- Enforces FORCE ROW LEVEL SECURITY, column-level grants, and strict role separation.

SET ROLE moduiq_migrator;
SET search_path = crm, platform, security, extensions, pg_catalog;

-- 1. Multi-Pipeline Definitions
CREATE TABLE IF NOT EXISTS crm.pipelines (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id   UUID NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
    name        TEXT NOT NULL CHECK (char_length(trim(name)) BETWEEN 1 AND 80),
    description TEXT NOT NULL DEFAULT '' CHECK (char_length(description) <= 300),
    is_default  BOOLEAN NOT NULL DEFAULT FALSE,
    created_by  UUID REFERENCES platform.users(id) ON DELETE SET NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    deleted_at  TIMESTAMPTZ,
    CONSTRAINT uq_crm_pipelines_tenant_id UNIQUE (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_crm_pipelines_tenant_active
    ON crm.pipelines (tenant_id, is_default DESC, created_at ASC)
    WHERE deleted_at IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_crm_pipelines_one_default
    ON crm.pipelines (tenant_id)
    WHERE is_default = TRUE AND deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_crm_leads_ext_id
    ON crm.leads (tenant_id, (custom_data->>'external_id'))
    WHERE deleted_at IS NULL AND custom_data ? 'external_id';

-- 2. Pipeline Stages (with win probability 0-100 for weighted forecasting)
CREATE TABLE IF NOT EXISTS crm.pipeline_stages (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id   UUID NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
    pipeline_id UUID NOT NULL,
    key         TEXT NOT NULL CHECK (key ~ '^[a-z0-9][a-z0-9_-]{0,48}$'),
    label       TEXT NOT NULL CHECK (char_length(trim(label)) BETWEEN 1 AND 60),
    color       TEXT NOT NULL DEFAULT '#6366f1' CHECK (color ~ '^#[0-9a-fA-F]{6}$'),
    probability SMALLINT NOT NULL DEFAULT 20 CHECK (probability BETWEEN 0 AND 100),
    position    INT NOT NULL DEFAULT 0,
    is_won      BOOLEAN NOT NULL DEFAULT FALSE,
    is_lost     BOOLEAN NOT NULL DEFAULT FALSE,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT fk_pipeline_stages_pipeline
        FOREIGN KEY (tenant_id, pipeline_id)
        REFERENCES crm.pipelines (tenant_id, id)
        ON DELETE CASCADE,
    CONSTRAINT uq_pipeline_stage_key UNIQUE (pipeline_id, key),
    CONSTRAINT uq_pipeline_stages_tenant_id UNIQUE (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_crm_pipeline_stages_order
    ON crm.pipeline_stages (tenant_id, pipeline_id, position ASC);

-- 3. Extend crm.leads for Multi-Pipeline, Deal Forecasting & Scoring Breakdown
ALTER TABLE crm.leads
    ADD COLUMN IF NOT EXISTS pipeline_id UUID,
    ADD COLUMN IF NOT EXISTS stage_id UUID,
    ADD COLUMN IF NOT EXISTS expected_close_date DATE,
    ADD COLUMN IF NOT EXISTS lost_reason TEXT CHECK (lost_reason IS NULL OR char_length(lost_reason) <= 300),
    ADD COLUMN IF NOT EXISTS score_breakdown JSONB NOT NULL DEFAULT '{}'::jsonb,
    ADD COLUMN IF NOT EXISTS last_contacted_at TIMESTAMPTZ;

-- 4. Contact 360° Multi-Channel Activity Timeline
CREATE TABLE IF NOT EXISTS crm.lead_activities (
    id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id        UUID NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
    lead_id          UUID NOT NULL,
    kind             TEXT NOT NULL CHECK (kind IN ('note', 'call', 'email', 'meeting', 'whatsapp', 'stage_change', 'sequence', 'system')),
    subject          TEXT NOT NULL DEFAULT '' CHECK (char_length(subject) <= 200),
    body             TEXT NOT NULL DEFAULT '' CHECK (char_length(body) <= 5000),
    outcome          TEXT CHECK (outcome IS NULL OR char_length(outcome) <= 80),
    duration_minutes INT CHECK (duration_minutes IS NULL OR (duration_minutes >= 0 AND duration_minutes <= 1440)),
    metadata         JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_by       UUID REFERENCES platform.users(id) ON DELETE SET NULL,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    deleted_at       TIMESTAMPTZ,
    CONSTRAINT fk_lead_activities_lead
        FOREIGN KEY (tenant_id, lead_id)
        REFERENCES crm.leads (tenant_id, id)
        ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_crm_lead_activities_lead
    ON crm.lead_activities (tenant_id, lead_id, created_at DESC)
    WHERE deleted_at IS NULL;

-- 5. Email & WhatsApp Follow-Up Sequences
CREATE TABLE IF NOT EXISTS crm.sequences (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id   UUID NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
    name        TEXT NOT NULL CHECK (char_length(trim(name)) BETWEEN 1 AND 120),
    description TEXT NOT NULL DEFAULT '' CHECK (char_length(description) <= 500),
    channel     TEXT NOT NULL DEFAULT 'mixed' CHECK (channel IN ('email', 'whatsapp', 'mixed')),
    is_active   BOOLEAN NOT NULL DEFAULT TRUE,
    created_by  UUID REFERENCES platform.users(id) ON DELETE SET NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    deleted_at  TIMESTAMPTZ,
    CONSTRAINT uq_crm_sequences_tenant_id UNIQUE (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_crm_sequences_tenant_active
    ON crm.sequences (tenant_id, is_active DESC, created_at DESC)
    WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS crm.sequence_steps (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id     UUID NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
    sequence_id   UUID NOT NULL,
    step_order    INT NOT NULL DEFAULT 1 CHECK (step_order >= 1 AND step_order <= 50),
    delay_days    INT NOT NULL DEFAULT 0 CHECK (delay_days >= 0 AND delay_days <= 365),
    channel       TEXT NOT NULL DEFAULT 'email' CHECK (channel IN ('email', 'whatsapp', 'task')),
    subject       TEXT NOT NULL DEFAULT '' CHECK (char_length(subject) <= 200),
    body_template TEXT NOT NULL DEFAULT '' CHECK (char_length(body_template) <= 4000),
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT fk_sequence_steps_seq
        FOREIGN KEY (tenant_id, sequence_id)
        REFERENCES crm.sequences (tenant_id, id)
        ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_crm_sequence_steps_order
    ON crm.sequence_steps (tenant_id, sequence_id, step_order ASC);

CREATE TABLE IF NOT EXISTS crm.sequence_enrollments (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id    UUID NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
    sequence_id  UUID NOT NULL,
    lead_id      UUID NOT NULL,
    status       TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'completed', 'unenrolled')),
    current_step INT NOT NULL DEFAULT 1 CHECK (current_step >= 1),
    next_run_at  TIMESTAMPTZ,
    enrolled_by  UUID REFERENCES platform.users(id) ON DELETE SET NULL,
    enrolled_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    completed_at TIMESTAMPTZ,
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT fk_enrollments_seq
        FOREIGN KEY (tenant_id, sequence_id)
        REFERENCES crm.sequences (tenant_id, id)
        ON DELETE CASCADE,
    CONSTRAINT fk_enrollments_lead
        FOREIGN KEY (tenant_id, lead_id)
        REFERENCES crm.leads (tenant_id, id)
        ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_crm_sequence_enrollments_lead
    ON crm.sequence_enrollments (tenant_id, lead_id, status);
CREATE INDEX IF NOT EXISTS idx_crm_sequence_enrollments_seq
    ON crm.sequence_enrollments (tenant_id, sequence_id, status);

-- 6. updated_at Triggers
DROP TRIGGER IF EXISTS trg_crm_pipelines_updated_at ON crm.pipelines;
CREATE TRIGGER trg_crm_pipelines_updated_at
    BEFORE UPDATE ON crm.pipelines
    FOR EACH ROW EXECUTE FUNCTION platform.set_updated_at();

DROP TRIGGER IF EXISTS trg_crm_pipeline_stages_updated_at ON crm.pipeline_stages;
CREATE TRIGGER trg_crm_pipeline_stages_updated_at
    BEFORE UPDATE ON crm.pipeline_stages
    FOR EACH ROW EXECUTE FUNCTION platform.set_updated_at();

DROP TRIGGER IF EXISTS trg_crm_sequences_updated_at ON crm.sequences;
CREATE TRIGGER trg_crm_sequences_updated_at
    BEFORE UPDATE ON crm.sequences
    FOR EACH ROW EXECUTE FUNCTION platform.set_updated_at();

DROP TRIGGER IF EXISTS trg_crm_sequence_steps_updated_at ON crm.sequence_steps;
CREATE TRIGGER trg_crm_sequence_steps_updated_at
    BEFORE UPDATE ON crm.sequence_steps
    FOR EACH ROW EXECUTE FUNCTION platform.set_updated_at();

DROP TRIGGER IF EXISTS trg_crm_sequence_enrollments_updated_at ON crm.sequence_enrollments;
CREATE TRIGGER trg_crm_sequence_enrollments_updated_at
    BEFORE UPDATE ON crm.sequence_enrollments
    FOR EACH ROW EXECUTE FUNCTION platform.set_updated_at();

-- 7. FORCE RLS + Tenant Policies
ALTER TABLE crm.pipelines ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm.pipelines FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS migrator_all ON crm.pipelines;
CREATE POLICY migrator_all ON crm.pipelines FOR ALL TO moduiq_migrator USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS pipelines_runtime_tenant ON crm.pipelines;
CREATE POLICY pipelines_runtime_tenant ON crm.pipelines
    FOR ALL TO moduiq_runtime
    USING (tenant_id = (SELECT security.verified_tenant_id()))
    WITH CHECK (tenant_id = (SELECT security.verified_tenant_id()));

ALTER TABLE crm.pipeline_stages ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm.pipeline_stages FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS migrator_all ON crm.pipeline_stages;
CREATE POLICY migrator_all ON crm.pipeline_stages FOR ALL TO moduiq_migrator USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS pipeline_stages_runtime_tenant ON crm.pipeline_stages;
CREATE POLICY pipeline_stages_runtime_tenant ON crm.pipeline_stages
    FOR ALL TO moduiq_runtime
    USING (tenant_id = (SELECT security.verified_tenant_id()))
    WITH CHECK (tenant_id = (SELECT security.verified_tenant_id()));

ALTER TABLE crm.lead_activities ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm.lead_activities FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS migrator_all ON crm.lead_activities;
CREATE POLICY migrator_all ON crm.lead_activities FOR ALL TO moduiq_migrator USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS lead_activities_runtime_tenant ON crm.lead_activities;
CREATE POLICY lead_activities_runtime_tenant ON crm.lead_activities
    FOR ALL TO moduiq_runtime
    USING (tenant_id = (SELECT security.verified_tenant_id()))
    WITH CHECK (tenant_id = (SELECT security.verified_tenant_id()));

ALTER TABLE crm.sequences ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm.sequences FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS migrator_all ON crm.sequences;
CREATE POLICY migrator_all ON crm.sequences FOR ALL TO moduiq_migrator USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS sequences_runtime_tenant ON crm.sequences;
CREATE POLICY sequences_runtime_tenant ON crm.sequences
    FOR ALL TO moduiq_runtime
    USING (tenant_id = (SELECT security.verified_tenant_id()))
    WITH CHECK (tenant_id = (SELECT security.verified_tenant_id()));

ALTER TABLE crm.sequence_steps ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm.sequence_steps FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS migrator_all ON crm.sequence_steps;
CREATE POLICY migrator_all ON crm.sequence_steps FOR ALL TO moduiq_migrator USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS sequence_steps_runtime_tenant ON crm.sequence_steps;
CREATE POLICY sequence_steps_runtime_tenant ON crm.sequence_steps
    FOR ALL TO moduiq_runtime
    USING (tenant_id = (SELECT security.verified_tenant_id()))
    WITH CHECK (tenant_id = (SELECT security.verified_tenant_id()));

ALTER TABLE crm.sequence_enrollments ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm.sequence_enrollments FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS migrator_all ON crm.sequence_enrollments;
CREATE POLICY migrator_all ON crm.sequence_enrollments FOR ALL TO moduiq_migrator USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS sequence_enrollments_runtime_tenant ON crm.sequence_enrollments;
CREATE POLICY sequence_enrollments_runtime_tenant ON crm.sequence_enrollments
    FOR ALL TO moduiq_runtime
    USING (tenant_id = (SELECT security.verified_tenant_id()))
    WITH CHECK (tenant_id = (SELECT security.verified_tenant_id()));

-- 8. Least-Privilege Grants (zero access for PUBLIC or moduiq_auth)
REVOKE ALL ON crm.pipelines, crm.pipeline_stages, crm.lead_activities, crm.sequences, crm.sequence_steps, crm.sequence_enrollments FROM PUBLIC, moduiq_auth;

GRANT SELECT, INSERT, UPDATE ON crm.pipelines TO moduiq_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON crm.pipeline_stages TO moduiq_runtime;
GRANT SELECT, INSERT, UPDATE ON crm.lead_activities TO moduiq_runtime;
GRANT SELECT, INSERT, UPDATE ON crm.sequences TO moduiq_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON crm.sequence_steps TO moduiq_runtime;
GRANT SELECT, INSERT, UPDATE ON crm.sequence_enrollments TO moduiq_runtime;

GRANT SELECT (pipeline_id, stage_id, expected_close_date, lost_reason, score_breakdown, last_contacted_at)
    ON crm.leads TO moduiq_runtime, moduiq_worker, moduiq_readonly;
GRANT INSERT (pipeline_id, stage_id, expected_close_date, lost_reason, score_breakdown, last_contacted_at)
    ON crm.leads TO moduiq_runtime;
GRANT UPDATE (pipeline_id, stage_id, expected_close_date, lost_reason, score_breakdown, last_contacted_at)
    ON crm.leads TO moduiq_runtime;

RESET ROLE;

-- 9. Extend CRM audit allowlist for pipelines, activities, sequences & enrollments
SET ROLE moduiq_security_definer;

CREATE OR REPLACE FUNCTION security.write_crm_audit(
    p_action TEXT,
    p_resource_type TEXT,
    p_resource_id TEXT,
    p_diff_json JSONB DEFAULT '{}'::jsonb,
    p_reason TEXT DEFAULT NULL
)
RETURNS BIGINT
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, platform, security, extensions, pg_temp AS $$
DECLARE
    v_tid UUID := security.verified_tenant_id();
    v_uid UUID := security.verified_user_id();
    v_actor_type TEXT := COALESCE(NULLIF(current_setting('app.actor_type', true), ''), 'human');
    v_mcp_client_id TEXT := NULLIF(current_setting('app.mcp_client_id', true), '');
    v_id BIGINT;
BEGIN
    IF v_tid IS NULL OR v_uid IS NULL THEN
        RAISE EXCEPTION 'Unauthorized: invalid context';
    END IF;
    IF p_action !~ '^((lead|task|module_record|quotation|document|pipeline|activity|sequence|enrollment)\.(create|update|soft_delete|restore|score)|pending_action\.(create|approve|reject))$' THEN
        RAISE EXCEPTION 'Forbidden: disallowed CRM audit action %', p_action;
    END IF;
    IF v_actor_type NOT IN ('human', 'ai_agent', 'mcp_client', 'worker', 'system') THEN
        v_actor_type := 'human';
    END IF;

    INSERT INTO platform.audit_logs (
        tenant_id, actor_user_id, actor_type, mcp_client_id,
        action, resource_type, resource_id, diff_json, reason
    )
    VALUES (
        v_tid, v_uid, v_actor_type, v_mcp_client_id,
        p_action, p_resource_type, p_resource_id,
        COALESCE(p_diff_json, '{}'::jsonb),
        left(p_reason, 300)
    )
    RETURNING id INTO v_id;
    RETURN v_id;
END; $$;

RESET ROLE;
