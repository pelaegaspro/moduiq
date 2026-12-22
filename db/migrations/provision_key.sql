-- psql 16+ usage:
-- psql "$NEON_ADMIN_URL" -v ON_ERROR_STOP=1 -v key_id=k_2026_12_a -v secret_hex=<64_HEX_CHARS> -f provision_key.sql
BEGIN;
SET LOCAL ROLE moduiq_security_definer;
INSERT INTO security.internal_secrets (key_id, secret_bytes, is_active)
VALUES ($1, decode($2, 'hex'), TRUE)
ON CONFLICT (key_id) DO UPDATE
    SET secret_bytes = EXCLUDED.secret_bytes, is_active = TRUE, rotated_at = NOW()
\bind :'key_id' :'secret_hex'
\g
COMMIT;
