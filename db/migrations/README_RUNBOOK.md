# Nexora OS — Phase 1A v2.8 Scratch Neon Branch Runbook

## Run Order
1. **Bootstrap (`000_database_bootstrap.sql`):** Run as Neon project owner. Verify `CREATE ROLE nexora_security_definer ... BYPASSRLS` succeeds. Stop immediately if Neon restricts `BYPASSRLS`.
2. **Migrations (`001` through `005`):** Run sequentially (`psql -v ON_ERROR_STOP=1 -f ...`).
3. **Provision Signing Key (`provision_key.sql`):** Run with a 32-byte (64-hex-char) test key via `psql 16+` `\bind`.
4. **Verify (`verify_v2_8.sql`):** Pre-check confirms sequences + `seat_limit` default (`5`). Queries 1–5 must each return **0 rows**.

## Documented Security & Role Boundaries
- **Transaction Isolation:** Lock-first mutations (`lock_tenant()`) require PostgreSQL's default `READ COMMITTED`. Never run them under `REPEATABLE READ` or `SERIALIZABLE`.
- **Default Onboarding Roles:** `onboard_tenant` seeds `owner` (system role, holds all non-reserved permissions), `admin` (`tenant:read`, `tenant:update`, `members:read`, `members:invite`, `members:manage`, `audit:read`), and `member` (`tenant:read`, `members:read`).
  - Only **owners** hold `roles:manage` and `modules:manage`.
  - Under subset dominance, peer **admins** can demote/revoke each other, but cannot touch owners or assign the owner role.
- **Unaudited Self-Profile:** `update_own_profile` intentionally does not write to `audit_logs`.

## Mandatory Integration Tests Before Freezing Phase 1A
- Onboarding creates exactly 3 roles (`owner`, `admin`, `member`) with expected permissions.
- Admin can invite a `member` and an `admin`, but not an `owner`, and cannot create/edit roles.
- Member cannot invite, change roles, or read audit logs.
- Accept invite end-to-end, then reuse token (rejected).
- Demote inviter after invite creation, then accept (rejected).
- Concurrent `create_invitation` at `seat_limit - 1` (exactly 1 succeeds).
- Concurrent `set_member_role` demoting last owner or caller (invariant holds).
- Sole owner accepting lower-role invite (rejected).
- Runtime calling `write_audit_event` or inserting into `usage_events` (permission denied).
- Private module invisible without `module_grants`, visible with grant, invisible to other tenants.
