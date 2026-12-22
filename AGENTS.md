# ModuIQ — Engineering & Security Rules (`AGENTS.md`)

All engineers and AI coding agents working in this repository **must** follow these rules without exception.

---

## 1. Monorepo Boundaries

| Path | Responsibility |
| --- | --- |
| `apps/api` | Rust API service (Axum, `sqlx`, Tokio, Argon2id, HMAC-SHA256) |
| `apps/web` | Next.js frontend (App Router, TypeScript, Tailwind CSS, `shadcn/ui`) |
| `db/migrations` | Neon PostgreSQL `v2.8` SQL migrations (`000`–`005` + helper scripts) |
| `docs/` | Product, UI, and architecture documentation |

---

## 2. Non-Negotiable Architecture & Security Rules

### Rule 1: Zero Direct Frontend-to-DB Access
- `apps/web` must **NEVER** connect to Neon PostgreSQL directly (no DB drivers, no `DATABASE_URL`, no SQL queries in Server Components, Route Handlers, or client bundles).
- Every data read and write from `apps/web` goes through `apps/api` over HTTP/JSON (`NEXT_PUBLIC_API_URL`).

### Rule 2: Strict Role Separation (Two Pools in Rust)
`apps/api` must maintain **two separate `sqlx::PgPool` instances** with distinct, least-privilege PostgreSQL login roles:
- `auth_pool` → connects **ONLY** as `moduiq_auth`.
  - Allowed scope: register, login, token refresh, email verification, password reset.
- `runtime_pool` → connects **ONLY** as `moduiq_runtime`.
  - Allowed scope: all tenant-scoped CRM, RBAC, views, tasks, billing, audit, and marketplace queries.
- **FORBIDDEN:** Never use the Neon project owner role/URL or `moduiq_migrator` in runtime API code, `.env`, or frontend code.

### Rule 3: FORCE RLS + HMAC-Signed Context
- Every tenant-scoped database query executed on `runtime_pool` must run inside a **`READ COMMITTED`** transaction via a single shared helper: `with_tenant_tx(...)`.
- `with_tenant_tx(...)` must invoke `security.begin_context(...)` signed with **HMAC-SHA256** (`HMAC_SECRET_KEY`) before running any tenant query.
- Never issue ad-hoc tenant queries directly on `runtime_pool` outside `with_tenant_tx(...)`.

### Rule 4: JSONB Drag-and-Drop Persistence (No Source Code Mutation)
- User-customizable layouts—Kanban stage order, dashboard widget order, and table column order—must be stored **only as JSONB** in Neon PostgreSQL (`application_engine.user_views`), scoped per `(tenant_id, user_id)`.
- UI drag-and-drop interactions must never generate, rewrite, or mutate Next.js or Rust source files.

### Rule 5: No Silent Shortcuts
- **Never** disable Row-Level Security (`ALTER TABLE ... DISABLE ROW LEVEL SECURITY`) or remove `FORCE ROW LEVEL SECURITY`.
- **Never** grant `BYPASSRLS` to any application login role (`moduiq_auth`, `moduiq_runtime`, or any non-admin role).
- **Always** run SQL migrations and verification scripts with `ON_ERROR_STOP=1` (`psql -v ON_ERROR_STOP=1 ...`).
- **Never** commit real credentials, database URLs, API keys, HMAC secrets, or populated `.env` / `.env.local` files to Git.
- Fail closed: if authentication, HMAC signing, tenant context, or RBAC verification fails, reject the request explicitly—never fall back to elevated roles or permissive defaults.

---

## 3. Working Conventions

- **Scope Discipline:** Implement only the approved step in the roadmap; keep diffs minimal and verifiable.
- **Error Handling:** Return structured, sanitized errors from `apps/api` without leaking SQL text, connection strings, stack traces, or secret values.
- **UI Architecture:** Use open-source libraries specified in `docs/PRODUCT_AND_UI_SPEC.md` (`shadcn/ui`, `lucide-react`, `@tanstack/react-table`, `@tanstack/react-query`, `@dnd-kit/*`, `recharts`).
- **Verification:** Before closing a backend or security step, verify both happy paths and cross-tenant/unauthorized rejection paths.
