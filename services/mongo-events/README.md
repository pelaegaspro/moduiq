# ModuIQ `mongo-events` Companion Service

Lightweight **Node.js + TypeScript + Express + Mongoose** service for flexible, high-write CRM logs alongside **PostgreSQL 17** (which remains the authoritative store for `FORCE RLS`, billing, quotations, RBAC, and payment ledgers).

## Collections & Compound Indexes

| Collection | Purpose | Compound Index |
| --- | --- | --- |
| `webhook_events` | Raw inbound/outbound webhook payloads (`webhooks.rs`, `gps_ingest.rs`) | `{ tenant_id: 1, source: 1, created_at: -1 }` |
| `activity_logs` | High-volume `lead_360` call/activity logs + arbitrary `metadata` | `{ tenant_id: 1, lead_id: 1, created_at: -1 }` |
| `ai_chat_transcripts` | Shiba/Gemini conversation history and `tool_calls` payloads | `{ tenant_id: 1, session_id: 1, created_at: 1 }` |

## Start MongoDB & Service

```powershell
# 1. Start MongoDB 7 (from C:\ModuIQ)
docker compose up -d mongodb

# 2. Install & run mongo-events
cd C:\ModuIQ\services\mongo-events
npm install
npm run dev
```

## Security

All `/api/*` endpoints derive `tenant_id` strictly from a verified ModuIQ bearer token (`GET ${MODUIQ_API_URL}/me`), never from client-supplied `tenant_id` fields. Internal service-to-service forwarding is supported only when `MONGO_EVENTS_SERVICE_KEY` is configured and sent in `x-service-key`.

If `MONGODB_URI` is unset or MongoDB is unreachable, the service starts cleanly in `disabled`/`disconnected` mode and returns `503` on read/write routes without crashing.
