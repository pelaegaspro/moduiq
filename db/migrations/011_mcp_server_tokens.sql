-- ModuIQ Phase C — ModuIQ MCP Server (Scoped Revocable PATs + Audit Attribution)
-- Run as neondb_owner with -v ON_ERROR_STOP=1 after 000–010.
-- Enforces FORCE RLS, zero raw token storage (SHA-256 hash only), and strict auth_pool vs runtime_pool split.

SET ROLE moduiq_migrator;
SET search_path = security, platform, extensions, pg_catalog;

CREATE TABLE IF NOT EXISTS security.mcp_tokens (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES platform.users(id) ON DELETE CASCADE,
    name TEXT NOT NULL CHECK (char_length(trim(name)) BETWEEN 1 AND 80),
    token_prefix TEXT NOT NULL CHECK (char_length(token_prefix) BETWEEN 8 AND 24),
    token_hash TEXT NOT NULL UNIQUE CHECK (char_length(token_hash) = 64),
    scopes TEXT[] NOT NULL CHECK (cardinality(scopes) >= 1),
    expires_at TIMESTAMPTZ,
    last_used_at TIMESTAMPTZ,
    revoked_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_mcp_tokens_tenant_active
    ON security.mcp_tokens (tenant_id, created_at DESC)
    WHERE revoked_at IS NULL;

ALTER TABLE security.mcp_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE security.mcp_tokens FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS migrator_all ON security.mcp_tokens;
CREATE POLICY migrator_all ON security.mcp_tokens
    FOR ALL TO moduiq_migrator USING (true) WITH CHECK (true);

-- Zero direct table access for PUBLIC, moduiq_auth, moduiq_runtime, moduiq_worker, moduiq_readonly.
-- All reads/writes go strictly through narrow SECURITY DEFINER functions below.
REVOKE ALL ON security.mcp_tokens
    FROM PUBLIC, moduiq_auth, moduiq_runtime, moduiq_worker, moduiq_readonly;

GRANT SELECT, INSERT, UPDATE (last_used_at, revoked_at)
    ON security.mcp_tokens TO moduiq_security_definer;

SET ROLE moduiq_security_definer;

-- 1. Credential lookup for POST /mcp (auth_pool / moduiq_auth ONLY)
CREATE OR REPLACE FUNCTION security.lookup_mcp_token(p_token_hash TEXT)
RETURNS TABLE (
    token_id UUID,
    tenant_id UUID,
    user_id UUID,
    scopes TEXT[],
    token_prefix TEXT
)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, security, platform, extensions, pg_temp AS $$
    SELECT mt.id, mt.tenant_id, mt.user_id, mt.scopes, mt.token_prefix
    FROM security.mcp_tokens mt
    JOIN platform.users u ON u.id = mt.user_id
    JOIN platform.tenants t ON t.id = mt.tenant_id
    JOIN platform.tenant_memberships m
      ON m.tenant_id = mt.tenant_id AND m.user_id = mt.user_id
    WHERE mt.token_hash = p_token_hash
      AND mt.revoked_at IS NULL
      AND (mt.expires_at IS NULL OR mt.expires_at > NOW())
      AND u.status = 'active'
      AND t.status = 'active'
      AND m.status = 'active'
      AND m.revoked_at IS NULL
    LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION security.touch_mcp_token_used(p_token_id UUID)
RETURNS VOID
LANGUAGE sql SECURITY DEFINER
SET search_path = pg_catalog, security, pg_temp AS $$
    UPDATE security.mcp_tokens SET last_used_at = NOW() WHERE id = p_token_id;
$$;

-- 2. Tenant-scoped token management (runtime_pool / moduiq_runtime ONLY, requires mcp:manage)
CREATE OR REPLACE FUNCTION security.list_mcp_tokens()
RETURNS TABLE (
    id UUID,
    user_id UUID,
    name TEXT,
    token_prefix TEXT,
    scopes TEXT[],
    expires_at TIMESTAMPTZ,
    last_used_at TIMESTAMPTZ,
    revoked_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ
)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, security, platform, extensions, pg_temp AS $$
BEGIN
    PERFORM security.require_permission('mcp:manage');
    RETURN QUERY
    SELECT mt.id, mt.user_id, mt.name, mt.token_prefix, mt.scopes,
           mt.expires_at, mt.last_used_at, mt.revoked_at, mt.created_at
    FROM security.mcp_tokens mt
    WHERE mt.tenant_id = security.verified_tenant_id()
    ORDER BY mt.created_at DESC;
END; $$;

CREATE OR REPLACE FUNCTION security.create_mcp_token(
    p_name TEXT,
    p_token_prefix TEXT,
    p_token_hash TEXT,
    p_scopes TEXT[],
    p_expires_at TIMESTAMPTZ DEFAULT NULL
)
RETURNS UUID
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, security, platform, extensions, pg_temp AS $$
DECLARE
    v_tid UUID := security.verified_tenant_id();
    v_uid UUID := security.verified_user_id();
    v_allowed TEXT[] := ARRAY[
        'leads:read', 'leads:write',
        'tasks:read', 'tasks:write',
        'modules:read', 'marketplace:read'
    ];
    v_scope TEXT;
    v_id UUID;
BEGIN
    IF v_tid IS NULL OR v_uid IS NULL THEN
        RAISE EXCEPTION 'Unauthorized: invalid context';
    END IF;
    PERFORM security.require_permission('mcp:manage');

    IF p_scopes IS NULL OR cardinality(p_scopes) = 0 THEN
        RAISE EXCEPTION 'At least one scope is required';
    END IF;
    FOREACH v_scope IN ARRAY p_scopes LOOP
        IF NOT (v_scope = ANY(v_allowed)) THEN
            RAISE EXCEPTION 'Invalid MCP token scope: %', v_scope;
        END IF;
    END LOOP;

    IF p_expires_at IS NOT NULL AND p_expires_at <= NOW() THEN
        RAISE EXCEPTION 'Expiry must be in the future';
    END IF;

    INSERT INTO security.mcp_tokens (
        tenant_id, user_id, name, token_prefix, token_hash, scopes, expires_at
    )
    VALUES (
        v_tid, v_uid, left(trim(p_name), 80), p_token_prefix, p_token_hash, p_scopes, p_expires_at
    )
    RETURNING id INTO v_id;

    INSERT INTO platform.audit_logs (
        tenant_id, actor_user_id, actor_type, action, resource_type, resource_id, diff_json
    )
    VALUES (
        v_tid, v_uid, 'human', 'mcp.token.create', 'mcp_token', v_id::text,
        jsonb_build_object('name', left(trim(p_name), 80), 'scopes', p_scopes)
    );

    RETURN v_id;
END; $$;

CREATE OR REPLACE FUNCTION security.revoke_mcp_token(p_token_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, security, platform, extensions, pg_temp AS $$
DECLARE
    v_tid UUID := security.verified_tenant_id();
    v_uid UUID := security.verified_user_id();
    v_name TEXT;
BEGIN
    IF v_tid IS NULL OR v_uid IS NULL THEN
        RAISE EXCEPTION 'Unauthorized: invalid context';
    END IF;
    PERFORM security.require_permission('mcp:manage');

    UPDATE security.mcp_tokens
    SET revoked_at = NOW()
    WHERE id = p_token_id AND tenant_id = v_tid AND revoked_at IS NULL
    RETURNING name INTO v_name;

    IF v_name IS NULL THEN
        RETURN FALSE;
    END IF;

    INSERT INTO platform.audit_logs (
        tenant_id, actor_user_id, actor_type, action, resource_type, resource_id, diff_json
    )
    VALUES (
        v_tid, v_uid, 'human', 'mcp.token.revoke', 'mcp_token', p_token_id::text,
        jsonb_build_object('name', v_name)
    );

    RETURN TRUE;
END; $$;

-- Strict function grants
REVOKE ALL ON FUNCTION security.lookup_mcp_token(text) FROM PUBLIC, moduiq_runtime, moduiq_worker, moduiq_readonly;
REVOKE ALL ON FUNCTION security.touch_mcp_token_used(uuid) FROM PUBLIC, moduiq_runtime, moduiq_worker, moduiq_readonly;
REVOKE ALL ON FUNCTION security.list_mcp_tokens() FROM PUBLIC, moduiq_auth, moduiq_worker, moduiq_readonly;
REVOKE ALL ON FUNCTION security.create_mcp_token(text, text, text, text[], timestamptz) FROM PUBLIC, moduiq_auth, moduiq_worker, moduiq_readonly;
REVOKE ALL ON FUNCTION security.revoke_mcp_token(uuid) FROM PUBLIC, moduiq_auth, moduiq_worker, moduiq_readonly;

GRANT EXECUTE ON FUNCTION security.lookup_mcp_token(text) TO moduiq_auth;
GRANT EXECUTE ON FUNCTION security.touch_mcp_token_used(uuid) TO moduiq_auth;
GRANT EXECUTE ON FUNCTION security.list_mcp_tokens() TO moduiq_runtime;
GRANT EXECUTE ON FUNCTION security.create_mcp_token(text, text, text, text[], timestamptz) TO moduiq_runtime;
GRANT EXECUTE ON FUNCTION security.revoke_mcp_token(uuid) TO moduiq_runtime;

RESET ROLE;
