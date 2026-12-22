-- Nexora OS Phase 1A v2.8 — Marketplace Catalog, Visibility & Grants
SET ROLE moduiq_migrator;
SET search_path = platform, application_engine, extensions, pg_catalog;

CREATE TABLE application_engine.modules (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    slug extensions.citext NOT NULL UNIQUE CHECK (slug::text ~ '^[a-z0-9][a-z0-9_-]{1,62}$'),
    module_type TEXT NOT NULL CHECK (module_type IN ('blueprint', 'addon')),
    visibility TEXT NOT NULL DEFAULT 'public' CHECK (visibility IN ('public', 'private')),
    display_name TEXT NOT NULL,
    description TEXT NOT NULL,
    is_paid BOOLEAN NOT NULL DEFAULT FALSE,
    monthly_price_amount NUMERIC(19, 4) NOT NULL DEFAULT 0.0000 CHECK (monthly_price_amount >= 0),
    currency CHAR(3) NOT NULL DEFAULT 'AED',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_modules_id_type UNIQUE (id, module_type)
);

CREATE TABLE application_engine.module_grants (
    module_id UUID NOT NULL REFERENCES application_engine.modules(id) ON DELETE CASCADE,
    tenant_id UUID NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
    granted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (module_id, tenant_id)
);

CREATE TABLE application_engine.module_versions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    module_id UUID NOT NULL REFERENCES application_engine.modules(id) ON DELETE CASCADE,
    version TEXT NOT NULL,
    min_platform_version TEXT NOT NULL,
    max_platform_version TEXT,
    manifest_schema_version TEXT NOT NULL DEFAULT '1.0',
    dependencies JSONB NOT NULL DEFAULT '[]'::jsonb,
    manifest_text TEXT NOT NULL,
    manifest_json JSONB NOT NULL,
    checksum TEXT NOT NULL,
    is_published BOOLEAN NOT NULL DEFAULT FALSE,
    published_at TIMESTAMPTZ,
    deprecated_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (module_id, version),
    CONSTRAINT uq_module_versions_module_id UNIQUE (module_id, id)
);

CREATE OR REPLACE FUNCTION application_engine.validate_module_version_manifest()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
    IF encode(extensions.digest(convert_to(NEW.manifest_text, 'UTF8'), 'sha256'), 'hex') <> NEW.checksum THEN
        RAISE EXCEPTION 'Manifest checksum mismatch';
    END IF;
    IF NEW.manifest_json <> NEW.manifest_text::jsonb THEN
        RAISE EXCEPTION 'manifest_json does not match canonical manifest_text';
    END IF;
    RETURN NEW;
END; $$;

CREATE TRIGGER trg_validate_manifest
    BEFORE INSERT OR UPDATE ON application_engine.module_versions
    FOR EACH ROW EXECUTE FUNCTION application_engine.validate_module_version_manifest();

CREATE OR REPLACE FUNCTION application_engine.enforce_published_version_immutable()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
    IF OLD.is_published THEN
        IF NEW.module_id IS DISTINCT FROM OLD.module_id
           OR NEW.version IS DISTINCT FROM OLD.version
           OR NEW.min_platform_version IS DISTINCT FROM OLD.min_platform_version
           OR NEW.max_platform_version IS DISTINCT FROM OLD.max_platform_version
           OR NEW.manifest_schema_version IS DISTINCT FROM OLD.manifest_schema_version
           OR NEW.dependencies IS DISTINCT FROM OLD.dependencies
           OR NEW.manifest_text IS DISTINCT FROM OLD.manifest_text
           OR NEW.manifest_json IS DISTINCT FROM OLD.manifest_json
           OR NEW.checksum IS DISTINCT FROM OLD.checksum
           OR NEW.is_published IS DISTINCT FROM OLD.is_published
           OR NEW.published_at IS DISTINCT FROM OLD.published_at THEN
            RAISE EXCEPTION 'Published module_versions are immutable (only deprecated_at may change)';
        END IF;
    END IF;
    RETURN NEW;
END; $$;

CREATE TRIGGER trg_immutable_published_version
    BEFORE UPDATE ON application_engine.module_versions
    FOR EACH ROW EXECUTE FUNCTION application_engine.enforce_published_version_immutable();

CREATE TABLE application_engine.tenant_installations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
    module_id UUID NOT NULL,
    module_type TEXT NOT NULL CHECK (module_type IN ('blueprint', 'addon')),
    module_version_id UUID NOT NULL,
    is_primary_blueprint BOOLEAN NOT NULL DEFAULT FALSE,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled', 'uninstalled')),
    installed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (tenant_id, module_id),
    CONSTRAINT fk_install_module_type
        FOREIGN KEY (module_id, module_type) REFERENCES application_engine.modules (id, module_type),
    CONSTRAINT fk_install_module_version
        FOREIGN KEY (module_id, module_version_id) REFERENCES application_engine.module_versions (module_id, id),
    CONSTRAINT chk_primary_must_be_blueprint
        CHECK (NOT is_primary_blueprint OR module_type = 'blueprint')
);

CREATE UNIQUE INDEX uq_tenant_single_primary_blueprint
    ON application_engine.tenant_installations (tenant_id)
    WHERE is_primary_blueprint = TRUE;

-- Seed BEFORE enabling FORCE RLS
INSERT INTO application_engine.modules (slug, module_type, visibility, display_name, description, is_paid)
VALUES
    ('fleet', 'blueprint', 'public', 'Fleet & Logistics', 'Vehicles, drivers, trips, maintenance logs, and renewal tracking.', FALSE),
    ('education', 'blueprint', 'public', 'Education & Academy', 'Leads, students, courses, batches, enrollments, and attendance.', FALSE)
ON CONFLICT (slug) DO NOTHING;

INSERT INTO application_engine.module_versions
    (module_id, version, min_platform_version, manifest_text, manifest_json, checksum, is_published, published_at)
SELECT
    mod.id, '1.0.0', '1.0.0', m.manifest_text, m.manifest_text::jsonb,
    encode(extensions.digest(convert_to(m.manifest_text, 'UTF8'), 'sha256'), 'hex'),
    TRUE, NOW()
FROM application_engine.modules mod
JOIN (VALUES
    ('fleet'::extensions.citext, '{"objects":["vehicles","drivers","trips","maintenance_logs","fuel_expenses"],"relationships":[{"from":"vehicles","to":"trips","type":"1:N"}]}'),
    ('education'::extensions.citext, '{"objects":["leads","students","courses","batches","enrollments"],"relationships":[{"from":"courses","to":"batches","type":"1:N"}]}')
) AS m(slug, manifest_text) ON mod.slug = m.slug
ON CONFLICT (module_id, version) DO NOTHING;

-- FORCE RLS
ALTER TABLE application_engine.module_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE application_engine.module_grants FORCE ROW LEVEL SECURITY;
CREATE POLICY migrator_all ON application_engine.module_grants FOR ALL TO moduiq_migrator USING (true) WITH CHECK (true);
CREATE POLICY module_grants_tenant_select ON application_engine.module_grants
    FOR SELECT TO moduiq_runtime, moduiq_worker, moduiq_readonly
    USING (tenant_id = (SELECT security.verified_tenant_id()));

ALTER TABLE application_engine.modules ENABLE ROW LEVEL SECURITY;
ALTER TABLE application_engine.modules FORCE ROW LEVEL SECURITY;
CREATE POLICY migrator_all ON application_engine.modules FOR ALL TO moduiq_migrator USING (true) WITH CHECK (true);
CREATE POLICY modules_visible ON application_engine.modules
    FOR SELECT TO moduiq_runtime, moduiq_worker, moduiq_readonly
    USING (
        visibility = 'public'
        OR EXISTS (
            SELECT 1 FROM application_engine.module_grants g
            WHERE g.module_id = modules.id
              AND g.tenant_id = (SELECT security.verified_tenant_id())
        )
    );

ALTER TABLE application_engine.module_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE application_engine.module_versions FORCE ROW LEVEL SECURITY;
CREATE POLICY migrator_all ON application_engine.module_versions FOR ALL TO moduiq_migrator USING (true) WITH CHECK (true);
CREATE POLICY published_visible_versions_only ON application_engine.module_versions
    FOR SELECT TO moduiq_runtime, moduiq_worker, moduiq_readonly
    USING (
        is_published = TRUE
        AND EXISTS (
            SELECT 1 FROM application_engine.modules m
            WHERE m.id = module_versions.module_id
              AND (
                  m.visibility = 'public'
                  OR EXISTS (
                      SELECT 1 FROM application_engine.module_grants g
                      WHERE g.module_id = m.id
                        AND g.tenant_id = (SELECT security.verified_tenant_id())
                  )
              )
        )
    );

ALTER TABLE application_engine.tenant_installations ENABLE ROW LEVEL SECURITY;
ALTER TABLE application_engine.tenant_installations FORCE ROW LEVEL SECURITY;
CREATE POLICY migrator_all ON application_engine.tenant_installations FOR ALL TO moduiq_migrator USING (true) WITH CHECK (true);
CREATE POLICY tenant_install_select ON application_engine.tenant_installations
    FOR SELECT TO moduiq_runtime, moduiq_worker, moduiq_readonly
    USING (tenant_id = (SELECT security.verified_tenant_id()));

-- Grants (including moduiq_security_definer)
GRANT USAGE ON SCHEMA application_engine TO moduiq_security_definer, moduiq_runtime, moduiq_worker, moduiq_readonly;
GRANT SELECT ON application_engine.modules, application_engine.module_grants,
    application_engine.module_versions TO moduiq_security_definer;
GRANT SELECT, INSERT ON application_engine.tenant_installations TO moduiq_security_definer;
GRANT SELECT ON application_engine.modules, application_engine.module_grants,
    application_engine.module_versions, application_engine.tenant_installations
    TO moduiq_runtime, moduiq_worker, moduiq_readonly;
