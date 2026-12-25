# ModuIQ — Production Go-Live Runbook

Production (`br-delicate-scene-bgug0tqy`) has migrations `000`–`024` applied.
Migrations `025`–`026` are pending. They are applied on `dev` and verified there.
The private `moduiq-documents` storage bucket is already provisioned.

## 0. Prepare and Apply Pending Migrations (Do This Before Deploying New Code)

1. **Take a backup first.** Create a Neon branch or snapshot from `production` and keep it until the rollout is verified.
2. **Set the migration URL out of band.** Never put this URL in `.env`, `apps/api`, `apps/web`, or Git.
   ```bash
   export MIGRATION_DATABASE_URL="$(neon connection-string production)"
   ```
3. **Preflight (read-only):**
   ```bash
   python db/migrate.py preflight
   ```
   Confirm the pending list is `025`–`026` and no marker warning shows drift.
4. **Dry run the pending migrations:**
   ```bash
   python db/migrate.py apply --dry-run
   ```
   Expected order: `025_auth_rate_limits.sql`, `026_auth_rate_limit_window.sql`.
5. **Apply them:**
   ```bash
   python db/migrate.py apply
   ```
   Each file runs in its own transaction. A failure stops the run and rolls back that file.
6. **Check the result:**
   ```bash
   python db/migrate.py status
   ```
   Pending must be `0`. Re-run `preflight` and confirm the markers are present.
7. **Do not edit applied migration files.** Checksums are enforced. Add a new numbered migration instead.

## 1. Provision Production Credentials (Out-of-Band)
1. **Database login-role passwords** (run as `neondb_owner` on Neon `production`):
   - Set strong random passwords on `moduiq_auth`, `moduiq_runtime`, `moduiq_worker`, and `moduiq_readonly`.
2. **Production HMAC signing key:**
   - Generate 32 random bytes (`openssl rand -hex 32`).
   - Run `db/migrations/provision_key.sql` on Neon `production` with a fresh `key_id` (e.g. `k_prod_2026_01`).
   - Never reuse `dev` keys in `production`.
3. **Neon Object Storage credentials:**
   - Run `neon env pull --project-id holy-mud-37631755 --branch production` into a secure temporary location and copy only `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_ENDPOINT_URL_S3`, and `AWS_REGION` into your host secrets manager.
4. **Transactional email (Resend):**
   - Create a Resend account and verified sender domain.
   - Set `RESEND_API_KEY`, `EMAIL_FROM`, and `WEB_APP_URL` in the API host secrets manager.
   - Without these values, production registration, invitations, and password reset requests fail closed with `503`.
5. **Reverse proxy client IP:**
   - Set `TRUSTED_PROXY_HOPS` to the number of trusted proxies that append `X-Forwarded-For` (usually `1`).
   - Leave it as `0` when clients connect directly. Do not trust forwarded headers from unknown proxies.

## 2. Deploy Services
- **API (`apps/api/Dockerfile`):** Deploy to Fly.io, Railway, Render, or AWS ECS/UAE with env vars from `.env.production.example`. Set `TRUSTED_PROXY_HOPS` for your proxy chain. Confirm `GET https://api.yourdomain.com/health` returns `200` with both `moduiq_auth` and `moduiq_runtime` healthy.
- **Web (`apps/web/Dockerfile` or Vercel):** Set `NEXT_PUBLIC_API_URL=https://api.yourdomain.com`. Never pass any database URL to `apps/web`.
- **Optional Arabic+English OCR (`services/emirates-id-ocr/Dockerfile`):** Deploy in a private UAE container if you need server-side PaddleOCR beyond the built-in in-browser scanner.

## 3. Post-Deploy Smoke Checks
1. Register account -> receive verification email -> verify email -> onboard workspace (Starter plan).
2. Confirm `/dashboard`, `/leads`, `/documents`, `/quotes`, `/marketplace` (`24` public add-ons), `/studio`, and `/settings/team` load with zero errors.
3. Upload a test document on `/documents` -> confirm presigned `PUT` and `GET` succeed against `moduiq-documents`.
4. Confirm `moduiq_runtime` still has `DELETE = false` on `crm.leads`, `crm.tasks`, `crm.quotations`, `crm.documents`, and `crm.module_records`.
5. Request a password reset -> receive email -> set a new password -> sign in with the new password.
6. Send repeated bad login attempts from one IP -> confirm the API returns `429` with a `Retry-After: 60` header. Repeat on another API instance and confirm the shared limit still holds.
