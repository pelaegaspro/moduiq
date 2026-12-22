-- ModuIQ — Add `modules:write` MCP token scope so authorized agents (Claude Code / Antigravity)
-- can create private declarative v2.0 custom screens and records via POST /mcp.
-- Run as neondb_owner with -v ON_ERROR_STOP=1 after 000–012.

SET ROLE moduiq_security_definer;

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
        'modules:read', 'modules:write',
        'marketplace:read'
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

RESET ROLE;
