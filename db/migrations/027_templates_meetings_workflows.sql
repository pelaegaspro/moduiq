-- ModuIQ — Migration 027: Message Templates/Snippets, Meeting Scheduler & Workflows (v2.8 compatible)
-- Enforces FORCE ROW LEVEL SECURITY and least-privilege grants.

SET ROLE moduiq_migrator;
SET search_path = crm, platform, security, extensions, pg_catalog;

-- 1. Message Templates & Snippets
CREATE TABLE IF NOT EXISTS crm.message_templates (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id  UUID NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
    title      TEXT NOT NULL CHECK (char_length(trim(title)) BETWEEN 1 AND 120),
    shortcut   TEXT NOT NULL DEFAULT '' CHECK (char_length(shortcut) <= 40),
    channel    TEXT NOT NULL DEFAULT 'whatsapp'
        CHECK (channel IN ('whatsapp', 'email', 'call_script', 'snippet')),
    subject    TEXT NOT NULL DEFAULT '' CHECK (char_length(subject) <= 200),
    body       TEXT NOT NULL CHECK (char_length(trim(body)) BETWEEN 1 AND 4000),
    usage_count INT NOT NULL DEFAULT 0 CHECK (usage_count >= 0),
    created_by UUID REFERENCES platform.users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    deleted_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_crm_templates_tenant
    ON crm.message_templates (tenant_id, channel, created_at DESC)
    WHERE deleted_at IS NULL;

DROP TRIGGER IF EXISTS trg_crm_templates_updated_at ON crm.message_templates;
CREATE TRIGGER trg_crm_templates_updated_at
    BEFORE UPDATE ON crm.message_templates
    FOR EACH ROW EXECUTE FUNCTION platform.set_updated_at();

-- 2. Meeting Scheduler Links & Bookings
CREATE TABLE IF NOT EXISTS crm.meeting_links (
    id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id        UUID NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
    owner_id         UUID REFERENCES platform.users(id) ON DELETE SET NULL,
    slug             TEXT NOT NULL CHECK (slug ~ '^[a-z0-9][a-z0-9_-]{1,63}$'),
    title            TEXT NOT NULL CHECK (char_length(trim(title)) BETWEEN 1 AND 120),
    duration_minutes INT NOT NULL DEFAULT 30 CHECK (duration_minutes BETWEEN 10 AND 240),
    location_type    TEXT NOT NULL DEFAULT 'video'
        CHECK (location_type IN ('video', 'phone', 'in_person')),
    is_active        BOOLEAN NOT NULL DEFAULT TRUE,
    bookings_count   INT NOT NULL DEFAULT 0 CHECK (bookings_count >= 0),
    created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    deleted_at       TIMESTAMPTZ,
    CONSTRAINT uq_crm_meeting_slug UNIQUE (tenant_id, slug)
);

CREATE INDEX IF NOT EXISTS idx_crm_meeting_links_tenant
    ON crm.meeting_links (tenant_id, is_active DESC, created_at DESC)
    WHERE deleted_at IS NULL;

DROP TRIGGER IF EXISTS trg_crm_meeting_links_updated_at ON crm.meeting_links;
CREATE TRIGGER trg_crm_meeting_links_updated_at
    BEFORE UPDATE ON crm.meeting_links
    FOR EACH ROW EXECUTE FUNCTION platform.set_updated_at();

-- 3. Visual Workflows (IF Trigger -> THEN Action on crm.domain_events)
CREATE TABLE IF NOT EXISTS crm.workflows (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id     UUID NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
    name          TEXT NOT NULL CHECK (char_length(trim(name)) BETWEEN 1 AND 140),
    description   TEXT NOT NULL DEFAULT '' CHECK (char_length(description) <= 400),
    trigger_event TEXT NOT NULL CHECK (char_length(trim(trigger_event)) BETWEEN 2 AND 80),
    action_type   TEXT NOT NULL
        CHECK (action_type IN ('create_task', 'create_ticket', 'log_activity')),
    action_config JSONB NOT NULL DEFAULT '{}'::jsonb,
    is_active     BOOLEAN NOT NULL DEFAULT TRUE,
    run_count     INT NOT NULL DEFAULT 0 CHECK (run_count >= 0),
    last_run_at   TIMESTAMPTZ,
    created_by    UUID REFERENCES platform.users(id) ON DELETE SET NULL,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    deleted_at    TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_crm_workflows_tenant_trigger
    ON crm.workflows (tenant_id, trigger_event, is_active)
    WHERE deleted_at IS NULL;

DROP TRIGGER IF EXISTS trg_crm_workflows_updated_at ON crm.workflows;
CREATE TRIGGER trg_crm_workflows_updated_at
    BEFORE UPDATE ON crm.workflows
    FOR EACH ROW EXECUTE FUNCTION platform.set_updated_at();

-- 4. FORCE RLS + Policies
ALTER TABLE crm.message_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm.message_templates FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS migrator_all ON crm.message_templates;
CREATE POLICY migrator_all ON crm.message_templates FOR ALL TO moduiq_migrator USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS templates_runtime_tenant ON crm.message_templates;
CREATE POLICY templates_runtime_tenant ON crm.message_templates
    FOR ALL TO moduiq_runtime
    USING (tenant_id = (SELECT security.verified_tenant_id()))
    WITH CHECK (tenant_id = (SELECT security.verified_tenant_id()));

ALTER TABLE crm.meeting_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm.meeting_links FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS migrator_all ON crm.meeting_links;
CREATE POLICY migrator_all ON crm.meeting_links FOR ALL TO moduiq_migrator USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS meeting_links_runtime_tenant ON crm.meeting_links;
CREATE POLICY meeting_links_runtime_tenant ON crm.meeting_links
    FOR ALL TO moduiq_runtime
    USING (tenant_id = (SELECT security.verified_tenant_id()))
    WITH CHECK (tenant_id = (SELECT security.verified_tenant_id()));

ALTER TABLE crm.workflows ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm.workflows FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS migrator_all ON crm.workflows;
CREATE POLICY migrator_all ON crm.workflows FOR ALL TO moduiq_migrator USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS workflows_runtime_tenant ON crm.workflows;
CREATE POLICY workflows_runtime_tenant ON crm.workflows
    FOR ALL TO moduiq_runtime
    USING (tenant_id = (SELECT security.verified_tenant_id()))
    WITH CHECK (tenant_id = (SELECT security.verified_tenant_id()));

-- 5. Least-Privilege Grants
REVOKE ALL ON crm.message_templates, crm.meeting_links, crm.workflows FROM PUBLIC, moduiq_auth;
GRANT SELECT, INSERT, UPDATE ON crm.message_templates, crm.meeting_links, crm.workflows TO moduiq_runtime;

RESET ROLE;
