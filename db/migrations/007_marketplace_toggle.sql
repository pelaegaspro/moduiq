-- ModuIQ Phase 1C — Marketplace Add-on Seed & Least-Privilege Toggle Function
-- Run as neondb_owner with -v ON_ERROR_STOP=1 after 000–006.

SET ROLE moduiq_migrator;
SET search_path = platform, application_engine, security, extensions, pg_catalog;

-- 1. Allow moduiq_security_definer to toggle existing tenant_installations status
GRANT UPDATE (status, module_version_id) ON application_engine.tenant_installations
    TO moduiq_security_definer;

-- 2. Seed starter public add-on modules (idempotent)
INSERT INTO application_engine.modules
    (slug, module_type, visibility, display_name, description, is_paid, monthly_price_amount, currency)
VALUES
    ('whatsapp_ai', 'addon', 'public', 'WhatsApp AI Qualifier', 'Automated Meta Ads & WhatsApp lead scoring, intent detection, and smart reply drafts.', FALSE, 0.0000, 'AED'),
    ('vat_invoicing', 'addon', 'public', 'AED / VAT Invoicing', 'UAE 5% VAT-compliant quotes, tax invoices, payment tracking, and PDF archive hooks.', FALSE, 0.0000, 'AED'),
    ('n8n_automations', 'addon', 'public', 'n8n Workflow Bridge', 'Unlimited self-hosted n8n webhook triggers, follow-up drips, and CRM event sync.', TRUE, 149.0000, 'AED')
ON CONFLICT (slug) DO NOTHING;

INSERT INTO application_engine.module_versions
    (module_id, version, min_platform_version, manifest_text, manifest_json, checksum, is_published, published_at)
SELECT
    mod.id, '1.0.0', '1.0.0', m.manifest_text, m.manifest_text::jsonb,
    encode(extensions.digest(convert_to(m.manifest_text, 'UTF8'), 'sha256'), 'hex'),
    TRUE, NOW()
FROM application_engine.modules mod
JOIN (VALUES
    ('whatsapp_ai'::extensions.citext, '{"capabilities":["whatsapp_ingest","ai_lead_score"]}'),
    ('vat_invoicing'::extensions.citext, '{"capabilities":["quotes","vat_5_percent","invoices_aed"]}'),
    ('n8n_automations'::extensions.citext, '{"capabilities":["webhooks","drip_followups","event_sync"]}')
) AS m(slug, manifest_text) ON mod.slug = m.slug
ON CONFLICT (module_id, version) DO NOTHING;

-- 3. SECURITY DEFINER toggle function (owned strictly by moduiq_security_definer)
SET ROLE moduiq_security_definer;

CREATE OR REPLACE FUNCTION security.toggle_tenant_module(
    p_module_slug extensions.citext,
    p_enable BOOLEAN
)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, platform, application_engine, security, extensions, pg_temp AS $$
DECLARE
    v_tid UUID;
    v_module RECORD;
    v_version_id UUID;
    v_existing RECORD;
    v_plan TEXT;
    v_new_status TEXT;
BEGIN
    v_tid := security.lock_tenant();
    PERFORM security.require_permission('modules:manage');

    SELECT id, slug::text AS slug, module_type, visibility, is_paid
    INTO v_module
    FROM application_engine.modules
    WHERE slug = p_module_slug
      AND (
          visibility = 'public'
          OR EXISTS (
              SELECT 1 FROM application_engine.module_grants g
              WHERE g.module_id = modules.id AND g.tenant_id = v_tid
          )
      );

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Module not found or not available for this tenant';
    END IF;

    SELECT id INTO v_version_id
    FROM application_engine.module_versions
    WHERE module_id = v_module.id
      AND is_published = TRUE
      AND deprecated_at IS NULL
    ORDER BY published_at DESC NULLS LAST, created_at DESC
    LIMIT 1;

    IF v_version_id IS NULL THEN
        RAISE EXCEPTION 'No published version available for module';
    END IF;

    SELECT id, is_primary_blueprint, status INTO v_existing
    FROM application_engine.tenant_installations
    WHERE tenant_id = v_tid AND module_id = v_module.id
    FOR UPDATE;

    IF p_enable THEN
        IF v_module.is_paid THEN
            SELECT plan_code INTO v_plan FROM platform.subscriptions WHERE tenant_id = v_tid;
            IF COALESCE(v_plan, 'starter') = 'starter' THEN
                RAISE EXCEPTION 'Upgrade required: paid module requires growth or enterprise plan';
            END IF;
        END IF;

        v_new_status := 'active';
        IF v_existing.id IS NULL THEN
            INSERT INTO application_engine.tenant_installations
                (tenant_id, module_id, module_type, module_version_id, is_primary_blueprint, status)
            VALUES
                (v_tid, v_module.id, v_module.module_type, v_version_id, FALSE, 'active');
        ELSE
            UPDATE application_engine.tenant_installations
            SET status = 'active', module_version_id = v_version_id
            WHERE id = v_existing.id;
        END IF;

        PERFORM security.write_audit_event(
            'module.enable', 'module', v_module.id::text,
            jsonb_build_object('slug', v_module.slug)
        );
    ELSE
        IF v_existing.id IS NULL THEN
            RAISE EXCEPTION 'Module is not installed';
        END IF;
        IF v_existing.is_primary_blueprint THEN
            RAISE EXCEPTION 'Primary blueprint module cannot be disabled';
        END IF;

        v_new_status := 'disabled';
        UPDATE application_engine.tenant_installations
        SET status = 'disabled'
        WHERE id = v_existing.id;

        PERFORM security.write_audit_event(
            'module.disable', 'module', v_module.id::text,
            jsonb_build_object('slug', v_module.slug)
        );
    END IF;

    RETURN v_new_status;
END; $$;

REVOKE ALL ON FUNCTION security.toggle_tenant_module(extensions.citext, BOOLEAN) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.toggle_tenant_module(extensions.citext, BOOLEAN) TO moduiq_runtime;

RESET ROLE;
