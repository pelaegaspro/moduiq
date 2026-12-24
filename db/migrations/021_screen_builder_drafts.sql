-- ModuIQ — Agent-writable screen builder: tenant-scoped drafts, publish and rollback.
-- Run as neondb_owner with -v ON_ERROR_STOP=1 after 000–020.
-- Drafts are data only (JSONB manifest). Published module_versions remain immutable.

SET ROLE moduiq_migrator;
SET search_path = application_engine, platform, security, extensions, pg_catalog;

-- 1. One editable draft per (tenant, private screen module)
CREATE TABLE IF NOT EXISTS application_engine.screen_drafts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
    module_id UUID NOT NULL REFERENCES application_engine.modules(id) ON DELETE CASCADE,
    display_name TEXT NOT NULL CHECK (char_length(trim(display_name)) BETWEEN 1 AND 80),
    description TEXT NOT NULL DEFAULT '' CHECK (char_length(description) <= 300),
    manifest_text TEXT NOT NULL,
    manifest_json JSONB NOT NULL CHECK (jsonb_typeof(manifest_json) = 'object'),
    checksum TEXT NOT NULL CHECK (char_length(checksum) = 64),
    created_by UUID REFERENCES platform.users(id) ON DELETE SET NULL,
    updated_by UUID REFERENCES platform.users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (tenant_id, module_id),
    CONSTRAINT chk_screen_draft_manifest_match CHECK (manifest_json = manifest_text::jsonb)
);

DROP TRIGGER IF EXISTS trg_screen_drafts_updated_at ON application_engine.screen_drafts;
CREATE TRIGGER trg_screen_drafts_updated_at
    BEFORE UPDATE ON application_engine.screen_drafts
    FOR EACH ROW EXECUTE FUNCTION platform.set_updated_at();

ALTER TABLE application_engine.screen_drafts ENABLE ROW LEVEL SECURITY;
ALTER TABLE application_engine.screen_drafts FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS migrator_all ON application_engine.screen_drafts;
CREATE POLICY migrator_all ON application_engine.screen_drafts
    FOR ALL TO moduiq_migrator USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS screen_drafts_tenant_select ON application_engine.screen_drafts;
CREATE POLICY screen_drafts_tenant_select ON application_engine.screen_drafts
    FOR SELECT TO moduiq_runtime, moduiq_worker, moduiq_readonly
    USING (tenant_id = (SELECT security.verified_tenant_id()));

REVOKE ALL ON application_engine.screen_drafts
    FROM PUBLIC, moduiq_auth, moduiq_runtime, moduiq_worker, moduiq_readonly;
GRANT SELECT ON application_engine.screen_drafts
    TO moduiq_runtime, moduiq_worker, moduiq_readonly;
GRANT SELECT, INSERT, UPDATE, DELETE ON application_engine.screen_drafts
    TO moduiq_security_definer;

-- Rollback only changes deprecated_at on published module versions (allowed by the immutable trigger).
GRANT UPDATE (deprecated_at) ON application_engine.module_versions TO moduiq_security_definer;

SET ROLE moduiq_security_definer;

-- 2. Save (create or replace) a screen draft with optimistic concurrency on updated_at.
CREATE OR REPLACE FUNCTION security.save_screen_draft(
    p_slug extensions.citext,
    p_display_name TEXT,
    p_description TEXT,
    p_manifest_text TEXT,
    p_expected_updated_at TIMESTAMPTZ DEFAULT NULL
)
RETURNS TABLE (module_id UUID, draft_updated_at TIMESTAMPTZ, status TEXT)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, platform, security, application_engine, extensions, pg_temp AS $$
#variable_conflict use_column
DECLARE
    v_tid UUID := security.verified_tenant_id();
    v_uid UUID := security.verified_user_id();
    v_mod_id UUID;
    v_mod_vis TEXT;
    v_checksum TEXT;
    v_existing_updated_at TIMESTAMPTZ;
    v_updated_at TIMESTAMPTZ;
    v_created BOOLEAN := FALSE;
BEGIN
    IF v_tid IS NULL OR v_uid IS NULL THEN
        RAISE EXCEPTION 'Unauthorized: invalid context';
    END IF;
    PERFORM security.require_permission('modules:manage');

    IF p_slug::text !~ '^[a-z][a-z0-9_]{1,40}$' THEN
        RAISE EXCEPTION 'Invalid module slug format';
    END IF;
    IF p_display_name IS NULL OR char_length(trim(p_display_name)) NOT BETWEEN 1 AND 80 THEN
        RAISE EXCEPTION 'display_name must be 1..=80 characters';
    END IF;
    IF p_description IS NULL OR char_length(trim(p_description)) > 300 THEN
        RAISE EXCEPTION 'description must be 0..=300 characters';
    END IF;
    IF p_manifest_text IS NULL OR octet_length(p_manifest_text) > 32768 THEN
        RAISE EXCEPTION 'Manifest exceeds 32 KB limit';
    END IF;
    IF jsonb_typeof(p_manifest_text::jsonb) <> 'object' THEN
        RAISE EXCEPTION 'Manifest must be a JSON object';
    END IF;

    SELECT m.id, m.visibility INTO v_mod_id, v_mod_vis
    FROM application_engine.modules m
    WHERE m.slug = p_slug;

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
        v_created := TRUE;
    ELSE
        IF v_mod_vis <> 'private' OR NOT EXISTS (
            SELECT 1 FROM application_engine.module_grants g
            WHERE g.module_id = v_mod_id AND g.tenant_id = v_tid
        ) THEN
            RAISE EXCEPTION 'Forbidden: module slug is owned by another scope or tenant';
        END IF;
    END IF;

    SELECT sd.updated_at INTO v_existing_updated_at
    FROM application_engine.screen_drafts sd
    WHERE sd.tenant_id = v_tid AND sd.module_id = v_mod_id
    FOR UPDATE;

    IF FOUND THEN
        IF p_expected_updated_at IS NULL OR v_existing_updated_at <> p_expected_updated_at THEN
            RAISE EXCEPTION 'Conflict: this screen draft was changed since it was read. Fetch the latest updated_at and retry.';
        END IF;
    END IF;

    v_checksum := encode(extensions.digest(convert_to(p_manifest_text, 'UTF8'), 'sha256'), 'hex');

    INSERT INTO application_engine.screen_drafts (
        tenant_id, module_id, display_name, description,
        manifest_text, manifest_json, checksum, created_by, updated_by
    )
    VALUES (
        v_tid, v_mod_id, left(trim(p_display_name), 80), trim(p_description),
        p_manifest_text, p_manifest_text::jsonb, v_checksum, v_uid, v_uid
    )
    ON CONFLICT (tenant_id, module_id) DO UPDATE SET
        display_name = EXCLUDED.display_name,
        description = EXCLUDED.description,
        manifest_text = EXCLUDED.manifest_text,
        manifest_json = EXCLUDED.manifest_json,
        checksum = EXCLUDED.checksum,
        updated_by = EXCLUDED.updated_by
    RETURNING screen_drafts.updated_at INTO v_updated_at;

    INSERT INTO platform.audit_logs (
        tenant_id, actor_user_id, actor_type, mcp_client_id,
        action, resource_type, resource_id, diff_json
    )
    VALUES (
        v_tid, v_uid,
        COALESCE(NULLIF(current_setting('app.actor_type', true), ''), 'human'),
        NULLIF(current_setting('app.mcp_client_id', true), ''),
        'module.draft.save', 'module', p_slug::text,
        jsonb_build_object(
            'status', CASE WHEN v_created THEN 'new' ELSE 'updated' END,
            'title', left(trim(p_display_name), 80),
            'checksum', left(v_checksum, 16)
        )
    );

    RETURN QUERY SELECT v_mod_id, v_updated_at,
        CASE WHEN v_created THEN 'new' ELSE 'updated' END;
END; $$;

-- 3. Publish the saved draft as the next patch version and remove the draft.
CREATE OR REPLACE FUNCTION security.publish_screen_draft(
    p_slug extensions.citext,
    p_expected_updated_at TIMESTAMPTZ
)
RETURNS TABLE (version_id UUID, version TEXT, published_at TIMESTAMPTZ)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, platform, security, application_engine, extensions, pg_temp AS $$
#variable_conflict use_column
DECLARE
    v_tid UUID := security.verified_tenant_id();
    v_uid UUID := security.verified_user_id();
    v_mod_id UUID;
    v_mod_vis TEXT;
    v_name TEXT;
    v_desc TEXT;
    v_manifest_text TEXT;
    v_manifest_json JSONB;
    v_checksum TEXT;
    v_updated_at TIMESTAMPTZ;
    v_major INT;
    v_minor INT;
    v_patch INT;
    v_new_version TEXT;
    v_ver_id UUID;
    v_published_at TIMESTAMPTZ;
BEGIN
    IF v_tid IS NULL OR v_uid IS NULL THEN
        RAISE EXCEPTION 'Unauthorized: invalid context';
    END IF;
    PERFORM security.require_permission('modules:manage');

    SELECT m.id, m.visibility INTO v_mod_id, v_mod_vis
    FROM application_engine.modules m
    WHERE m.slug = p_slug;

    IF v_mod_id IS NULL THEN
        RAISE EXCEPTION 'Screen draft not found';
    END IF;
    IF v_mod_vis <> 'private' OR NOT EXISTS (
        SELECT 1 FROM application_engine.module_grants
        WHERE module_id = v_mod_id AND tenant_id = v_tid
    ) THEN
        RAISE EXCEPTION 'Forbidden: module slug is owned by another scope or tenant';
    END IF;

    SELECT sd.display_name, sd.description, sd.manifest_text, sd.manifest_json, sd.checksum, sd.updated_at
      INTO v_name, v_desc, v_manifest_text, v_manifest_json, v_checksum, v_updated_at
    FROM application_engine.screen_drafts sd
    WHERE sd.tenant_id = v_tid AND sd.module_id = v_mod_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Screen draft not found';
    END IF;
    IF p_expected_updated_at IS NULL OR v_updated_at <> p_expected_updated_at THEN
        RAISE EXCEPTION 'Conflict: this screen draft was changed since it was read. Fetch the latest updated_at and retry.';
    END IF;

    SELECT COALESCE(NULLIF(split_part(mv.version, '.', 1), '')::int, 0),
           COALESCE(NULLIF(split_part(mv.version, '.', 2), '')::int, 0),
           COALESCE(NULLIF(split_part(mv.version, '.', 3), '')::int, 0)
      INTO v_major, v_minor, v_patch
    FROM application_engine.module_versions mv
    WHERE mv.module_id = v_mod_id
      AND mv.version ~ '^[0-9]+\.[0-9]+\.[0-9]+$'
    ORDER BY
        COALESCE(NULLIF(split_part(mv.version, '.', 1), '')::int, 0) DESC,
        COALESCE(NULLIF(split_part(mv.version, '.', 2), '')::int, 0) DESC,
        COALESCE(NULLIF(split_part(mv.version, '.', 3), '')::int, 0) DESC
    LIMIT 1;

    IF NOT FOUND THEN
        v_major := 1;
        v_minor := 0;
        v_patch := 0;
    ELSE
        v_patch := v_patch + 1;
    END IF;

    v_new_version := format('%s.%s.%s', v_major, v_minor, v_patch);

    INSERT INTO application_engine.module_versions (
        module_id, version, min_platform_version, manifest_schema_version,
        manifest_text, manifest_json, checksum, is_published, published_at
    )
    VALUES (
        v_mod_id, v_new_version, '1.0.0', '2.0',
        v_manifest_text, v_manifest_json, v_checksum, TRUE, NOW()
    )
    RETURNING id, module_versions.published_at INTO v_ver_id, v_published_at;

    INSERT INTO application_engine.tenant_installations (
        tenant_id, module_id, module_type, module_version_id, is_primary_blueprint, status
    )
    VALUES (v_tid, v_mod_id, 'addon', v_ver_id, FALSE, 'active')
    ON CONFLICT (tenant_id, module_id)
    DO UPDATE SET module_version_id = EXCLUDED.module_version_id, status = 'active';

    DELETE FROM application_engine.screen_drafts
    WHERE tenant_id = v_tid AND module_id = v_mod_id;

    INSERT INTO platform.audit_logs (
        tenant_id, actor_user_id, actor_type, mcp_client_id,
        action, resource_type, resource_id, diff_json
    )
    VALUES (
        v_tid, v_uid,
        COALESCE(NULLIF(current_setting('app.actor_type', true), ''), 'human'),
        NULLIF(current_setting('app.mcp_client_id', true), ''),
        'module.manifest.publish', 'module', p_slug::text,
        jsonb_build_object('version', v_new_version, 'visibility', 'private', 'from_draft', TRUE)
    );

    RETURN QUERY SELECT v_ver_id, v_new_version, v_published_at;
END; $$;

-- 4. Roll back a private screen to an older published version.
-- Newer published versions are marked deprecated so the active manifest loader picks the target again.
CREATE OR REPLACE FUNCTION security.rollback_screen_version(
    p_slug extensions.citext,
    p_version TEXT
)
RETURNS TABLE (version TEXT, version_id UUID, previous_version TEXT, status TEXT)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, platform, security, application_engine, extensions, pg_temp AS $$
#variable_conflict use_column
DECLARE
    v_tid UUID := security.verified_tenant_id();
    v_uid UUID := security.verified_user_id();
    v_mod_id UUID;
    v_mod_vis TEXT;
    v_target_id UUID;
    v_prev_id UUID;
    v_prev_version TEXT;
    v_t_major INT;
    v_t_minor INT;
    v_t_patch INT;
BEGIN
    IF v_tid IS NULL OR v_uid IS NULL THEN
        RAISE EXCEPTION 'Unauthorized: invalid context';
    END IF;
    PERFORM security.require_permission('modules:manage');

    IF p_version !~ '^[0-9]+\.[0-9]+\.[0-9]+$' THEN
        RAISE EXCEPTION 'Version must follow semver X.Y.Z';
    END IF;

    SELECT m.id, m.visibility INTO v_mod_id, v_mod_vis
    FROM application_engine.modules m
    WHERE m.slug = p_slug;

    IF v_mod_id IS NULL THEN
        RAISE EXCEPTION 'Screen not found';
    END IF;
    IF v_mod_vis <> 'private' OR NOT EXISTS (
        SELECT 1 FROM application_engine.module_grants
        WHERE module_id = v_mod_id AND tenant_id = v_tid
    ) THEN
        RAISE EXCEPTION 'Forbidden: module slug is owned by another scope or tenant';
    END IF;

    SELECT ti.module_version_id, mv.version
      INTO v_prev_id, v_prev_version
    FROM application_engine.tenant_installations ti
    JOIN application_engine.module_versions mv ON mv.id = ti.module_version_id
    WHERE ti.tenant_id = v_tid
      AND ti.module_id = v_mod_id
      AND ti.module_type = 'addon'
      AND ti.status = 'active'
    FOR UPDATE OF ti;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Screen is not installed';
    END IF;

    SELECT mv.id INTO v_target_id
    FROM application_engine.module_versions mv
    WHERE mv.module_id = v_mod_id
      AND mv.version = p_version
      AND mv.is_published = TRUE
      AND mv.manifest_schema_version = '2.0';

    IF v_target_id IS NULL THEN
        RAISE EXCEPTION 'Screen version not found';
    END IF;

    IF v_prev_id = v_target_id THEN
        RETURN QUERY SELECT p_version, v_target_id, v_prev_version, 'unchanged'::text;
        RETURN;
    END IF;

    v_t_major := split_part(p_version, '.', 1)::int;
    v_t_minor := split_part(p_version, '.', 2)::int;
    v_t_patch := split_part(p_version, '.', 3)::int;

    UPDATE application_engine.module_versions mv
       SET deprecated_at = CASE WHEN mv.id = v_target_id THEN NULL ELSE COALESCE(mv.deprecated_at, NOW()) END
     WHERE mv.module_id = v_mod_id
       AND mv.is_published = TRUE
       AND mv.manifest_schema_version = '2.0'
       AND mv.version ~ '^[0-9]+\.[0-9]+\.[0-9]+$'
       AND (
            split_part(mv.version, '.', 1)::int,
            split_part(mv.version, '.', 2)::int,
            split_part(mv.version, '.', 3)::int
       ) >= (v_t_major, v_t_minor, v_t_patch);

    UPDATE application_engine.tenant_installations ti
       SET module_version_id = v_target_id
     WHERE ti.tenant_id = v_tid
       AND ti.module_id = v_mod_id
       AND ti.module_type = 'addon';

    INSERT INTO platform.audit_logs (
        tenant_id, actor_user_id, actor_type, mcp_client_id,
        action, resource_type, resource_id, diff_json
    )
    VALUES (
        v_tid, v_uid,
        COALESCE(NULLIF(current_setting('app.actor_type', true), ''), 'human'),
        NULLIF(current_setting('app.mcp_client_id', true), ''),
        'module.version.rollback', 'module', p_slug::text,
        jsonb_build_object('from_version', v_prev_version, 'to_version', p_version)
    );

    RETURN QUERY SELECT p_version, v_target_id, v_prev_version, 'rolled_back'::text;
END; $$;

REVOKE ALL ON FUNCTION security.save_screen_draft(extensions.citext, text, text, text, timestamptz)
    FROM PUBLIC, moduiq_auth, moduiq_worker, moduiq_readonly;
REVOKE ALL ON FUNCTION security.publish_screen_draft(extensions.citext, timestamptz)
    FROM PUBLIC, moduiq_auth, moduiq_worker, moduiq_readonly;
REVOKE ALL ON FUNCTION security.rollback_screen_version(extensions.citext, text)
    FROM PUBLIC, moduiq_auth, moduiq_worker, moduiq_readonly;

GRANT EXECUTE ON FUNCTION security.save_screen_draft(extensions.citext, text, text, text, timestamptz)
    TO moduiq_runtime;
GRANT EXECUTE ON FUNCTION security.publish_screen_draft(extensions.citext, timestamptz)
    TO moduiq_runtime;
GRANT EXECUTE ON FUNCTION security.rollback_screen_version(extensions.citext, text)
    TO moduiq_runtime;

RESET ROLE;
