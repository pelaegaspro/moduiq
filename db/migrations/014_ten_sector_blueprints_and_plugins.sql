-- ModuIQ — 10 Predefined Business Model Blueprints + Automatic Built-in Feature Provisioning
-- Run as neondb_owner with -v ON_ERROR_STOP=1 after 000–013.
-- Predefined sector screens are installed automatically during security.onboard_tenant(...)
-- (NOT dumped as manual clutter in Marketplace). Preserves FORCE RLS and immutability.

SET ROLE moduiq_migrator;
SET search_path = crm, platform, application_engine, security, extensions, pg_catalog;

-- 1. Seed 5 new predefined business model blueprints (idempotent)
INSERT INTO application_engine.modules
    (slug, module_type, visibility, display_name, description, is_paid, monthly_price_amount, currency)
VALUES
    ('ecommerce', 'blueprint', 'public', 'E-commerce & D2C',
     'Abandoned checkouts, COD verification, prepaid conversion, courier tracking, NDR exceptions, and returns.',
     FALSE, 0.0000, 'AED'),
    ('saas_agency', 'blueprint', 'public', 'B2B SaaS & Agencies',
     'Discovery, scoping, SOW & retainer tracking, buying committee roles, delivery handoff, and renewals.',
     FALSE, 0.0000, 'AED'),
    ('hospitality', 'blueprint', 'public', 'Hospitality, Travel & Events',
     'Guest inquiries, itineraries, deposit tracking, passport/visa compliance, VIP tiers, and post-stay feedback.',
     FALSE, 0.0000, 'AED'),
    ('auto_field_services', 'blueprint', 'public', 'Automotive & Field Services',
     'Vehicle sales, rentals, test drives, HVAC/AMC contracts, technician dispatch, and digital job cards.',
     FALSE, 0.0000, 'AED'),
    ('finance_legal', 'blueprint', 'public', 'Finance, Legal & Insurance',
     'Client intake, conflict checks, KYC/AML verification, retainers, policy renewals, and compliance tracking.',
     FALSE, 0.0000, 'AED')
ON CONFLICT (slug) DO NOTHING;

-- 2. Publish blueprint manifests (v1.0.0)
WITH defs(slug, version, manifest_text) AS (
    VALUES
    ('ecommerce'::extensions.citext, '1.0.0', $json${
      "sector_key": "ecommerce",
      "sector_label": "E-commerce & D2C",
      "record_label_singular": "Order",
      "record_label_plural": "Orders",
      "pipeline_label": "Orders & Recovery",
      "tasks_label": "COD & Delivery Follow-ups",
      "compliance_tags": ["UAE 5% VAT", "India GST / E-way", "COD Verification", "WhatsApp Opt-in"],
      "stages": [
        { "key": "new", "label": "Abandoned Cart", "dot": "bg-sky-500" },
        { "key": "qualified", "label": "COD Unverified", "dot": "bg-indigo-500" },
        { "key": "proposal", "label": "Confirmed / Prepaid", "dot": "bg-amber-500" },
        { "key": "negotiation", "label": "Out for Delivery", "dot": "bg-orange-500" },
        { "key": "won", "label": "Delivered", "dot": "bg-emerald-500" },
        { "key": "lost", "label": "RTO / Returned", "dot": "bg-zinc-400" }
      ],
      "custom_fields": [
        { "key": "order_id", "label": "Order ID", "type": "text", "placeholder": "#ORD-4821" },
        { "key": "payment_method", "label": "Payment Method", "type": "text", "placeholder": "COD / Prepaid / UPI" },
        { "key": "awb_tracking", "label": "AWB / Courier", "type": "text", "placeholder": "Aramex / Shiprocket" },
        { "key": "rto_risk", "label": "RTO Risk", "type": "text", "placeholder": "Low / Medium / High" }
      ],
      "kpis": [
        { "id": "leads_total", "label": "Active Orders", "hint": "Carts, COD & in-transit" },
        { "id": "ai_qualified", "label": "Verified / Ready", "hint": "Confirmed or score >= 70" },
        { "id": "pipeline_aed", "label": "Order Value (AED)", "hint": "Gross active order value" },
        { "id": "tasks_due", "label": "COD & NDR Queue", "hint": "Calls & exceptions due" }
      ],
      "automations": [
        "Instant COD confirmation & prepaid link nudge",
        "30-minute abandoned checkout recovery",
        "Proactive delivery & NDR reschedule alerts"
      ]
    }$json$),
    ('saas_agency'::extensions.citext, '1.0.0', $json${
      "sector_key": "saas_agency",
      "sector_label": "B2B SaaS & Agencies",
      "record_label_singular": "Deal",
      "record_label_plural": "Deals",
      "pipeline_label": "Sales Pipeline",
      "tasks_label": "Follow-ups & Renewals",
      "compliance_tags": ["TRN / GSTIN", "SOW & MSA", "Reverse Charge", "Multi-Currency"],
      "stages": [
        { "key": "new", "label": "Lead", "dot": "bg-sky-500" },
        { "key": "qualified", "label": "Discovery", "dot": "bg-indigo-500" },
        { "key": "proposal", "label": "Scoping", "dot": "bg-amber-500" },
        { "key": "negotiation", "label": "Proposal / SOW", "dot": "bg-orange-500" },
        { "key": "won", "label": "Closed-Won", "dot": "bg-emerald-500" },
        { "key": "lost", "label": "Closed-Lost", "dot": "bg-zinc-400" }
      ],
      "custom_fields": [
        { "key": "billing_model", "label": "Billing Model", "type": "text", "placeholder": "Retainer / ARR / Fixed Fee" },
        { "key": "mrr_aed", "label": "Monthly Value (AED)", "type": "text", "placeholder": "15000" },
        { "key": "renewal_date", "label": "Renewal Date", "type": "date" },
        { "key": "sow_status", "label": "SOW Status", "type": "text", "placeholder": "Draft / Review / Signed" }
      ],
      "kpis": [
        { "id": "leads_total", "label": "Active Deals", "hint": "Inbound & outbound" },
        { "id": "ai_qualified", "label": "Discovery Qualified", "hint": "ICP fit or score >= 70" },
        { "id": "pipeline_aed", "label": "Pipeline Value (AED)", "hint": "TCV & recurring deals" },
        { "id": "tasks_due", "label": "Action Items", "hint": "Proposals, QBRs & renewals" }
      ],
      "automations": [
        "Closed-Won to onboarding & billing handoff",
        "AI inbound qualification & routing",
        "90 / 60 / 30-day renewal reminders"
      ]
    }$json$),
    ('hospitality'::extensions.citext, '1.0.0', $json${
      "sector_key": "hospitality",
      "sector_label": "Hospitality, Travel & Events",
      "record_label_singular": "Booking",
      "record_label_plural": "Bookings",
      "pipeline_label": "Bookings Pipeline",
      "tasks_label": "Guest & Visa Tasks",
      "compliance_tags": ["UAE 5% VAT", "Tourism Dirham", "Passport 6-Mo Rule", "Visa Tracking"],
      "stages": [
        { "key": "new", "label": "New Inquiry", "dot": "bg-sky-500" },
        { "key": "qualified", "label": "Qualified", "dot": "bg-indigo-500" },
        { "key": "proposal", "label": "Itinerary Sent", "dot": "bg-amber-500" },
        { "key": "negotiation", "label": "Deposit Pending", "dot": "bg-orange-500" },
        { "key": "won", "label": "Confirmed", "dot": "bg-emerald-500" },
        { "key": "lost", "label": "Cancelled", "dot": "bg-zinc-400" }
      ],
      "custom_fields": [
        { "key": "travel_date", "label": "Check-in / Event Date", "type": "date" },
        { "key": "guest_count", "label": "Guests / Covers", "type": "text", "placeholder": "4 Adults, 2 Kids" },
        { "key": "vip_tier", "label": "VIP Tier", "type": "text", "placeholder": "Standard / Gold / VVIP" },
        { "key": "visa_status", "label": "Visa Status", "type": "text", "placeholder": "Not Needed / Pending / Approved" }
      ],
      "kpis": [
        { "id": "leads_total", "label": "Booking Inquiries", "hint": "Leisure, corporate & events" },
        { "id": "ai_qualified", "label": "Quote Ready", "hint": "Dates & budget confirmed" },
        { "id": "pipeline_aed", "label": "Booking Value (AED)", "hint": "Incl. packages & deposits" },
        { "id": "tasks_due", "label": "Guest Checklist", "hint": "Deposits, visas & follow-ups" }
      ],
      "automations": [
        "Instant EN/AR concierge inquiry reply",
        "48-hour deposit & reservation reminders",
        "Passport validity & visa checklist alerts"
      ]
    }$json$),
    ('auto_field_services'::extensions.citext, '1.0.0', $json${
      "sector_key": "auto_field_services",
      "sector_label": "Automotive & Field Services",
      "record_label_singular": "Job / Inquiry",
      "record_label_plural": "Jobs & Inquiries",
      "pipeline_label": "Sales & Service Board",
      "tasks_label": "Dispatch & AMC Tasks",
      "compliance_tags": ["RTA / Salik", "FTA VAT", "AMC SLA", "Digital Job Cards"],
      "stages": [
        { "key": "new", "label": "Request / Inquiry", "dot": "bg-sky-500" },
        { "key": "qualified", "label": "Matched / Triaged", "dot": "bg-indigo-500" },
        { "key": "proposal", "label": "Slot / Quote Sent", "dot": "bg-amber-500" },
        { "key": "negotiation", "label": "Dispatched / Docs", "dot": "bg-orange-500" },
        { "key": "won", "label": "Completed / Handover", "dot": "bg-emerald-500" },
        { "key": "lost", "label": "Closed / Cancelled", "dot": "bg-zinc-400" }
      ],
      "custom_fields": [
        { "key": "vin_or_asset", "label": "VIN / Asset Serial", "type": "text", "placeholder": "VIN or HVAC Unit ID" },
        { "key": "site_address", "label": "Site / Branch", "type": "text", "placeholder": "Al Quoz, Dubai" },
        { "key": "amc_expiry", "label": "AMC / Warranty Expiry", "type": "date" },
        { "key": "technician", "label": "Assigned Tech / Rep", "type": "text", "placeholder": "Technician name" }
      ],
      "kpis": [
        { "id": "leads_total", "label": "Active Jobs", "hint": "Sales, rentals & service" },
        { "id": "ai_qualified", "label": "Ready to Dispatch", "hint": "Slot or quote confirmed" },
        { "id": "pipeline_aed", "label": "Pipeline Value (AED)", "hint": "Quotes & AMC contracts" },
        { "id": "tasks_due", "label": "Pending Dispatch", "hint": "Open SLA & PM tasks" }
      ],
      "automations": [
        "Dubizzle / Meta lead instant slot booking",
        "60 / 30 / 7-day AMC renewal reminders",
        "Emergency SLA breach supervisor escalation"
      ]
    }$json$),
    ('finance_legal'::extensions.citext, '1.0.0', $json${
      "sector_key": "finance_legal",
      "sector_label": "Finance, Legal & Insurance",
      "record_label_singular": "Client",
      "record_label_plural": "Clients",
      "pipeline_label": "Advisory & Policy Pipeline",
      "tasks_label": "Compliance & Renewals",
      "compliance_tags": ["KYC / AML", "DIFC / ADGM", "UAE DNFBP / goAML", "IRDAI / DPDP"],
      "stages": [
        { "key": "new", "label": "Client Intake", "dot": "bg-sky-500" },
        { "key": "qualified", "label": "Conflict Check", "dot": "bg-indigo-500" },
        { "key": "proposal", "label": "KYC / AML Gate", "dot": "bg-amber-500" },
        { "key": "negotiation", "label": "Quote & Retainer", "dot": "bg-orange-500" },
        { "key": "won", "label": "Active / Bound", "dot": "bg-emerald-500" },
        { "key": "lost", "label": "Declined / Expired", "dot": "bg-zinc-400" }
      ],
      "custom_fields": [
        { "key": "id_tax_no", "label": "Emirates ID / PAN / TRN", "type": "text", "placeholder": "784-... or TRN" },
        { "key": "kyc_status", "label": "KYC / AML Status", "type": "text", "placeholder": "Pending / Verified / EDD" },
        { "key": "case_policy_no", "label": "Policy / Matter No.", "type": "text", "placeholder": "POL-2026-104" },
        { "key": "renewal_date", "label": "Renewal / Hearing Date", "type": "date" }
      ],
      "kpis": [
        { "id": "leads_total", "label": "Active Clients", "hint": "Matters, policies & intakes" },
        { "id": "ai_qualified", "label": "KYC Cleared", "hint": "Verified or score >= 70" },
        { "id": "pipeline_aed", "label": "Retainer / Premium (AED)", "hint": "Active advisory value" },
        { "id": "tasks_due", "label": "Filings & Renewals", "hint": "Deadlines & doc chases" }
      ],
      "automations": [
        "90 / 45 / 30-day policy & filing reminders",
        "Automated KYC document follow-ups",
        "SLA escalation for stalled reviews"
      ]
    }$json$)
)
INSERT INTO application_engine.module_versions
    (module_id, version, min_platform_version, manifest_schema_version, manifest_text, manifest_json, checksum, is_published, published_at)
SELECT
    m.id, d.version, '1.0.0', '1.0', d.manifest_text, d.manifest_text::jsonb,
    encode(extensions.digest(convert_to(d.manifest_text, 'UTF8'), 'sha256'), 'hex'),
    TRUE, NOW()
FROM defs d
JOIN application_engine.modules m ON m.slug = d.slug
ON CONFLICT (module_id, version) DO NOTHING;

-- 3. Seed 5 Predefined Built-In Sector Screens (visibility='private' OR internal built-in addons
--    installed automatically by security.onboard_tenant — NOT shown as manual Marketplace clutter!)
INSERT INTO application_engine.modules
    (slug, module_type, visibility, display_name, description, is_paid, monthly_price_amount, currency)
VALUES
    ('cod_ndr_tracker', 'addon', 'private', 'COD & Returns Tracker',
     'Track unverified cash-on-delivery orders, delivery exceptions, and return requests.',
     FALSE, 0.0000, 'AED'),
    ('retainer_renewals', 'addon', 'private', 'Retainers & Renewals',
     'Track client retainers, contract values, and upcoming renewal dates.',
     FALSE, 0.0000, 'AED'),
    ('guest_bookings', 'addon', 'private', 'Bookings & Deposits',
     'Manage confirmed dates, guest counts, deposit status, and travel document checks.',
     FALSE, 0.0000, 'AED'),
    ('amc_job_cards', 'addon', 'private', 'AMC & Job Cards',
     'Track preventive maintenance contracts, site visits, and technician assignments.',
     FALSE, 0.0000, 'AED'),
    ('kyc_compliance', 'addon', 'private', 'KYC & Policy Renewals',
     'Track client verification status, policy or matter numbers, and renewal deadlines.',
     FALSE, 0.0000, 'AED')
ON CONFLICT (slug) DO NOTHING;

WITH addon_defs(slug, manifest_text) AS (
    VALUES
    ('cod_ndr_tracker'::extensions.citext, '{"schema_version":"2.0","module_slug":"cod_ndr_tracker","title":"COD & Returns Tracker","description":"Verify COD orders, resolve delivery exceptions, and cut return rates.","icon":"package","statuses":[{"key":"unverified","label":"Unverified"},{"key":"confirmed","label":"Confirmed"},{"key":"ndr_action","label":"Needs Action"},{"key":"returned","label":"Returned"}],"fields":[{"key":"order_ref","label":"Order ID","type":"text","required":true},{"key":"courier","label":"Courier","type":"select","options":["Aramex","Shiprocket","Delhivery","DHL","Local Fleet"],"required":true},{"key":"order_value_aed","label":"Order Value (AED)","type":"currency_aed","required":false},{"key":"issue_reason","label":"Exception Reason","type":"text","required":false}],"widgets":[{"id":"kpi_total","type":"kpi_card","title":"Total Orders","metric":"count"},{"id":"kpi_value","type":"kpi_card","title":"Total Order Value","metric":"sum_currency","field":"order_value_aed"},{"id":"chart_status","type":"chart_bar","title":"Orders by Status","group_by":"status"},{"id":"table_main","type":"data_table","title":"COD Orders"},{"id":"board_main","type":"kanban_board","title":"Verification Board"}]}'),
    ('retainer_renewals'::extensions.citext, '{"schema_version":"2.0","module_slug":"retainer_renewals","title":"Retainers & Renewals","description":"Monitor active client retainers, monthly revenue, and upcoming renewals.","icon":"briefcase","statuses":[{"key":"active","label":"Active"},{"key":"renewal_due","label":"Renewal Due"},{"key":"negotiating","label":"Negotiating"},{"key":"churned","label":"Churned"}],"fields":[{"key":"client_name","label":"Client","type":"text","required":true},{"key":"monthly_fee_aed","label":"Monthly Fee (AED)","type":"currency_aed","required":false},{"key":"renewal_date","label":"Renewal Date","type":"date","required":false},{"key":"health","label":"Account Health","type":"select","options":["Healthy","Watch","At Risk"],"required":true}],"widgets":[{"id":"kpi_total","type":"kpi_card","title":"Active Accounts","metric":"count"},{"id":"kpi_mrr","type":"kpi_card","title":"Monthly Value","metric":"sum_currency","field":"monthly_fee_aed"},{"id":"chart_status","type":"chart_bar","title":"Accounts by Status","group_by":"status"},{"id":"table_main","type":"data_table","title":"Retainers"},{"id":"board_main","type":"kanban_board","title":"Renewal Board"}]}'),
    ('guest_bookings'::extensions.citext, '{"schema_version":"2.0","module_slug":"guest_bookings","title":"Bookings & Deposits","description":"Track confirmed bookings, deposits, guest counts, and document status.","icon":"building","statuses":[{"key":"hold","label":"On Hold"},{"key":"deposit_paid","label":"Deposit Paid"},{"key":"confirmed","label":"Confirmed"},{"key":"completed","label":"Completed"}],"fields":[{"key":"guest_name","label":"Guest / Group","type":"text","required":true},{"key":"event_date","label":"Check-in / Date","type":"date","required":false},{"key":"deposit_aed","label":"Deposit (AED)","type":"currency_aed","required":false},{"key":"vip_tier","label":"Tier","type":"select","options":["Standard","Gold","VVIP"],"required":true}],"widgets":[{"id":"kpi_total","type":"kpi_card","title":"Total Bookings","metric":"count"},{"id":"kpi_dep","type":"kpi_card","title":"Deposits","metric":"sum_currency","field":"deposit_aed"},{"id":"chart_status","type":"chart_bar","title":"Bookings by Status","group_by":"status"},{"id":"table_main","type":"data_table","title":"Bookings"},{"id":"board_main","type":"kanban_board","title":"Booking Board"}]}'),
    ('amc_job_cards'::extensions.citext, '{"schema_version":"2.0","module_slug":"amc_job_cards","title":"AMC & Job Cards","description":"Schedule maintenance visits, track equipment serials, and manage renewals.","icon":"clipboard_check","statuses":[{"key":"scheduled","label":"Scheduled"},{"key":"dispatched","label":"Dispatched"},{"key":"in_progress","label":"In Progress"},{"key":"completed","label":"Completed"}],"fields":[{"key":"site_name","label":"Site / Building","type":"text","required":true},{"key":"asset_serial","label":"Asset / VIN","type":"text","required":false},{"key":"contract_value_aed","label":"Value (AED)","type":"currency_aed","required":false},{"key":"due_date","label":"Service Date","type":"date","required":false},{"key":"priority","label":"Priority","type":"select","options":["Routine","High","Emergency"],"required":true}],"widgets":[{"id":"kpi_total","type":"kpi_card","title":"Total Jobs","metric":"count"},{"id":"kpi_val","type":"kpi_card","title":"Contract Value","metric":"sum_currency","field":"contract_value_aed"},{"id":"chart_status","type":"chart_bar","title":"Jobs by Status","group_by":"status"},{"id":"table_main","type":"data_table","title":"Job Cards"},{"id":"board_main","type":"kanban_board","title":"Dispatch Board"}]}'),
    ('kyc_compliance'::extensions.citext, '{"schema_version":"2.0","module_slug":"kyc_compliance","title":"KYC & Policy Renewals","description":"Verify client documents, track risk levels, and stay ahead of renewal dates.","icon":"shield_alert","statuses":[{"key":"pending_docs","label":"Pending Docs"},{"key":"in_review","label":"In Review"},{"key":"verified","label":"Verified"},{"key":"renewal_due","label":"Renewal Due"}],"fields":[{"key":"client_name","label":"Client / Entity","type":"text","required":true},{"key":"reference_no","label":"Policy / Matter No.","type":"text","required":false},{"key":"risk_tier","label":"Risk Level","type":"select","options":["low","medium","high","critical"],"required":true},{"key":"expiry_date","label":"Expiry / Renewal","type":"date","required":false}],"widgets":[{"id":"kpi_total","type":"kpi_card","title":"Total Files","metric":"count"},{"id":"kpi_high","type":"kpi_card","title":"Critical / High","metric":"field_equals","field":"risk_tier","value":"critical"},{"id":"chart_status","type":"chart_bar","title":"Files by Status","group_by":"status"},{"id":"table_main","type":"data_table","title":"Compliance Files"},{"id":"board_main","type":"kanban_board","title":"Verification Board"}]}')
)
INSERT INTO application_engine.module_versions
    (module_id, version, min_platform_version, manifest_schema_version, manifest_text, manifest_json, checksum, is_published, published_at)
SELECT
    m.id, '2.0.0', '1.0.0', '2.0', d.manifest_text, d.manifest_text::jsonb,
    encode(extensions.digest(convert_to(d.manifest_text, 'UTF8'), 'sha256'), 'hex'),
    TRUE, NOW()
FROM addon_defs d
JOIN application_engine.modules m ON m.slug = d.slug
ON CONFLICT (module_id, version) DO NOTHING;

-- 4. Update security.onboard_tenant so selecting ANY of the 10 business models
--    DIRECTLY installs that sector's predefined built-in screens (no manual Marketplace clicks!).
SET ROLE moduiq_security_definer;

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
    v_predefined_slugs TEXT[];
    v_addon_slug TEXT;
    v_addon_mod_id UUID;
    v_addon_ver_id UUID;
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

    -- Predefined built-in CRM screens auto-installed directly based on selected business model
    v_predefined_slugs := CASE lower(p_blueprint_slug::text)
        WHEN 'healthcare' THEN ARRAY['risk_register']
        WHEN 'ecommerce' THEN ARRAY['cod_ndr_tracker']
        WHEN 'saas_agency' THEN ARRAY['retainer_renewals']
        WHEN 'hospitality' THEN ARRAY['guest_bookings']
        WHEN 'auto_field_services' THEN ARRAY['amc_job_cards']
        WHEN 'finance_legal' THEN ARRAY['kyc_compliance', 'risk_register']
        WHEN 'logistics' THEN ARRAY['risk_register']
        WHEN 'fleet' THEN ARRAY['risk_register']
        WHEN 'oil_gas' THEN ARRAY['risk_register', 'kyc_compliance']
        WHEN 'real_estate' THEN ARRAY['guest_bookings', 'kyc_compliance']
        WHEN 'education' THEN ARRAY['retainer_renewals']
        ELSE ARRAY[]::TEXT[]
    END;

    FOREACH v_addon_slug IN ARRAY v_predefined_slugs LOOP
        SELECT m.id, mv.id INTO v_addon_mod_id, v_addon_ver_id
        FROM application_engine.modules m
        JOIN application_engine.module_versions mv ON mv.module_id = m.id
        WHERE m.slug = v_addon_slug::extensions.citext
          AND m.module_type = 'addon'
          AND mv.is_published = TRUE
          AND mv.deprecated_at IS NULL
        ORDER BY mv.published_at DESC
        LIMIT 1;

        IF v_addon_mod_id IS NOT NULL THEN
            INSERT INTO application_engine.module_grants (module_id, tenant_id)
            VALUES (v_addon_mod_id, v_tenant_id)
            ON CONFLICT DO NOTHING;

            INSERT INTO application_engine.tenant_installations
                (tenant_id, module_id, module_type, module_version_id, is_primary_blueprint, status)
            VALUES (v_tenant_id, v_addon_mod_id, 'addon', v_addon_ver_id, FALSE, 'active')
            ON CONFLICT (tenant_id, module_id) DO NOTHING;
        END IF;
    END LOOP;

    INSERT INTO platform.audit_logs (tenant_id, actor_user_id, actor_type, action, resource_type, resource_id)
    VALUES (v_tenant_id, p_owner_user_id, 'human', 'tenant.onboard', 'tenant', v_tenant_id::text);

    RETURN v_tenant_id;
END; $$;

RESET ROLE;
