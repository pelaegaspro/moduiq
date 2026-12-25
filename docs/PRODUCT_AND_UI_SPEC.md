# ModuIQ — Product, Architecture & UI Specification

## 1. Product Vision

**ModuIQ** is a **WhatsApp & AI-First Operations CRM** designed for SMBs in **UAE/MENA & India**, powered by a modular **Feature Marketplace** under the hood.

### Primary Wedge
```text
Meta Ads / WhatsApp Lead Ingestion (via n8n webhooks)
  → AI Lead Qualification
  → Drag-and-Drop Kanban Pipeline
  → Automated Follow-ups & AED/VAT-ready Invoicing
```

---

## 2. Database & Infrastructure Status

- **Database:** Neon PostgreSQL (`AWS Europe - Frankfurt`)
  - **Project ID:** `holy-mud-37631755`
  - **Target Branch:** `dev` (integration tests), `production`
  - **Schema Version:** `v2.8`
  - **Executed on `dev`:** Migrations `000`–`024`
  - **Executed on `production`:** Migrations `000`–`019`; `020`–`024` pending
  - **Roles:** `moduiq_auth` for `auth_pool`, `moduiq_runtime` for `runtime_pool`
- **Automations:** Self-hosted **n8n** (Meta Ads / WhatsApp ingestion webhooks & follow-up workflows)
- **File Storage:** **Cloudflare R2** (documents, attachments, invoice PDFs)

---

## 3. Monorepo & Open-Source Tech Stack

### Layout
- `apps/api` — **Rust** (Axum, `sqlx`, Tokio, Argon2id, HMAC-SHA256)
- `apps/web` — **Next.js** (App Router, TypeScript, Tailwind CSS)
- `db/migrations` — Neon PostgreSQL SQL migrations (`000`–`024`), migration runner, and helper scripts
- `docs/` — Product, UI, and architecture documentation

### Frontend UI Stack (`apps/web`, 100% Open-Source)
- **Component System:** **shadcn/ui** (MIT — clean, minimal Linear/Attio aesthetic with dark/light mode support)
- **Icons:** `lucide-react` (ISC)
- **Data Tables & Server State:** `@tanstack/react-table` and `@tanstack/react-query` (with optimistic UI updates)
- **Drag-and-Drop:** `@dnd-kit/core`, `@dnd-kit/sortable`, `@dnd-kit/utilities`
- **Charts / KPIs:** `recharts` (clean Tremor-style KPI cards)

### Global App Shell (Introduced in Step 4)
- **Sidebar:** Permission- and module-driven navigation populated from `GET /me`
- **Topbar:** Workspace context, theme toggle (dark/light), user menu, quick search trigger
- **Command Bar:** `Cmd/Ctrl + K` global command palette

---

## 4. Security & Persistence Contracts

See root [AGENTS.md](../AGENTS.md) for the authoritative engineering rules:
1. **Zero direct DB access** from `apps/web`; all traffic goes through `apps/api`.
2. **Two separate Postgres pools** in `apps/api`:
   - `auth_pool` (`moduiq_auth`) for authentication flows only.
   - `runtime_pool` (`moduiq_runtime`) for tenant-scoped queries only.
   - No owner role or `moduiq_migrator` in runtime code or `.env`.
3. **FORCE RLS + HMAC Context:** Every `runtime_pool` tenant query executes inside a `READ COMMITTED` transaction via `with_tenant_tx(...)` calling `security.begin_context(...)` signed with HMAC-SHA256.
4. **JSONB Drag-and-Drop Persistence:** Kanban stage order, dashboard widget order, and table column order persist exclusively as JSONB inside `application_engine.user_views` keyed by `(tenant_id, user_id)`. Zero source code mutation.
5. **No Silent Shortcuts:** RLS stays enabled and forced, no `BYPASSRLS` on login roles, migrations run with `ON_ERROR_STOP=1`, no secrets committed.

---

## 5. MVP Scope — 10 Core Screens

| # | Screen | Route (Planned) | Core Capabilities |
| --- | --- | --- | --- |
| 1 | **Login / Register / Verify Email** | `/login` | Single standardized auth experience for Owner, Admin, and Staff (login, registration, email verification, password reset entry). |
| 2 | **Workspace Onboarding** | `/onboarding` | Company name, workspace slug, default currency (`AED`), timezone (`Asia/Dubai`), and starter module selection. |
| 3 | **Accept Team Invite** | `/invite/accept` | Tokenized invitation acceptance flow linking a user to an existing tenant and assigned role. |
| 4 | **Command Dashboard** | `/dashboard` | Tremor-style KPI cards (`recharts`), user-reorderable widgets persisted via JSONB (`user_views`), and recent activity feed. |
| 5 | **Leads & Pipeline** | `/leads` | Toggle between **Kanban Drag-and-Drop** (`@dnd-kit`) and **Table view** (`@tanstack/react-table`), with `@tanstack/react-query` optimistic updates and persisted stage/column order. |
| 6 | **Lead / Contact Detail Drawer** | Drawer on `/leads` | Slide-over timeline showing notes, WhatsApp/n8n ingestion & automation logs, contact metadata, and linked tasks. |
| 7 | **Tasks & Follow-ups** | `/tasks` | Daily action list filterable by assignee and due date, linked to leads/contacts for timely follow-ups. |
| 8 | **Feature Marketplace** | `/marketplace` | Modular capability cards displaying **Enabled**, **Install**, or **Upgrade Plan** badges; drives active sidebar modules via `/me`. |
| 9 | **Team & Roles** | `/settings/team` | Invite team members, change roles, revoke access, and display live seat usage counter. |
| 10 | **Billing, Quotas & Audit Logs** | `/settings/billing` | Current plan/AED/VAT-ready invoicing overview, workspace quota consumption, and tenant audit log viewer. |

---

## 6. Phased Execution Roadmap

1. **Step 1 — Monorepo, Guardrails & Docs** *(Complete)*
   - Create `apps/api`, `apps/web`, `db/migrations`, `docs/`, root `AGENTS.md`, `.env.example`, `docs/PRODUCT_AND_UI_SPEC.md`, and `README.md`.
2. **Step 2 — Finish Phase 1A DB** *(Complete)*
   - Place `v2.8` SQL files into `db/migrations/`, configure passwords for the 4 login roles, execute `004`, `005`, and `provision_key.sql` on Neon `dev`, and confirm `verify_v2_8.sql` returns 0 rows on checks 1–5.
3. **Step 3 — Backend Core (`apps/api`)** *(Complete)*
   - Scaffold Rust Axum + `sqlx` (`auth_pool`, `runtime_pool`), structured errors, and `GET /health`.
4. **Step 4 — Frontend Core (`apps/web`)** *(Complete)*
   - Initialize Next.js (App Router, TypeScript, Tailwind CSS), install `shadcn/ui`, `lucide-react`, `@tanstack/react-table`, `@tanstack/react-query`, `@dnd-kit/*`, and `recharts`, build the App Shell (`Sidebar` + `Topbar` + `Cmd/Ctrl + K`) and `/login` skeleton.
5. **Step 5 — Auth, RBAC & Integration Tests** *(Complete)*
   - Implement `/auth/*`, `with_tenant_tx`, `/tenants/onboard`, `/me` (dynamic sidebar permissions + active modules), and automated security tests.
