-- Finishes a zero-downtime key rotation once Rust only signs with the new key_id
-- psql "$NEON_ADMIN_URL" -v ON_ERROR_STOP=1 -v old_key_id=k_2026_12_a -f deactivate_key.sql
BEGIN;
SET LOCAL ROLE moduiq_security_definer;
UPDATE security.internal_secrets SET is_active = FALSE WHERE key_id = :'old_key_id';
COMMIT;
