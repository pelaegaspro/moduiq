-- Nexora OS Phase 1A v2.8 — Automated Verification Suite
-- Run after 000–005. Queries 1–5 MUST each return 0 rows.

-- 0. Pre-check: confirm serial sequence names & subscriptions.seat_limit default
SELECT
    pg_get_serial_sequence('platform.audit_logs', 'id') AS audit_seq,
    pg_get_serial_sequence('platform.usage_events', 'id') AS usage_seq;

SELECT column_default
FROM information_schema.columns
WHERE table_schema = 'platform' AND table_name = 'subscriptions' AND column_name = 'seat_limit';

-- 1. Every SECURITY DEFINER function must be owned by moduiq_security_definer AND pin search_path ending in pg_temp (expect 0 rows)
SELECT n.nspname, p.proname, pg_get_userbyid(p.proowner) AS owner, p.proconfig
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE p.prosecdef
  AND n.nspname IN ('security', 'platform', 'application_engine')
  AND (
      pg_get_userbyid(p.proowner) <> 'moduiq_security_definer'
      OR NOT EXISTS (
          SELECT 1 FROM unnest(COALESCE(p.proconfig, ARRAY[]::text[])) cfg
          WHERE cfg LIKE 'search_path=%pg_temp'
      )
  );

-- 2. RLS + FORCE RLS coverage (expect 0 rows)
SELECT n.nspname, c.relname, c.relrowsecurity, c.relforcerowsecurity
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE c.relkind = 'r'
  AND n.nspname IN ('platform', 'application_engine')
  AND (n.nspname, c.relname) NOT IN (
      ('platform', 'permissions'),
      ('platform', 'refresh_tokens'),
      ('platform', 'email_verification_tokens'),
      ('platform', 'password_reset_tokens')
  )
  AND NOT (c.relrowsecurity AND c.relforcerowsecurity);

-- 3. Column-level secret isolation across all 4 login roles (expect 0 rows)
SELECT r.rolname, t.tbl, t.col, has_column_privilege(r.rolname, t.tbl, t.col, 'SELECT') AS can_read
FROM pg_roles r
CROSS JOIN (VALUES
    ('platform.users', 'password_hash'),
    ('platform.tenants', 'db_route_secret_ref'),
    ('platform.refresh_tokens', 'token_hash'),
    ('platform.email_verification_tokens', 'token_hash'),
    ('platform.password_reset_tokens', 'token_hash'),
    ('platform.tenant_invitations', 'token_hash')
) AS t(tbl, col)
WHERE r.rolname IN ('moduiq_auth', 'moduiq_runtime', 'moduiq_worker', 'moduiq_readonly')
  AND has_column_privilege(r.rolname, t.tbl, t.col, 'SELECT');

-- 4. Exact EXECUTE grant-matrix diff (expect 0 rows)
WITH expected(fn, roles) AS (VALUES
  ('verified_tenant_id',  '{moduiq_readonly,moduiq_runtime,moduiq_worker}'::text[]),
  ('verified_user_id',    '{moduiq_readonly,moduiq_runtime,moduiq_worker}'),
  ('begin_context',       '{moduiq_runtime}'),
  ('begin_worker_context','{moduiq_worker}'),
  ('begin_support_context','{moduiq_readonly}'),
  ('write_audit_event',   '{moduiq_worker}'),
  ('register_user','{moduiq_auth}'), ('lookup_user_for_login','{moduiq_auth}'),
  ('issue_refresh_token','{moduiq_auth}'), ('revoke_refresh_family','{moduiq_auth}'),
  ('rotate_refresh_token','{moduiq_auth}'), ('create_email_verification_token','{moduiq_auth}'),
  ('consume_email_verification','{moduiq_auth}'), ('create_password_reset_token','{moduiq_auth}'),
  ('consume_password_reset','{moduiq_auth}'), ('list_my_memberships','{moduiq_auth}'),
  ('onboard_tenant','{moduiq_auth}'), ('accept_invitation','{moduiq_auth}'),
  ('update_own_profile','{moduiq_runtime}'), ('list_tenant_members','{moduiq_runtime}'),
  ('list_invitations','{moduiq_runtime}'), ('list_audit_logs','{moduiq_runtime}'),
  ('update_tenant_settings','{moduiq_runtime}'), ('create_role','{moduiq_runtime}'),
  ('set_role_permissions','{moduiq_runtime}'), ('create_invitation','{moduiq_runtime}'),
  ('revoke_invitation','{moduiq_runtime}'), ('set_member_role','{moduiq_runtime}'),
  ('revoke_member','{moduiq_runtime}'),
  ('require_permission','{}'), ('assert_role_dominance','{}'), ('lock_tenant','{}'),
  ('enforce_non_reserved_permission','{}')
),
actual AS (
  SELECT p.proname AS fn,
         COALESCE(array_agg(r.rolname::text ORDER BY r.rolname::text)
                  FILTER (WHERE has_function_privilege(r.rolname, p.oid, 'EXECUTE')), '{}') AS roles
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace AND n.nspname = 'security'
  CROSS JOIN (SELECT rolname FROM pg_roles
              WHERE rolname IN ('moduiq_auth','moduiq_runtime','moduiq_worker','moduiq_readonly')) r
  GROUP BY p.oid, p.proname
)
SELECT COALESCE(a.fn, e.fn) AS fn, e.roles AS expected, a.roles AS actual
FROM actual a FULL JOIN expected e USING (fn)
WHERE a.roles IS DISTINCT FROM e.roles;

-- 5. Confirm zero security.* functions are executable by PUBLIC (expect 0 rows)
SELECT p.proname
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'security'
  AND has_function_privilege('public', p.oid, 'EXECUTE');
