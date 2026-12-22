-- ModuIQ Phase B — Declarative JSONB Screen Schema (v2.0) & Custom Module Records
-- Run as neondb_owner with -v ON_ERROR_STOP=1 after 000–009.
-- Enforces FORCE RLS, soft-delete (zero hard DELETE for moduiq_runtime), and private module isolation.

SET ROLE moduiq_migrator;
SET search_path = crm, platform, security, application_engine, extensions, pg_catalog;

-- 1. Generic tenant-isolated JSONB records table for dynamic v2.0 modules (zero runtime DDL)
CREATE TABLE IF NOT EXISTS crm.module_records (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
    module_slug extensions.citext NOT NULL CHECK (module_slug::text ~ '^[a-z0-9][a-z0-9_-]{1,62}$'),
    title TEXT NOT NULL CHECK (char_length(trim(title)) BETWEEN 1 AND 200),
    status TEXT NOT NULL DEFAULT 'open' CHECK (status ~ '^[a-z][a-z0-9_]{1,40}$'),
    data_json JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(data_json) = 'object'),
    created_by UUID REFERENCES platform.users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    deleted_at TIMESTAMPTZ,
    deleted_by UUID REFERENCES platform.users(id) ON DELETE SET NULL,
    deleted_by_actor_type TEXT
        CHECK (deleted_by_actor_type IS NULL OR deleted_by_actor_type IN ('human', 'ai_agent', 'mcp_client', 'worker', 'system')),
    delete_reason TEXT
        CHECK (delete_reason IS NULL OR char_length(delete_reason) <= 300)
);

CREATE INDEX IF NOT EXISTS idx_module_records_tenant_slug_active
    ON crm.module_records (tenant_id, module_slug, status, created_at DESC)
    WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_module_records_tenant_slug_deleted
    ON crm.module_records (tenant_id, module_slug, deleted_at DESC)
    WHERE deleted_at IS NOT NULL;

DROP TRIGGER IF EXISTS trg_crm_module_records_updated_at ON crm.module_records;
CREATE TRIGGER trg_crm_module_records_updated_at
    BEFORE UPDATE ON crm.module_records
    FOR EACH ROW EXECUTE FUNCTION platform.set_updated_at();

ALTER TABLE crm.module_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm.module_records FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS migrator_all ON crm.module_records;
CREATE POLICY migrator_all ON crm.module_records
    FOR ALL TO moduiq_migrator USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS module_records_runtime_select ON crm.module_records;
CREATE POLICY module_records_runtime_select ON crm.module_records
    FOR SELECT TO moduiq_runtime, moduiq_worker, moduiq_readonly
    USING (tenant_id = (SELECT security.verified_tenant_id()));

DROP POLICY IF EXISTS module_records_runtime_insert ON crm.module_records;
CREATE POLICY module_records_runtime_insert ON crm.module_records
    FOR INSERT TO moduiq_runtime
    WITH CHECK (tenant_id = (SELECT security.verified_tenant_id()));

DROP POLICY IF EXISTS module_records_runtime_update ON crm.module_records;
CREATE POLICY module_records_runtime_update ON crm.module_records
    FOR UPDATE TO moduiq_runtime
    USING (tenant_id = (SELECT security.verified_tenant_id()))
    WITH CHECK (tenant_id = (SELECT security.verified_tenant_id()));

-- Strict least-privilege grants (NO DELETE granted to moduiq_runtime; zero access for PUBLIC / moduiq_auth)
REVOKE ALL ON crm.module_records FROM PUBLIC, moduiq_auth;
GRANT SELECT (
    id, tenant_id, module_slug, title, status, data_json,
    created_by, created_at, updated_at,
    deleted_at, deleted_by, deleted_by_actor_type, delete_reason
) ON crm.module_records TO moduiq_runtime, moduiq_worker, moduiq_readonly;
GRANT INSERT (
    tenant_id, module_slug, title, status, data_json, created_by
) ON crm.module_records TO moduiq_runtime;
GRANT UPDATE (
    title, status, data_json, updated_at,
    deleted_at, deleted_by, deleted_by_actor_type, delete_reason
) ON crm.module_records TO moduiq_runtime;

-- 2. Grants needed by moduiq_security_definer to publish tenant-scoped private v2.0 modules
GRANT INSERT ON application_engine.modules, application_engine.module_grants,
    application_engine.module_versions TO moduiq_security_definer;
GRANT UPDATE (module_version_id, status) ON application_engine.tenant_installations
    TO moduiq_security_definer;

-- 3. Seed one public declarative v2.0 add-on template: Risk & Compliance Register
INSERT INTO application_engine.modules (
    slug, module_type, visibility, display_name, description, is_paid, monthly_price_amount, currency
)
VALUES (
    'risk_register',
    'addon',
    'public',
    'Risk & Compliance Register',
    'Risk register with severity tracking, AED financial exposure, mitigation owners, and recovery history.',
    FALSE,
    0.0000,
    'AED'
)
ON CONFLICT (slug) DO NOTHING;

DO $$
DECLARE
    v_mod_id UUID;
    v_manifest TEXT := '{"schema_version":"2.0","module_slug":"risk_register","title":"Risk & Compliance Register","description":"Track operational, VAT, regulatory, and vendor risks dynamically with zero code changes.","icon":"shield_alert","statuses":[{"key":"identified","label":"Identified"},{"key":"mitigating","label":"Mitigating"},{"key":"monitored","label":"Monitored"},{"key":"closed","label":"Closed"}],"fields":[{"key":"category","label":"Risk Category","type":"select","options":["Operational","Compliance / VAT","Financial","Cyber / Data","Vendor"],"required":true},{"key":"severity","label":"Severity","type":"select","options":["low","medium","high","critical"],"required":true},{"key":"exposure_aed","label":"Exposure (AED)","type":"currency_aed","required":false},{"key":"owner_name","label":"Risk Owner","type":"text","required":true},{"key":"review_date","label":"Next Review Date","type":"date","required":false},{"key":"mitigation_plan","label":"Mitigation Plan","type":"text","required":false}],"widgets":[{"id":"kpi_total","type":"kpi_card","title":"Total Risks","metric":"count"},{"id":"kpi_critical","type":"kpi_card","title":"Critical / High","metric":"field_equals","field":"severity","value":"critical"},{"id":"kpi_exposure","type":"kpi_card","title":"Total Exposure","metric":"sum_currency","field":"exposure_aed"},{"id":"chart_status","type":"chart_bar","title":"Risks by Status","group_by":"status"},{"id":"table_main","type":"data_table","title":"Risk Entries"},{"id":"board_main","type":"kanban_board","title":"Risk Board"}]}';
BEGIN
    SELECT id INTO v_mod_id FROM application_engine.modules WHERE slug = 'risk_register';
    IF v_mod_id IS NOT NULL THEN
        INSERT INTO application_engine.module_versions (
            module_id, version, min_platform_version, manifest_schema_version,
            manifest_text, manifest_json, checksum, is_published, published_at
        )
        VALUES (
            v_mod_id,
            '2.0.0',
            '1.0.0',
            '2.0',
            v_manifest,
            v_manifest::jsonb,
            encode(extensions.digest(convert_to(v_manifest, 'UTF8'), 'sha256'), 'hex'),
            TRUE,
            NOW()
        )
        ON CONFLICT (module_id, version) DO NOTHING;
    END IF;
END $$;

-- 4. SECURITY DEFINER Functions (owned by moduiq_security_definer)
SET ROLE moduiq_security_definer;

-- 4A. Publish a tenant-scoped private v2.0 declarative module manifest (atomic, audited, RLS-isolated)
CREATE OR REPLACE FUNCTION security.publish_private_module_manifest(
    p_slug extensions.citext,
    p_display_name TEXT,
    p_description TEXT,
    p_version TEXT,
    p_manifest_text TEXT
)
RETURNS UUID
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, platform, security, application_engine, extensions, pg_temp AS $$
DECLARE
    v_tid UUID := security.verified_tenant_id();
    v_uid UUID := security.verified_user_id();
    v_mod_id UUID;
    v_mod_vis TEXT;
    v_ver_id UUID;
    v_checksum TEXT;
BEGIN
    IF v_tid IS NULL OR v_uid IS NULL THEN
        RAISE EXCEPTION 'Unauthorized: invalid context';
    END IF;
    PERFORM security.require_permission('modules:manage');

    IF p_slug::text !~ '^[a-z][a-z0-9_]{1,60}$' THEN
        RAISE EXCEPTION 'Invalid module slug format';
    END IF;
    IF p_version !~ '^[0-9]+\.[0-9]+\.[0-9]+$' THEN
        RAISE EXCEPTION 'Version must follow semver X.Y.Z';
    END IF;
    IF octet_length(p_manifest_text) > 32768 THEN
        RAISE EXCEPTION 'Manifest exceeds 32 KB limit';
    END IF;

    SELECT id, visibility INTO v_mod_id, v_mod_vis
    FROM application_engine.modules
    WHERE slug = p_slug;

    IF v_mod_id IS NULL THEN
        INSERT INTO application_engine.modules (
            slug, module_type, visibility, display_name, description, is_paid, monthly_price_amount, currency
        )
        VALUES (
            p_slug, 'addon', 'private', left(trim(p_display_name), 80),
            left(trim(p_description), 300), FALSE, 0.0000, 'AED'
        )
        RETURNING id INTO v_mod_id;

        INSERT INTO application_engine.module_grants (module_id, tenant_id)
        VALUES (v_mod_id, v_tid)
        ON CONFLICT DO NOTHING;
    ELSE
        -- Prevent hijacking public modules or another tenant's private module
        IF v_mod_vis <> 'private' OR NOT EXISTS (
            SELECT 1 FROM application_engine.module_grants
            WHERE module_id = v_mod_id AND tenant_id = v_tid
        ) THEN
            RAISE EXCEPTION 'Forbidden: module slug is owned by another scope or tenant';
        END IF;
    END IF;

    v_checksum := encode(extensions.digest(convert_to(p_manifest_text, 'UTF8'), 'sha256'), 'hex');

    INSERT INTO application_engine.module_versions (
        module_id, version, min_platform_version, manifest_schema_version,
        manifest_text, manifest_json, checksum, is_published, published_at
    )
    VALUES (
        v_mod_id, p_version, '1.0.0', '2.0',
        p_manifest_text, p_manifest_text::jsonb, v_checksum, TRUE, NOW()
    )
    RETURNING id INTO v_ver_id;

    INSERT INTO application_engine.tenant_installations (
        tenant_id, module_id, module_type, module_version_id, is_primary_blueprint, status
    )
    VALUES (v_tid, v_mod_id, 'addon', v_ver_id, FALSE, 'active')
    ON CONFLICT (tenant_id, module_id)
    DO UPDATE SET module_version_id = EXCLUDED.module_version_id, status = 'active';

    INSERT INTO platform.audit_logs (
        tenant_id, actor_user_id, actor_type, action, resource_type, resource_id, diff_json
    )
    VALUES (
        v_tid, v_uid,
        COALESCE(NULLIF(current_setting('app.actor_type', true), ''), 'human'),
        'module.manifest.publish', 'module', p_slug::text,
        jsonb_build_object('version', p_version, 'visibility', 'private', 'checksum', left(v_checksum, 16))
    );

    RETURN v_ver_id;
END; $$;

-- 4B. Extend write_crm_audit allowlist to include dynamic module record events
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
    IF p_action !~ '^((lead|task|module_record)\.(create|update|soft_delete|restore)|pending_action\.(create|approve|reject))$' THEN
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

REVOKE ALL ON FUNCTION security.publish_private_module_manifest(extensions.citext, text, text, text, text)
    FROM PUBLIC, moduiq_auth, moduiq_worker, moduiq_readonly;
GRANT EXECUTE ON FUNCTION security.publish_private_module_manifest(extensions.citext, text, text, text, text)
    TO moduiq_runtime;

RESET ROLE;
