# ModuIQ

WhatsApp & AI-First Operations CRM for UAE/MENA & India SMBs, backed by a modular Feature Marketplace.

> **Current Status:** **Step 1 complete** (monorepo scaffold, guardrails, and specification docs). Application code and pending DB migrations are intentionally deferred to Steps 2–5.

---

## Repository Structure

```text
ModuIQ/
├── apps/
│   ├── api/                 # Rust API (Axum, sqlx, Tokio, Argon2id, HMAC-SHA256)
│   └── web/                 # Next.js App Router (TypeScript, Tailwind CSS, shadcn/ui)
├── db/
│   └── migrations/          # Neon PostgreSQL v2.8 SQL migrations (000–005) & helpers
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
- **Rust** (`rustup`, `cargo`, stable toolchain) — for `apps/api` (Step 3+)
- **Node.js** (LTS 20+ recommended) & `npm` — for `apps/web` (Step 4+)
- **PostgreSQL client (`psql`)** — for running migrations and verification scripts with `-v ON_ERROR_STOP=1` (Step 2)
- **Neon CLI** (`neon`) — already installed locally for branch management

### 2. Environment Configuration
Copy `.env.example` to `.env` once Step 2 provisions your least-privilege role passwords:

```powershell
Copy-Item .env.example .env
```

Fill in:
- `AUTH_DATABASE_URL` — Neon `dev` branch connection string for `moduiq_auth`
- `RUNTIME_DATABASE_URL` — Neon `dev` branch connection string for `moduiq_runtime`
- `HMAC_SECRET_KEY` — HMAC-SHA256 secret matching `provision_key.sql`
- `NEXT_PUBLIC_API_URL` — `http://127.0.0.1:8080`

> **Security:** Never place the Neon project owner URL or `moduiq_migrator` credentials in `.env`, `apps/api`, or `apps/web`. Never commit `.env` or `.env.local`.

### 3. Next Steps
1. **Step 2:** Add `v2.8` SQL files to `db/migrations/`, set login role passwords, run `004`, `005`, and `provision_key.sql` on Neon `dev`, and verify `verify_v2_8.sql` returns 0 rows on checks 1–5.
2. **Step 3:** Scaffold `apps/api` (Axum + `sqlx`, `auth_pool`, `runtime_pool`, `GET /health`).
3. **Step 4:** Scaffold `apps/web` (Next.js + Tailwind + `shadcn/ui` + App Shell + `/login`).
4. **Step 5:** Implement auth, `with_tenant_tx`, onboarding, `/me`, and automated security tests.
