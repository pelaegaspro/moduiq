-- Migration 018: CRM Documents & Neon Object Storage Metadata
-- Stores ONLY object keys (never raw file bytes) + auto-analyzed metadata & expiry dates.
-- Strictly tenant-isolated via FORCE ROW LEVEL SECURITY, with soft-delete only (REVOKE DELETE).

SET ROLE moduiq_migrator;

CREATE TABLE IF NOT EXISTS crm.documents (
    id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id               UUID NOT NULL REFERENCES platform.tenants(id) ON DELETE RESTRICT,
    lead_id                 UUID REFERENCES crm.leads(id) ON DELETE SET NULL,
    file_name               TEXT NOT NULL CHECK (char_length(file_name) BETWEEN 1 AND 200),
    content_type            TEXT NOT NULL,
    size_bytes              BIGINT NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 10485760),
    object_key              TEXT NOT NULL UNIQUE CHECK (char_length(object_key) BETWEEN 10 AND 512),
    doc_type                TEXT NOT NULL DEFAULT 'General Document',
    is_verified             BOOLEAN NOT NULL DEFAULT FALSE,
    expiry_date             DATE,
    extracted_json          JSONB NOT NULL DEFAULT '{}'::jsonb,
    uploaded_by             UUID REFERENCES platform.users(id),
    created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    deleted_at              TIMESTAMPTZ,
    deleted_by              UUID REFERENCES platform.users(id),
    deleted_by_actor_type   TEXT,
    delete_reason           TEXT
);

CREATE INDEX IF NOT EXISTS idx_crm_documents_tenant_lead
    ON crm.documents (tenant_id, lead_id, created_at DESC)
    WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_crm_documents_expiry
    ON crm.documents (tenant_id, expiry_date)
    WHERE deleted_at IS NULL AND expiry_date IS NOT NULL;

DROP TRIGGER IF EXISTS trg_crm_documents_updated_at ON crm.documents;
CREATE TRIGGER trg_crm_documents_updated_at
    BEFORE UPDATE ON crm.documents
    FOR EACH ROW EXECUTE FUNCTION platform.set_updated_at();

ALTER TABLE crm.documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm.documents FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS crm_documents_tenant_isolation ON crm.documents;
CREATE POLICY crm_documents_tenant_isolation ON crm.documents
    FOR ALL
    USING (tenant_id = security.verified_tenant_id())
    WITH CHECK (tenant_id = security.verified_tenant_id());

REVOKE ALL ON TABLE crm.documents FROM PUBLIC, moduiq_auth, moduiq_worker, moduiq_readonly;
GRANT SELECT, INSERT, UPDATE ON TABLE crm.documents TO moduiq_runtime;
REVOKE DELETE ON TABLE crm.documents FROM moduiq_runtime;

-- Allow the NOLOGIN SECURITY DEFINER helper to meter storage_bytes into platform.usage_events
-- (moduiq_runtime itself remains denied direct INSERT into platform.usage_events).
GRANT SELECT, INSERT ON TABLE platform.usage_events TO moduiq_security_definer;
GRANT USAGE, SELECT ON SEQUENCE platform.usage_events_id_seq TO moduiq_security_definer;

RESET ROLE;

-- Extend CRM audit allowlist + add SECURITY DEFINER helper to record storage_bytes usage safely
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
    IF p_action !~ '^((lead|task|module_record|quotation|document)\.(create|update|soft_delete|restore)|pending_action\.(create|approve|reject))$' THEN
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

CREATE OR REPLACE FUNCTION security.record_storage_usage(
    p_bytes BIGINT,
    p_idempotency_key TEXT DEFAULT NULL
)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, platform, security, pg_temp AS $$
DECLARE
    v_tid UUID := security.verified_tenant_id();
    v_key TEXT := COALESCE(NULLIF(trim(p_idempotency_key), ''), 'storage:' || gen_random_uuid()::text);
BEGIN
    IF v_tid IS NULL THEN
        RAISE EXCEPTION 'Unauthorized: invalid context';
    END IF;
    IF p_bytes <= 0 OR p_bytes > 104857600 THEN
        RAISE EXCEPTION 'Invalid storage byte quantity';
    END IF;
    INSERT INTO platform.usage_events (tenant_id, idempotency_key, metric, quantity)
    VALUES (v_tid, v_key, 'storage_bytes', p_bytes)
    ON CONFLICT (tenant_id, idempotency_key) DO NOTHING;
END; $$;

REVOKE ALL ON FUNCTION security.record_storage_usage(BIGINT, TEXT)
    FROM PUBLIC, moduiq_auth, moduiq_worker, moduiq_readonly;
GRANT EXECUTE ON FUNCTION security.record_storage_usage(BIGINT, TEXT)
    TO moduiq_runtime;

RESET ROLE;
