# ModuIQ — Production Go-Live Runbook

All migrations (`000`–`019`) and the private `moduiq-documents` storage bucket are already provisioned and verified on Neon `production` (`br-delicate-scene-bgug0tqy`).

## 1. Provision Production Credentials (Out-of-Band)
1. **Database login-role passwords** (run as `neondb_owner` on Neon `production`):
   - Set strong random passwords on `moduiq_auth`, `moduiq_runtime`, `moduiq_worker`, and `moduiq_readonly`.
2. **Production HMAC signing key:**
   - Generate 32 random bytes (`openssl rand -hex 32`).
   - Run `db/migrations/provision_key.sql` on Neon `production` with a fresh `key_id` (e.g. `k_prod_2026_01`).
   - Never reuse `dev` keys in `production`.
3. **Neon Object Storage credentials:**
   - Run `neon env pull --project-id holy-mud-37631755 --branch production` into a secure temporary location and copy only `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_ENDPOINT_URL_S3`, and `AWS_REGION` into your host secrets manager.

## 2. Deploy Services
- **API (`apps/api/Dockerfile`):** Deploy to Fly.io, Railway, Render, or AWS ECS/UAE with env vars from `.env.production.example`. Confirm `GET https://api.yourdomain.com/health` returns `200` with both `moduiq_auth` and `moduiq_runtime` healthy.
- **Web (`apps/web/Dockerfile` or Vercel):** Set `NEXT_PUBLIC_API_URL=https://api.yourdomain.com`. Never pass any database URL to `apps/web`.
- **Optional Arabic+English OCR (`services/emirates-id-ocr/Dockerfile`):** Deploy in a private UAE container if you need server-side PaddleOCR beyond the built-in in-browser scanner.

## 3. Post-Deploy Smoke Checks
1. Register account -> verify email -> onboard workspace (Starter plan).
2. Confirm `/dashboard`, `/leads`, `/documents`, `/quotes`, `/marketplace` (`24` public add-ons), `/studio`, and `/settings/team` load with zero errors.
3. Upload a test document on `/documents` -> confirm presigned `PUT` and `GET` succeed against `moduiq-documents`.
4. Confirm `moduiq_runtime` still has `DELETE = false` on `crm.leads`, `crm.tasks`, `crm.quotations`, `crm.documents`, and `crm.module_records`.
