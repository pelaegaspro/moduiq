-- ModuIQ — Migration 026: Anchor auth rate-limit windows to the first hit
-- Prevents a request burst at a clock-minute boundary from resetting the counter early.

SET ROLE moduiq_security_definer;
SET search_path = security, platform, extensions, pg_catalog;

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
    VALUES (p_bucket, p_subject, v_now, 1)
    ON CONFLICT (bucket, subject) DO UPDATE
        SET hits = CASE
                WHEN security.auth_rate_limits.window_start > v_now - INTERVAL '1 minute'
                    THEN security.auth_rate_limits.hits + 1
                ELSE 1
            END,
            window_start = CASE
                WHEN security.auth_rate_limits.window_start > v_now - INTERVAL '1 minute'
                    THEN security.auth_rate_limits.window_start
                ELSE v_now
            END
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
