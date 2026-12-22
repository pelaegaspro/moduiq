-- ModuIQ Phase 2 — Dubai/UAE 5-Sector Blueprints & CRM Custom Data
-- Run as neondb_owner with -v ON_ERROR_STOP=1 after 000–007.
-- Preserves immutable published v1.0.0 module_versions (inserts v2.0.0 for fleet & education).

SET ROLE moduiq_migrator;
SET search_path = crm, platform, application_engine, security, extensions, pg_catalog;

-- 1. Add tenant/sector custom_data JSONB column on crm.leads (keeps FORCE RLS intact)
ALTER TABLE crm.leads
    ADD COLUMN IF NOT EXISTS custom_data JSONB NOT NULL DEFAULT '{}'::jsonb;

GRANT SELECT (custom_data), INSERT (custom_data), UPDATE (custom_data)
    ON crm.leads TO moduiq_runtime;
GRANT SELECT (custom_data)
    ON crm.leads TO moduiq_worker, moduiq_readonly;

-- 2. Seed new Dubai/UAE sector blueprints (idempotent)
INSERT INTO application_engine.modules
    (slug, module_type, visibility, display_name, description, is_paid, monthly_price_amount, currency)
VALUES
    ('healthcare', 'blueprint', 'public', 'Healthcare & Clinics',
     'Patient inquiries, consultation booking, Emirates ID & TPA insurance, DHA/NABIDH compliance, and recall loops.',
     FALSE, 0.0000, 'AED'),
    ('logistics', 'blueprint', 'public', 'Logistics & Fleet',
     'Freight RFQs, multi-currency quoting, Jebel Ali/Mirsal 2 customs, Mulkiya & driver compliance, and POD tracking.',
     FALSE, 0.0000, 'AED'),
    ('oil_gas', 'blueprint', 'public', 'Oil, Gas & Energy',
     'EPC tenders & RFQs, ADNOC/ICV certification tracking, ISO/HSE vault, API/DNV calibration, and MSA renewals.',
     FALSE, 0.0000, 'AED'),
    ('real_estate', 'blueprint', 'public', 'Real Estate Brokerage',
     'Off-plan, secondary & leasing pipelines, Trakheesi/RERA permits, viewings, Form F/Ejari/Oqood, and commissions.',
     FALSE, 0.0000, 'AED')
ON CONFLICT (slug) DO NOTHING;

-- 3. Insert published blueprint versions with sector-adaptive JSONB manifests
-- Uses v2.0.0 for existing `fleet` and `education` so immutable v1.0.0 rows remain untouched.
WITH defs(slug, version, manifest_text) AS (
    VALUES
    ('healthcare'::extensions.citext, '1.0.0', $json${
      "sector_key": "healthcare",
      "sector_label": "Healthcare & Clinics",
      "record_label_singular": "Patient",
      "record_label_plural": "Patients",
      "pipeline_label": "Patient Pipeline",
      "tasks_label": "Follow-ups & Recalls",
      "compliance_tags": ["Emirates ID", "DHA / NABIDH", "TPA Insurance", "0% / 5% VAT"],
      "stages": [
        { "key": "new", "label": "New Inquiry", "dot": "bg-sky-500" },
        { "key": "qualified", "label": "Qualifying", "dot": "bg-indigo-500" },
        { "key": "proposal", "label": "Consultation Booked", "dot": "bg-amber-500" },
        { "key": "negotiation", "label": "Quote Sent", "dot": "bg-orange-500" },
        { "key": "won", "label": "Treatment Won", "dot": "bg-emerald-500" },
        { "key": "lost", "label": "No-Show / Closed", "dot": "bg-zinc-400" }
      ],
      "custom_fields": [
        { "key": "emirates_id", "label": "Emirates ID", "type": "text", "placeholder": "784-1990-1234567-1" },
        { "key": "treatment_type", "label": "Treatment / Specialty", "type": "text", "placeholder": "Dental Veneers, Dermatology..." },
        { "key": "insurance_tpa", "label": "Insurance / TPA", "type": "text", "placeholder": "Daman, Mednet, Self-Pay" },
        { "key": "preferred_doctor", "label": "Preferred Doctor", "type": "text", "placeholder": "Dr. Layla" }
      ],
      "kpis": [
        { "id": "leads_total", "label": "Patient Inquiries", "hint": "Meta, IG & WhatsApp leads" },
        { "id": "ai_qualified", "label": "Consult-Ready", "hint": "Qualified or AI score >= 70" },
        { "id": "pipeline_aed", "label": "Treatment Pipeline (AED)", "hint": "0% basic / 5% cosmetic VAT" },
        { "id": "tasks_due", "label": "Reminders & Recalls", "hint": "48h/24h/2h & 90-day recalls" }
      ],
      "automations": [
        "Bilingual EN/AR AI receptionist & booking",
        "48h / 24h / 2h WhatsApp no-show reminders",
        "90-day dental & aesthetic recall loop"
      ]
    }$json$),
    ('logistics'::extensions.citext, '1.0.0', $json${
      "sector_key": "logistics",
      "sector_label": "Logistics & Fleet",
      "record_label_singular": "Shipment",
      "record_label_plural": "Shipments",
      "pipeline_label": "Freight & Fleet Pipeline",
      "tasks_label": "Dispatch & Renewals",
      "compliance_tags": ["Jebel Ali / JAFZA", "Mirsal 2", "12-Digit HS Code", "Mulkiya & Salik"],
      "stages": [
        { "key": "new", "label": "RFQ Intake", "dot": "bg-sky-500" },
        { "key": "qualified", "label": "Rate & Pricing", "dot": "bg-indigo-500" },
        { "key": "proposal", "label": "Quote Sent", "dot": "bg-amber-500" },
        { "key": "negotiation", "label": "Customs / Docs", "dot": "bg-orange-500" },
        { "key": "won", "label": "Booked / Delivered", "dot": "bg-emerald-500" },
        { "key": "lost", "label": "Lost / Cancelled", "dot": "bg-zinc-400" }
      ],
      "custom_fields": [
        { "key": "trade_lane", "label": "Origin -> Destination", "type": "text", "placeholder": "Jebel Ali (AEJEA) -> Mumbai" },
        { "key": "mode", "label": "Mode", "type": "text", "placeholder": "Ocean FCL / Air / Road" },
        { "key": "hs_code", "label": "HS Code", "type": "text", "placeholder": "8504.40.90" },
        { "key": "trn_number", "label": "TRN / Customs Code", "type": "text", "placeholder": "100XXXXXXXXX003" }
      ],
      "kpis": [
        { "id": "leads_total", "label": "Active RFQs & Loads", "hint": "Air, Ocean & Road inquiries" },
        { "id": "ai_qualified", "label": "Priced / Ready", "hint": "Ready for formal quote" },
        { "id": "pipeline_aed", "label": "Freight Pipeline (AED)", "hint": "Multi-currency AED roll-up" },
        { "id": "tasks_due", "label": "Dispatch & Renewals", "hint": "Mulkiya, visa & POD tasks" }
      ],
      "automations": [
        "<60s WhatsApp instant rate & margin quote",
        "AI PDF / Bill of Lading field extraction",
        "30-day Mulkiya & driver visa renewal alerts"
      ]
    }$json$),
    ('fleet'::extensions.citext, '2.0.0', $json${
      "sector_key": "logistics",
      "sector_label": "Logistics & Fleet",
      "record_label_singular": "Shipment",
      "record_label_plural": "Shipments",
      "pipeline_label": "Freight & Fleet Pipeline",
      "tasks_label": "Dispatch & Renewals",
      "compliance_tags": ["Jebel Ali / JAFZA", "Mirsal 2", "12-Digit HS Code", "Mulkiya & Salik"],
      "stages": [
        { "key": "new", "label": "RFQ Intake", "dot": "bg-sky-500" },
        { "key": "qualified", "label": "Rate & Pricing", "dot": "bg-indigo-500" },
        { "key": "proposal", "label": "Quote Sent", "dot": "bg-amber-500" },
        { "key": "negotiation", "label": "Customs / Docs", "dot": "bg-orange-500" },
        { "key": "won", "label": "Booked / Delivered", "dot": "bg-emerald-500" },
        { "key": "lost", "label": "Lost / Cancelled", "dot": "bg-zinc-400" }
      ],
      "custom_fields": [
        { "key": "trade_lane", "label": "Origin -> Destination", "type": "text", "placeholder": "Jebel Ali (AEJEA) -> Mumbai" },
        { "key": "mode", "label": "Mode", "type": "text", "placeholder": "Ocean FCL / Air / Road" },
        { "key": "hs_code", "label": "HS Code", "type": "text", "placeholder": "8504.40.90" },
        { "key": "trn_number", "label": "TRN / Customs Code", "type": "text", "placeholder": "100XXXXXXXXX003" }
      ],
      "kpis": [
        { "id": "leads_total", "label": "Active RFQs & Loads", "hint": "Air, Ocean & Road inquiries" },
        { "id": "ai_qualified", "label": "Priced / Ready", "hint": "Ready for formal quote" },
        { "id": "pipeline_aed", "label": "Freight Pipeline (AED)", "hint": "Multi-currency AED roll-up" },
        { "id": "tasks_due", "label": "Dispatch & Renewals", "hint": "Mulkiya, visa & POD tasks" }
      ],
      "automations": [
        "<60s WhatsApp instant rate & margin quote",
        "AI PDF / Bill of Lading field extraction",
        "30-day Mulkiya & driver visa renewal alerts"
      ]
    }$json$),
    ('oil_gas'::extensions.citext, '1.0.0', $json${
      "sector_key": "oil_gas",
      "sector_label": "Oil, Gas & Energy",
      "record_label_singular": "RFQ / Tender",
      "record_label_plural": "RFQs & Tenders",
      "pipeline_label": "Tender & RFQ Pipeline",
      "tasks_label": "Bid Deadlines",
      "compliance_tags": ["ADNOC / ICV Score", "ISO 9001/45001", "API / DNV Certs", "AED / USD FX"],
      "stages": [
        { "key": "new", "label": "Asset / Lead ID", "dot": "bg-sky-500" },
        { "key": "qualified", "label": "Vendor Pre-Qual", "dot": "bg-indigo-500" },
        { "key": "proposal", "label": "Bid Prep / BOQ", "dot": "bg-amber-500" },
        { "key": "negotiation", "label": "Clarifications / BAFO", "dot": "bg-orange-500" },
        { "key": "won", "label": "LoA / Contract Won", "dot": "bg-emerald-500" },
        { "key": "lost", "label": "Lost / No-Bid", "dot": "bg-zinc-400" }
      ],
      "custom_fields": [
        { "key": "rfq_ref", "label": "RFQ / Tender Ref", "type": "text", "placeholder": "ADNOC-RFQ-2026-041" },
        { "key": "icv_score", "label": "ICV Score (%)", "type": "text", "placeholder": "74.5%" },
        { "key": "certification", "label": "API / DNV / ISO Cert", "type": "text", "placeholder": "API 6D, ISO 45001" },
        { "key": "submission_deadline", "label": "Bid Deadline", "type": "date", "placeholder": "" }
      ],
      "kpis": [
        { "id": "leads_total", "label": "Open RFQs & Tenders", "hint": "NOC, IOC & EPC opportunities" },
        { "id": "ai_qualified", "label": "Pre-Qualified Bids", "hint": "ICV & HSE verified" },
        { "id": "pipeline_aed", "label": "Tender Pipeline (AED)", "hint": "Unweighted contract exposure" },
        { "id": "tasks_due", "label": "Bid Deadlines", "hint": "Submissions & calibrations" }
      ],
      "automations": [
        "AI BOQ / PDF spec parsing into RFQ fields",
        "Instant #RFQ-XXXX WhatsApp acknowledgment",
        "90 / 30-day ICV & calibration expiry alerts"
      ]
    }$json$),
    ('real_estate'::extensions.citext, '1.0.0', $json${
      "sector_key": "real_estate",
      "sector_label": "Real Estate Brokerage",
      "record_label_singular": "Property Deal",
      "record_label_plural": "Property Deals",
      "pipeline_label": "Property Deals Pipeline",
      "tasks_label": "Viewings & Follow-ups",
      "compliance_tags": ["Trakheesi Permit", "RERA / ORN / BRN", "Form F / Oqood", "Ejari & PDCs"],
      "stages": [
        { "key": "new", "label": "Portal Enquiry", "dot": "bg-sky-500" },
        { "key": "qualified", "label": "Qualified Buyer", "dot": "bg-indigo-500" },
        { "key": "proposal", "label": "Viewing / Shortlist", "dot": "bg-amber-500" },
        { "key": "negotiation", "label": "Offer / Form F", "dot": "bg-orange-500" },
        { "key": "won", "label": "Oqood / Ejari Closed", "dot": "bg-emerald-500" },
        { "key": "lost", "label": "Lost / Disqualified", "dot": "bg-zinc-400" }
      ],
      "custom_fields": [
        { "key": "community_tower", "label": "Community / Tower", "type": "text", "placeholder": "Dubai Marina, Downtown, JVC" },
        { "key": "deal_type", "label": "Deal Type", "type": "text", "placeholder": "Off-Plan / Secondary / Leasing" },
        { "key": "trakheesi_permit", "label": "Trakheesi Permit #", "type": "text", "placeholder": "7123456789" },
        { "key": "financing", "label": "Cash / Mortgage", "type": "text", "placeholder": "Cash / Pre-Approved" }
      ],
      "kpis": [
        { "id": "leads_total", "label": "Active Enquiries", "hint": "PF, Bayut, Meta & WhatsApp" },
        { "id": "ai_qualified", "label": "Viewing-Ready", "hint": "Budget & timeline confirmed" },
        { "id": "pipeline_aed", "label": "Deal Pipeline (AED)", "hint": "Commission & gross value" },
        { "id": "tasks_due", "label": "Viewings & Follow-ups", "hint": "<3 min SLA & 48h checks" }
      ],
      "automations": [
        "Property Finder & Bayut <60s lead capture",
        "AI WhatsApp budget & mortgage qualifier",
        "48h stagnation & Trakheesi expiry alerts"
      ]
    }$json$),
    ('education'::extensions.citext, '2.0.0', $json${
      "sector_key": "education",
      "sector_label": "Education & Academy",
      "record_label_singular": "Student",
      "record_label_plural": "Students",
      "pipeline_label": "Admissions Pipeline",
      "tasks_label": "Counselor Queue",
      "compliance_tags": ["KHDA Permit", "Emirates ID", "Tabby / Tamara", "VATGED1 5% / 0%"],
      "stages": [
        { "key": "new", "label": "New Inquiry", "dot": "bg-sky-500" },
        { "key": "qualified", "label": "Counseling Done", "dot": "bg-indigo-500" },
        { "key": "proposal", "label": "Doc Verification", "dot": "bg-amber-500" },
        { "key": "negotiation", "label": "Offer / Fee Link", "dot": "bg-orange-500" },
        { "key": "won", "label": "Enrolled", "dot": "bg-emerald-500" },
        { "key": "lost", "label": "Dropped / Deferred", "dot": "bg-zinc-400" }
      ],
      "custom_fields": [
        { "key": "course_name", "label": "Course / Program", "type": "text", "placeholder": "Data Analytics Bootcamp" },
        { "key": "batch_date", "label": "Batch Start Date", "type": "date", "placeholder": "" },
        { "key": "emirates_id", "label": "Emirates ID", "type": "text", "placeholder": "784-1998-1234567-1" },
        { "key": "payment_mode", "label": "Fee Plan", "type": "text", "placeholder": "Full / Tabby BNPL / Corporate" }
      ],
      "kpis": [
        { "id": "leads_total", "label": "Student Inquiries", "hint": "Paid ads, portals & WhatsApp" },
        { "id": "ai_qualified", "label": "Counseling Ready", "hint": "Eligible & batch matched" },
        { "id": "pipeline_aed", "label": "Admissions Value (AED)", "hint": "VATGED1 5% / 0% courses" },
        { "id": "tasks_due", "label": "Counselor Queue", "hint": "Follow-ups & fee reminders" }
      ],
      "automations": [
        "Bilingual EN/AR AI syllabus & eligibility chat",
        "24h drop-off & missing document nudges",
        "Batch start & fee installment reminders"
      ]
    }$json$)
)
INSERT INTO application_engine.module_versions
    (module_id, version, min_platform_version, manifest_text, manifest_json, checksum, is_published, published_at)
SELECT
    mod.id,
    d.version,
    '1.0.0',
    d.manifest_text,
    d.manifest_text::jsonb,
    encode(extensions.digest(convert_to(d.manifest_text, 'UTF8'), 'sha256'), 'hex'),
    TRUE,
    NOW()
FROM defs d
JOIN application_engine.modules mod ON mod.slug = d.slug
ON CONFLICT (module_id, version) DO NOTHING;

RESET ROLE;
