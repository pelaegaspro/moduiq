# ModuIQ `mongo-events` Companion Service

Lightweight **Node.js + TypeScript + Express + Mongoose** service for flexible, high-write CRM logs alongside **PostgreSQL 17** (which remains the authoritative store for `FORCE RLS`, billing, quotations, RBAC, and payment ledgers).

## Collections & Indexes

| Collection | Purpose | Indexes |
| --- | --- | --- |
| `webhook_events` | Raw inbound/outbound webhook payloads (`webhooks.rs`, `gps_ingest.rs`) | `{ tenant_id: 1, source: 1, created_at: -1 }`, `{ expires_at: 1 }` (sparse TTL, `expireAfterSeconds: 0`) |
| `activity_logs` | High-volume `lead_360` call/activity logs + arbitrary `metadata` | `{ tenant_id: 1, lead_id: 1, created_at: -1 }`, `{ tenant_id: 1, kind: 1, created_at: -1 }` |
| `ai_chat_transcripts` | Shiba/Gemini conversation history and `tool_calls` payloads | `{ tenant_id: 1, session_id: 1, created_at: 1 }`, `{ expires_at: 1 }` (sparse TTL, `expireAfterSeconds: 0`) |

### Optional TTL Retention (`expires_at`)

`webhook_events` and `ai_chat_transcripts` accept an optional `expires_at` ISO-8601 timestamp (with offset, e.g. `2027-01-31T00:00:00Z`). The TTL index is **sparse** with `expireAfterSeconds: 0`, so existing documents without `expires_at` are never automatically deleted.

## API Endpoints

All `/api/*` endpoints require authentication (`Authorization: Bearer <token>` verified via `GET ${MODUIQ_API_URL}/me`, or internal `x-service-key` + `x-tenant-id`) and enforce strict `tenant_id` scoping.

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/health` | Service and MongoDB connection status (unauthenticated). |
| `GET` | `/api/stats` | Aggregation pipeline (`$match` on `tenant_id` + `$facet`) returning totals and grouped counts by `webhook_events.source`, `activity_logs.kind`, `activity_logs.outcome`, and `ai_chat_transcripts.model`. |
| `POST` | `/api/webhook-events` | Create a webhook event log (optional `expires_at`). |
| `GET` | `/api/webhook-events` | List webhook events (`?source=...&limit=50&before=<ISO-8601>`). Returns `{ items, count, next_cursor }`. |
| `DELETE` | `/api/webhook-events/:id` | Delete a webhook event scoped to `{ _id, tenant_id }` (`400` invalid ObjectId, `404` not found). |
| `POST` | `/api/activity-logs` | Create an activity log entry. |
| `GET` | `/api/activity-logs` | List activity logs (`?lead_id=...&kind=...&limit=50&before=<ISO-8601>`). Returns `{ items, count, next_cursor }`. |
| `DELETE` | `/api/activity-logs/:id` | Delete an activity log scoped to `{ _id, tenant_id }` (`400` invalid ObjectId, `404` not found). |
| `POST` | `/api/ai-transcripts` | Create an AI chat transcript message (optional `expires_at`). |
| `GET` | `/api/ai-transcripts` | List AI chat transcript messages (`?session_id=...&limit=100&before=<ISO-8601>`). Returns `{ items, count, next_cursor }`. |

### Cursor Pagination

All `GET` list endpoints accept an optional `before` query parameter (ISO-8601 timestamp) filtering `created_at < before`. Passing an invalid timestamp returns `400`. Responses include `next_cursor` (ISO timestamp or `null`) for paging through high-volume streams.

## Environment Variables

| Variable | Default | Description |
| --- | --- | --- |
| `MONGO_EVENTS_PORT` | `8090` | HTTP listen port. |
| `MONGODB_URI` | _(unset)_ | MongoDB connection string. If unset, starts in `disabled` mode (`503` on `/api/*`). |
| `MONGODB_DB` | `moduiq` | Target MongoDB database name. |
| `MODUIQ_API_URL` | `http://127.0.0.1:8080` | Base URL for `GET /me` bearer verification. |
| `MONGO_EVENTS_SERVICE_KEY` | _(unset)_ | Optional internal key for `x-service-key` + `x-tenant-id` forwarding. |
| `CORS_ALLOW_ORIGIN` | `http://localhost:3000` | Allowed origin for CORS headers (`OPTIONS` preflight returns `204`). |

## Start, Build & Verify

```powershell
# 1. Start MongoDB 7 (optional local dev, from C:\ModuIQ)
docker compose up -d mongodb

# 2. Install, build & run
cd C:\ModuIQ\services\mongo-events
npm install
npm run build
npm run dev

# 3. Verify indexes and read-only aggregation stats (prints JSON, zero secrets)
node scripts/verify_indexes.mjs
```

## Security & Operations

- All `/api/*` endpoints derive `tenant_id` strictly from the verified ModuIQ bearer token (`GET ${MODUIQ_API_URL}/me`), never from client-supplied `tenant_id` fields.
- Standard CORS headers and `X-Content-Type-Options: nosniff` are set on every response; `x-powered-by` is disabled.
- All async route handlers are wrapped so rejected promises are forwarded cleanly to Express error middleware instead of hanging requests.
- `SIGINT` and `SIGTERM` trigger graceful shutdown: stopping new HTTP connections and disconnecting Mongoose cleanly (with a 10s safety timeout).
- If `MONGODB_URI` is unset or MongoDB is unreachable, the service starts cleanly in `disabled`/`disconnected` mode and returns `503` on read/write routes without crashing.
