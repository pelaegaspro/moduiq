-- ModuIQ Phase A — Safety Foundation (Soft Delete, RBAC, Actor-Attributed Audit Logs, HITL Pending Actions, R2 Storage Quota)
-- Run as neondb_owner with -v ON_ERROR_STOP=1 after 000–008.
-- Preserves FORCE RLS, least-privilege column grants, and strict role separation.

SET ROLE moduiq_migrator;
SET search_path = crm, platform, security, application_engine, extensions, pg_catalog;

-- 1. Seed CRM, MCP, Connector & Storage RBAC permissions (non-platform-reserved)
INSERT INTO platform.permissions (code, description, is_platform_reserved)
VALUES
    ('leads:read', 'View leads and pipeline records', FALSE),
    ('leads:write', 'Create and update leads and timeline notes', FALSE),
    ('leads:delete', 'Soft-delete (archive) leads', FALSE),
    ('leads:restore', 'View archived leads and restore them', FALSE),
    ('tasks:read', 'View tasks and follow-ups', FALSE),
    ('tasks:write', 'Create and update tasks and follow-ups', FALSE),
    ('tasks:delete', 'Soft-delete (archive) tasks', FALSE),
    ('tasks:restore', 'View archived tasks and restore them', FALSE),
    ('mcp:connect', 'Use authorized MCP tools within own RBAC permissions', FALSE),
    ('mcp:manage', 'Create and revoke scoped MCP tokens and approvals', FALSE),
    ('connectors:manage', 'Configure outbound Slack, Notion, Linear, and n8n connectors', FALSE),
    ('storage:manage', 'Manage tenant file storage quotas and recovery requests', FALSE)
ON CONFLICT (code) DO NOTHING;

-- Backfill default permissions for existing non-owner admin and member roles.
INSERT INTO platform.role_permissions (tenant_id, role_id, permission_id)
SELECT r.tenant_id, r.id, p.id
FROM platform.roles r
JOIN platform.permissions p ON p.is_platform_reserved = FALSE
WHERE r.is_system_role = FALSE
  AND r.name = 'admin'
  AND p.code IN (
      'leads:read', 'leads:write', 'leads:delete', 'leads:restore',
      'tasks:read', 'tasks:write', 'tasks:delete', 'tasks:restore',
      'mcp:connect', 'mcp:manage', 'connectors:manage', 'storage:manage'
  )
ON CONFLICT DO NOTHING;

INSERT INTO platform.role_permissions (tenant_id, role_id, permission_id)
SELECT r.tenant_id, r.id, p.id
FROM platform.roles r
JOIN platform.permissions p ON p.is_platform_reserved = FALSE
WHERE r.is_system_role = FALSE
  AND r.name = 'member'
  AND p.code IN ('leads:read', 'leads:write', 'tasks:read', 'tasks:write')
ON CONFLICT DO NOTHING;

-- 2. Add Soft Delete columns & partial indexes to crm.leads and crm.tasks
ALTER TABLE crm.leads
    ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS deleted_by UUID REFERENCES platform.users(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS deleted_by_actor_type TEXT
        CHECK (deleted_by_actor_type IS NULL OR deleted_by_actor_type IN ('human', 'ai_agent', 'mcp_client', 'worker', 'system')),
    ADD COLUMN IF NOT EXISTS delete_reason TEXT
        CHECK (delete_reason IS NULL OR char_length(delete_reason) <= 300);

ALTER TABLE crm.tasks
    ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS deleted_by UUID REFERENCES platform.users(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS deleted_by_actor_type TEXT
        CHECK (deleted_by_actor_type IS NULL OR deleted_by_actor_type IN ('human', 'ai_agent', 'mcp_client', 'worker', 'system')),
    ADD COLUMN IF NOT EXISTS delete_reason TEXT
        CHECK (delete_reason IS NULL OR char_length(delete_reason) <= 300);

CREATE INDEX IF NOT EXISTS idx_crm_leads_tenant_active_stage_pos
    ON crm.leads (tenant_id, stage, position, created_at DESC)
    WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_crm_leads_tenant_deleted
    ON crm.leads (tenant_id, deleted_at DESC)
    WHERE deleted_at IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_crm_tasks_tenant_active_due
    ON crm.tasks (tenant_id, status, due_date ASC NULLS LAST, created_at DESC)
    WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_crm_tasks_tenant_deleted
    ON crm.tasks (tenant_id, deleted_at DESC)
    WHERE deleted_at IS NOT NULL;

-- Enforce Soft Delete at the PostgreSQL privilege level: REVOKE hard DELETE from moduiq_runtime!
REVOKE DELETE ON crm.leads FROM moduiq_runtime;
REVOKE DELETE ON crm.tasks FROM moduiq_runtime;

GRANT SELECT (deleted_at, deleted_by, deleted_by_actor_type, delete_reason)
    ON crm.leads TO moduiq_runtime, moduiq_worker, moduiq_readonly;
GRANT UPDATE (deleted_at, deleted_by, deleted_by_actor_type, delete_reason)
    ON crm.leads TO moduiq_runtime;

GRANT SELECT (deleted_at, deleted_by, deleted_by_actor_type, delete_reason)
    ON crm.tasks TO moduiq_runtime, moduiq_worker, moduiq_readonly;
GRANT UPDATE (deleted_at, deleted_by, deleted_by_actor_type, delete_reason)
    ON crm.tasks TO moduiq_runtime;

-- 3. Extend platform.audit_logs with Actor Attribution
ALTER TABLE platform.audit_logs
    ADD COLUMN IF NOT EXISTS actor_type TEXT NOT NULL DEFAULT 'human'
        CHECK (actor_type IN ('human', 'ai_agent', 'mcp_client', 'worker', 'system')),
    ADD COLUMN IF NOT EXISTS mcp_client_id TEXT
        CHECK (mcp_client_id IS NULL OR char_length(mcp_client_id) <= 128),
    ADD COLUMN IF NOT EXISTS request_id UUID,
    ADD COLUMN IF NOT EXISTS reason TEXT
        CHECK (reason IS NULL OR char_length(reason) <= 300);

CREATE INDEX IF NOT EXISTS idx_audit_tenant_actor_type_created
    ON platform.audit_logs (tenant_id, actor_type, created_at DESC);

-- 4. Add per-tenant Cloudflare R2 storage quota to platform.subscriptions (default 500 MB)
ALTER TABLE platform.subscriptions
    ADD COLUMN IF NOT EXISTS storage_quota_bytes BIGINT NOT NULL DEFAULT 524288000
        CHECK (storage_quota_bytes >= 0);

-- 5. Human-in-the-Loop (HITL) Approval Queue for destructive/bulk/external AI actions
CREATE TABLE IF NOT EXISTS security.pending_actions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
    requested_by UUID REFERENCES platform.users(id) ON DELETE SET NULL,
    actor_type TEXT NOT NULL DEFAULT 'ai_agent'
        CHECK (actor_type IN ('human', 'ai_agent', 'mcp_client', 'worker', 'system')),
    mcp_client_id TEXT CHECK (mcp_client_id IS NULL OR char_length(mcp_client_id) <= 128),
    action_type TEXT NOT NULL CHECK (char_length(trim(action_type)) BETWEEN 1 AND 80),
    resource_type TEXT NOT NULL CHECK (char_length(trim(resource_type)) BETWEEN 1 AND 64),
    resource_id TEXT CHECK (resource_id IS NULL OR char_length(resource_id) <= 128),
    payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    payload_hash TEXT NOT NULL CHECK (char_length(payload_hash) = 64),
    reason TEXT CHECK (reason IS NULL OR char_length(reason) <= 300),
    status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'approved', 'rejected', 'expired', 'executed')),
    approved_by UUID REFERENCES platform.users(id) ON DELETE SET NULL,
    resolved_at TIMESTAMPTZ,
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pending_actions_tenant_status
    ON security.pending_actions (tenant_id, status, created_at DESC);

ALTER TABLE security.pending_actions ENABLE ROW LEVEL SECURITY;
ALTER TABLE security.pending_actions FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS migrator_all ON security.pending_actions;
CREATE POLICY migrator_all ON security.pending_actions
    FOR ALL TO moduiq_migrator USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS pending_actions_runtime_select ON security.pending_actions;
CREATE POLICY pending_actions_runtime_select ON security.pending_actions
    FOR SELECT TO moduiq_runtime
    USING (tenant_id = (SELECT security.verified_tenant_id()));

DROP POLICY IF EXISTS pending_actions_runtime_insert ON security.pending_actions;
CREATE POLICY pending_actions_runtime_insert ON security.pending_actions
    FOR INSERT TO moduiq_runtime
    WITH CHECK (tenant_id = (SELECT security.verified_tenant_id()));

DROP POLICY IF EXISTS pending_actions_runtime_update ON security.pending_actions;
CREATE POLICY pending_actions_runtime_update ON security.pending_actions
    FOR UPDATE TO moduiq_runtime
    USING (tenant_id = (SELECT security.verified_tenant_id()))
    WITH CHECK (tenant_id = (SELECT security.verified_tenant_id()));

REVOKE ALL ON security.pending_actions FROM PUBLIC, moduiq_auth, moduiq_worker, moduiq_readonly;
GRANT SELECT (
    id, tenant_id, requested_by, actor_type, mcp_client_id,
    action_type, resource_type, resource_id, payload_json, payload_hash,
    reason, status, approved_by, resolved_at, expires_at, created_at
) ON security.pending_actions TO moduiq_runtime;
GRANT INSERT (
    tenant_id, requested_by, actor_type, mcp_client_id,
    action_type, resource_type, resource_id, payload_json, payload_hash,
    reason, expires_at
) ON security.pending_actions TO moduiq_runtime;
GRANT UPDATE (status, approved_by, resolved_at)
    ON security.pending_actions TO moduiq_runtime;

-- 6. SECURITY DEFINER Functions (owned by moduiq_security_definer)
SET ROLE moduiq_security_definer;

-- 6A. Update onboard_tenant so new workspaces receive CRM/MCP/Storage permissions
CREATE OR REPLACE FUNCTION security.onboard_tenant(
    p_owner_user_id UUID, p_tenant_name TEXT, p_tenant_slug extensions.citext, p_blueprint_slug extensions.citext
)
RETURNS UUID
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, platform, application_engine, extensions, pg_temp AS $$
DECLARE
    v_user RECORD;
    v_tenant_id UUID;
    v_role_id UUID;
    v_admin_role_id UUID;
    v_member_role_id UUID;
    v_module_id UUID;
    v_version_id UUID;
    v_owned_count INT;
BEGIN
    SELECT id, status, email_verified_at INTO v_user
    FROM platform.users WHERE id = p_owner_user_id FOR UPDATE;
    IF NOT FOUND OR v_user.status <> 'active' OR v_user.email_verified_at IS NULL THEN
        RAISE EXCEPTION 'Owner user must exist, be active, and have a verified email';
    END IF;

    IF lower(p_tenant_slug::text) = ANY(ARRAY['admin','api','auth','www','nexora','support','billing']) THEN
        RAISE EXCEPTION 'Reserved tenant slug';
    END IF;

    SELECT COUNT(*) INTO v_owned_count
    FROM platform.tenant_memberships m
    JOIN platform.roles r ON r.tenant_id = m.tenant_id AND r.id = m.role_id
    WHERE m.user_id = p_owner_user_id AND r.name = 'owner' AND m.status = 'active';
    IF v_owned_count >= 5 THEN RAISE EXCEPTION 'Per-user tenant creation limit reached'; END IF;

    SELECT m.id, mv.id INTO v_module_id, v_version_id
    FROM application_engine.modules m
    JOIN application_engine.module_versions mv ON mv.module_id = m.id
    WHERE m.slug = p_blueprint_slug
      AND m.module_type = 'blueprint'
      AND m.visibility = 'public'
      AND mv.is_published = TRUE
      AND mv.deprecated_at IS NULL
    ORDER BY
        COALESCE(NULLIF(split_part(mv.version, '.', 1), ''), '0')::int DESC,
        COALESCE(NULLIF(split_part(mv.version, '.', 2), ''), '0')::int DESC,
        COALESCE(NULLIF(split_part(mv.version, '.', 3), ''), '0')::int DESC,
        mv.published_at DESC
    LIMIT 1;
    IF v_module_id IS NULL THEN RAISE EXCEPTION 'Published public blueprint % not found', p_blueprint_slug; END IF;

    INSERT INTO platform.tenants (name, slug) VALUES (p_tenant_name, p_tenant_slug) RETURNING id INTO v_tenant_id;

    INSERT INTO platform.roles (tenant_id, name, is_system_role)
    VALUES (v_tenant_id, 'owner', TRUE) RETURNING id INTO v_role_id;
    INSERT INTO platform.roles (tenant_id, name, is_system_role)
    VALUES (v_tenant_id, 'admin', FALSE) RETURNING id INTO v_admin_role_id;
    INSERT INTO platform.roles (tenant_id, name, is_system_role)
    VALUES (v_tenant_id, 'member', FALSE) RETURNING id INTO v_member_role_id;

    INSERT INTO platform.role_permissions (tenant_id, role_id, permission_id)
    SELECT v_tenant_id, v_admin_role_id, p.id FROM platform.permissions p
    WHERE p.is_platform_reserved = FALSE
      AND p.code IN (
          'tenant:read','tenant:update','members:read','members:invite','members:manage','audit:read',
          'leads:read','leads:write','leads:delete','leads:restore',
          'tasks:read','tasks:write','tasks:delete','tasks:restore',
          'mcp:connect','mcp:manage','connectors:manage','storage:manage'
      );
    INSERT INTO platform.role_permissions (tenant_id, role_id, permission_id)
    SELECT v_tenant_id, v_member_role_id, p.id FROM platform.permissions p
    WHERE p.is_platform_reserved = FALSE
      AND p.code IN ('tenant:read','members:read','leads:read','leads:write','tasks:read','tasks:write');

    INSERT INTO platform.tenant_memberships (tenant_id, user_id, role_id, status)
    VALUES (v_tenant_id, p_owner_user_id, v_role_id, 'active');
    INSERT INTO platform.subscriptions (tenant_id, plan_code)
    VALUES (v_tenant_id, 'starter');
    INSERT INTO application_engine.tenant_installations
        (tenant_id, module_id, module_type, module_version_id, is_primary_blueprint, status)
    VALUES (v_tenant_id, v_module_id, 'blueprint', v_version_id, TRUE, 'active');
    INSERT INTO platform.audit_logs (tenant_id, actor_user_id, actor_type, action, resource_type, resource_id)
    VALUES (v_tenant_id, p_owner_user_id, 'human', 'tenant.onboard', 'tenant', v_tenant_id::text);

    RETURN v_tenant_id;
END; $$;

-- 6B. Narrow CRM/HITL audit writer callable by moduiq_runtime (strict action allowlist; cannot forge auth/role/worker events)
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
    IF p_action !~ '^((lead|task)\.(create|update|soft_delete|restore)|pending_action\.(create|approve|reject))$' THEN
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

-- 6C. Replace list_audit_logs to include actor attribution columns
DROP FUNCTION IF EXISTS security.list_audit_logs(int, int);
CREATE FUNCTION security.list_audit_logs(p_limit INT DEFAULT 50, p_offset INT DEFAULT 0)
RETURNS TABLE (
    id BIGINT,
    actor_user_id UUID,
    actor_type TEXT,
    mcp_client_id TEXT,
    request_id UUID,
    action TEXT,
    resource_type TEXT,
    resource_id TEXT,
    reason TEXT,
    diff_json JSONB,
    created_at TIMESTAMPTZ
)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, platform, security, extensions, pg_temp AS $$
BEGIN
    PERFORM security.require_permission('audit:read');
    RETURN QUERY
    SELECT a.id, a.actor_user_id, a.actor_type, a.mcp_client_id, a.request_id,
           a.action, a.resource_type, a.resource_id, a.reason, a.diff_json, a.created_at
    FROM platform.audit_logs a
    WHERE a.tenant_id = security.verified_tenant_id()
    ORDER BY a.created_at DESC
    LIMIT LEAST(GREATEST(p_limit, 1), 200) OFFSET GREATEST(p_offset, 0);
END; $$;

-- Grant EXECUTE strictly to moduiq_runtime (owner = moduiq_security_definer)
REVOKE ALL ON FUNCTION security.write_crm_audit(text, text, text, jsonb, text) FROM PUBLIC, moduiq_auth, moduiq_worker, moduiq_readonly;
REVOKE ALL ON FUNCTION security.list_audit_logs(int, int) FROM PUBLIC, moduiq_auth, moduiq_worker, moduiq_readonly;

GRANT EXECUTE ON FUNCTION security.require_permission(text) TO moduiq_runtime;
GRANT EXECUTE ON FUNCTION security.write_crm_audit(text, text, text, jsonb, text) TO moduiq_runtime;
GRANT EXECUTE ON FUNCTION security.list_audit_logs(int, int) TO moduiq_runtime;

RESET ROLE;
