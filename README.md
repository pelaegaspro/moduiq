# ModuIQ

WhatsApp & AI-First Operations CRM for UAE/MENA & India SMBs, backed by a modular Feature Marketplace.

> **Current Status:** Core build complete. Migrations `000`–`026` are applied on Neon `dev`. Migrations `000`–`024` are applied on Neon `production`; `025`–`026` are pending there. The Rust API (`apps/api`) and Next.js app (`apps/web`) are implemented, and `MODUIQ_ENV=test cargo test` passes as a suite.

---

## Repository Structure

```text
ModuIQ/
├── apps/
│   ├── api/                 # Rust API (Axum, sqlx, Tokio, Argon2id, HMAC-SHA256)
│   └── web/                 # Next.js App Router (TypeScript, Tailwind CSS, shadcn/ui)
├── db/
│   └── migrations/          # Neon PostgreSQL SQL migrations (000–026), tracking runner & helpers
├── docs/
│   └── PRODUCT_AND_UI_SPEC.md  # Full product vision, UI stack & 10-screen MVP spec
├── .env.example             # Safe environment variable template (no real secrets)
├── .gitignore
├── AGENTS.md                # Non-negotiable architecture & security rules
└── README.md
```

*(Note: Neon CLI project files `.neon`, `neon.ts`, `.env.local`, `package.json`, `package-lock.json`, and `node_modules/` from initial CLI linking remain in the root directory. Never point `apps/api` or `apps/web` at the Neon project owner URL.)*

---

## Architecture Highlights

- **Strict separation of concerns:** `apps/web` talks only to `apps/api` over HTTP/JSON — zero direct DB access from the frontend.
- **Two database pools in Rust:**
  - `auth_pool` → `moduiq_auth` (auth flows only)
  - `runtime_pool` → `moduiq_runtime` (tenant-scoped CRM, RBAC, views, and marketplace queries)
- **FORCE RLS + HMAC context:** Every tenant query runs in a `READ COMMITTED` transaction via `with_tenant_tx(...)`, calling `security.begin_context(...)` signed with HMAC-SHA256.
- **JSONB view persistence:** Drag-and-drop Kanban stage order, dashboard widgets, and table columns are saved per `(tenant_id, user_id)` in `application_engine.user_views`.

Read [AGENTS.md](./AGENTS.md) and [docs/PRODUCT_AND_UI_SPEC.md](./docs/PRODUCT_AND_UI_SPEC.md) before making changes.

---

## Local Setup (Prerequisites & Preparation)

### 1. Required Tools
- **Rust** (`rustup`, `cargo`, stable toolchain) — for `apps/api`
- **Node.js** (LTS 20+ recommended) & `npm` — for `apps/web`
- **PostgreSQL client (`psql`)** — for running migrations and verification scripts with `-v ON_ERROR_STOP=1`
- **Neon CLI** (`neon`) — already installed locally for branch management

### 2. Environment Configuration
Copy `.env.example` to `.env` and fill in your least-privilege role connection strings:

```powershell
Copy-Item .env.example .env
```

Fill in:
- `AUTH_DATABASE_URL` — Neon `dev` branch connection string for `moduiq_auth`
- `RUNTIME_DATABASE_URL` — Neon `dev` branch connection string for `moduiq_runtime`
- `HMAC_KEY_ID` — key identifier matching the provisioned HMAC key in Postgres
- `HMAC_SECRET_KEY` — HMAC-SHA256 secret matching `provision_key.sql`
- `NEXT_PUBLIC_API_URL` — `http://127.0.0.1:8080`
- `RESEND_API_KEY`, `EMAIL_FROM` — optional in dev/test. Required in production for verification, invitation, and password reset emails.
- `WEB_APP_URL` — public web origin used in email links (defaults to `CORS_ALLOW_ORIGIN` or `http://localhost:3000`).
- `TRUSTED_PROXY_HOPS` — number of trusted reverse proxy hops that append `X-Forwarded-For` (`0` by default; set to `1` behind one proxy).

> **Security:** Never place the Neon project owner URL or `moduiq_migrator` credentials in `.env`, `apps/api`, or `apps/web`. Never commit `.env` or `.env.local`.

### 3. Running API Integration Tests

The Rust integration tests in `apps/api/tests/security_integration.rs` use the database configured in `.env` and need `MODUIQ_ENV=test` (or `dev`).
Without it, the register endpoint does not return `dev_verification_token`, and every test fails with "dev verification token missing".

```bash
cd apps/api
MODUIQ_ENV=test cargo test --test security_integration
```

In PowerShell:

```powershell
cd apps/api
$env:MODUIQ_ENV = "test"
cargo test --test security_integration
```

### 4. Roadmap Status
1. **Step 1 — Monorepo, guardrails & docs:** complete.
2. **Step 2 — Database migrations `000`–`026`:** `000`–`026` applied on Neon `dev`; `000`–`024` applied on Neon `production`, with `025`–`026` pending. Use `db/migrate.py` and see `docs/PRODUCTION_DEPLOY_GUIDE.md` for the tracked rollout.
3. **Step 3 — Backend core (`apps/api`):** complete (health, auth, RBAC, onboarding, CRM, quotations, documents, dynamic modules, MCP server, marketplace, briefing).
4. **Step 4 — Frontend core (`apps/web`):** complete (app shell, dashboard, leads, tasks, quotations, documents, studio, marketplace, settings, MCP).
5. **Step 5 — Auth, RBAC & security tests:** complete (`MODUIQ_ENV=test cargo test` passes).
6. **Connector catalog:** 17 hosted MCP providers in Settings → Connected Apps (`db/migrations/019_expand_connector_providers.sql`).
7. **MCP OAuth 2.1 sign-in:** MCP clients (Claude, Cursor) can register dynamically and sign in with PKCE in the browser instead of pasting a bearer token (`db/migrations/020_oauth_mcp_signin.sql`). Set optional `OAUTH_ISSUER` to the public API base URL so discovery metadata points to it.
8. **Agent screen builder drafts:** MCP tools let agents describe screens, save a screen draft (fields, statuses, KPI widgets), publish it as the next version, and roll back to an earlier version (`db/migrations/021_screen_builder_drafts.sql`). Draft saves and publishes reject stale `updated_at` values.
9. **Migration tracking:** `db/migrate.py` records each migration filename and SHA-256 checksum in `platform.schema_migrations`. Run `python db/migrate.py status` to see pending migrations. Never edit an applied migration; add a new one.
10. **Phase 1 hardening:** invite dev tokens fail closed outside `dev`/`development`/`test`. Dedicated database mode and raw SQL Explorer are temporarily disabled. CI runs API checks, web typecheck/build, and migration file checks (`.github/workflows/ci.yml`).
11. **Auth email, password reset, and rate limits:** Resend-backed email delivery sends verification, invitation, and password reset links. Reset is available at `/reset-password`. Production requires `RESEND_API_KEY` and `EMAIL_FROM`. Auth and password reset routes have per-IP limits, plus per-email limits on login and reset requests. Limits are stored in PostgreSQL so all API instances share them. Set `TRUSTED_PROXY_HOPS` to match your reverse proxy chain.
