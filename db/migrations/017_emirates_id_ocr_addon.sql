-- Migration 017: Emirates ID OCR Scanner Marketplace Add-On
-- Packages the in-browser Emirates ID OCR & MRZ scanner as a plug-in Marketplace add-on
-- (`is_paid = TRUE`, 99 AED/mo on Growth/Enterprise; plan-gated on Starter).
-- Once enabled, unlocks the `Scan ID` button directly inside `/leads` and provides a
-- PDPL-friendly Verification Log screen at `/modules/emirates_id_ocr` (no raw photos stored).

SET ROLE moduiq_migrator;

INSERT INTO application_engine.modules
    (slug, module_type, visibility, display_name, description, is_paid, monthly_price_amount, currency)
VALUES (
    'emirates_id_ocr',
    'addon',
    'public',
    'Emirates ID OCR Scanner',
    'Scan front/back Emirates ID cards privately in the browser, verify MRZ check digits, and auto-fill CRM fields.',
    TRUE,
    99.0000,
    'AED'
)
ON CONFLICT (slug) DO NOTHING;

INSERT INTO application_engine.module_versions
    (module_id, version, min_platform_version, manifest_schema_version, manifest_text, manifest_json, checksum, is_published, published_at)
SELECT
    m.id,
    '2.0.0',
    '1.0.0',
    '2.0',
    d.manifest_text,
    d.manifest_text::jsonb,
    encode(extensions.digest(convert_to(d.manifest_text, 'UTF8'), 'sha256'), 'hex'),
    TRUE,
    NOW()
FROM (VALUES (
    'emirates_id_ocr'::extensions.citext,
    '{"schema_version":"2.0","module_slug":"emirates_id_ocr","title":"Emirates ID OCR Scanner","description":"Verification log for scanned Emirates IDs (no raw ID photos are stored).","icon":"clipboard_check","statuses":[{"key":"verified","label":"MRZ Verified"},{"key":"manual_review","label":"Manual Review"},{"key":"expiring_soon","label":"Expiring Soon"},{"key":"expired","label":"Expired"}],"fields":[{"key":"holder_name","label":"Cardholder Name","type":"text","required":true},{"key":"masked_eid","label":"Emirates ID","type":"text","required":true},{"key":"nationality","label":"Nationality","type":"text","required":false},{"key":"expiry_date","label":"Expiry Date","type":"date","required":false},{"key":"scan_method","label":"Method","type":"select","options":["Browser OCR + MRZ","MRZ Paste","Self-Hosted PaddleOCR"],"required":true}],"widgets":[{"id":"kpi_total","type":"kpi_card","title":"IDs Verified","metric":"count"},{"id":"kpi_ok","type":"kpi_card","title":"MRZ Verified","metric":"field_equals","field":"status","value":"verified"},{"id":"chart_status","type":"chart_bar","title":"Scans by Status","group_by":"status"},{"id":"table_main","type":"data_table","title":"Verification Log"},{"id":"board_main","type":"kanban_board","title":"Review Board"}]}'
)) AS d(slug, manifest_text)
JOIN application_engine.modules m ON m.slug = d.slug
ON CONFLICT (module_id, version) DO NOTHING;

RESET ROLE;
