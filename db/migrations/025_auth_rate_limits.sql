-- ModuIQ — Migration 025: Shared auth rate limits
-- Moves auth and password-reset rate limits into PostgreSQL so all API
-- instances share the same counters. Enforces FORCE RLS and least privilege.

SET ROLE moduiq_migrator;
SET search_path = security, platform, extensions, pg_catalog;

CREATE TABLE IF NOT EXISTS security.auth_rate_limits (
    bucket        TEXT NOT NULL CHECK (char_length(bucket) BETWEEN 1 AND 64),
    subject       TEXT NOT NULL CHECK (char_length(subject) BETWEEN 1 AND 320),
    window_start  TIMESTAMPTZ NOT NULL,
    hits          INTEGER NOT NULL DEFAULT 0 CHECK (hits >= 0),
    PRIMARY KEY (bucket, subject)
);

CREATE INDEX IF NOT EXISTS idx_security_auth_rate_limits_window
    ON security.auth_rate_limits (window_start);

ALTER TABLE security.auth_rate_limits ENABLE ROW LEVEL SECURITY;
ALTER TABLE security.auth_rate_limits FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS migrator_all ON security.auth_rate_limits;
CREATE POLICY migrator_all ON security.auth_rate_limits
    FOR ALL TO moduiq_migrator USING (true) WITH CHECK (true);

-- Zero direct table access for PUBLIC and all application login roles.
REVOKE ALL ON security.auth_rate_limits
    FROM PUBLIC, moduiq_auth, moduiq_runtime, moduiq_worker, moduiq_readonly;
GRANT SELECT, INSERT, UPDATE, DELETE ON security.auth_rate_limits
    TO moduiq_security_definer;

SET ROLE moduiq_security_definer;

CREATE OR REPLACE FUNCTION security.check_auth_rate_limit(
    p_bucket TEXT,
    p_subject TEXT,
    p_limit INTEGER
)
RETURNS BOOLEAN
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, security, platform, extensions, pg_temp AS $$
DECLARE
    v_now TIMESTAMPTZ := NOW();
    v_window TIMESTAMPTZ := date_trunc('minute', v_now);
    v_hits INTEGER;
BEGIN
    IF p_bucket IS NULL OR char_length(p_bucket) NOT BETWEEN 1 AND 64 THEN
        RAISE EXCEPTION 'Invalid rate limit bucket';
    END IF;
    IF p_subject IS NULL OR char_length(p_subject) NOT BETWEEN 1 AND 320 THEN
        RAISE EXCEPTION 'Invalid rate limit subject';
    END IF;
    IF p_limit IS NULL OR p_limit <= 0 THEN
        RETURN FALSE;
    END IF;

    INSERT INTO security.auth_rate_limits (bucket, subject, window_start, hits)
    VALUES (p_bucket, p_subject, v_window, 1)
    ON CONFLICT (bucket, subject) DO UPDATE
        SET hits = CASE
                WHEN security.auth_rate_limits.window_start = v_window
                    THEN security.auth_rate_limits.hits + 1
                ELSE 1
            END,
            window_start = v_window
        RETURNING hits INTO v_hits;

    -- Opportunistic cleanup keeps the shared table small without a cron job.
    IF random() < 0.01 THEN
        DELETE FROM security.auth_rate_limits
        WHERE window_start < v_now - INTERVAL '10 minutes';
    END IF;

    RETURN v_hits <= p_limit;
END; $$;

REVOKE ALL ON FUNCTION security.check_auth_rate_limit(TEXT, TEXT, INTEGER)
    FROM PUBLIC, moduiq_runtime, moduiq_worker, moduiq_readonly;
GRANT EXECUTE ON FUNCTION security.check_auth_rate_limit(TEXT, TEXT, INTEGER)
    TO moduiq_auth;

RESET ROLE;
