import express, { type Request, type Response, type NextFunction } from "express";
import { z } from "zod";
import { createAuthMiddleware, type AuthedRequest } from "./auth.js";
import { loadConfig } from "./config.js";
import { connectMongo, getMongoStatus, isMongoConnected } from "./db.js";
import {
  ActivityLogModel,
  AiChatTranscriptModel,
  WebhookEventModel,
} from "./models.js";

const config = loadConfig();
const app = express();

app.use(express.json({ limit: "2mb" }));

const webhookEventBody = z.object({
  source: z.string().min(1).max(100),
  direction: z.enum(["inbound", "outbound"]).optional().default("inbound"),
  event_type: z.string().min(1).max(150),
  payload: z.record(z.unknown()).optional().default({}),
  status_code: z.number().int().min(100).max(599).optional(),
});

const activityLogBody = z.object({
  lead_id: z.string().min(1).max(120),
  kind: z.string().min(1).max(80),
  subject: z.string().max(240).optional(),
  body: z.string().max(10000).optional(),
  outcome: z.string().max(120).optional(),
  duration_minutes: z.number().min(0).max(10080).optional(),
  metadata: z.record(z.unknown()).optional().default({}),
});

const aiTranscriptBody = z.object({
  session_id: z.string().min(1).max(120),
  role: z.enum(["user", "assistant", "tool"]),
  content: z.string().min(1).max(20000),
  model: z.string().max(100).optional(),
  tool_calls: z.array(z.record(z.unknown())).optional().default([]),
  metadata: z.record(z.unknown()).optional().default({}),
});

function parseLimit(raw: unknown, fallback = 50, max = 200): number {
  const n = typeof raw === "string" ? Number.parseInt(raw, 10) : NaN;
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.min(n, max);
}

function requireMongo(_req: Request, res: Response, next: NextFunction): void {
  if (!isMongoConnected()) {
    res.status(503).json({
      error: "MongoDB is not connected.",
      mongodb: getMongoStatus(),
    });
    return;
  }
  next();
}

const requireAuth = createAuthMiddleware(config);

app.get("/health", (_req: Request, res: Response) => {
  res.json({
    status: "ok",
    service: "mongo-events",
    mongodb: getMongoStatus(),
    db: config.mongodbDb,
  });
});

// --- webhook_events ----------------------------------------------------------
app.post(
  "/api/webhook-events",
  requireAuth,
  requireMongo,
  async (req: AuthedRequest, res: Response) => {
    const parsed = webhookEventBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid webhook event payload.", details: parsed.error.flatten() });
      return;
    }
    const tenantId = req.auth!.tenant_id;
    const doc = await WebhookEventModel.create({
      ...parsed.data,
      tenant_id: tenantId,
      created_at: new Date(),
    });
    res.status(201).json(doc);
  }
);

app.get(
  "/api/webhook-events",
  requireAuth,
  requireMongo,
  async (req: AuthedRequest, res: Response) => {
    const tenantId = req.auth!.tenant_id;
    const filter: Record<string, unknown> = { tenant_id: tenantId };
    if (typeof req.query.source === "string" && req.query.source.trim()) {
      filter.source = req.query.source.trim();
    }
    const limit = parseLimit(req.query.limit);
    const items = await WebhookEventModel.find(filter)
      .sort({ created_at: -1 })
      .limit(limit)
      .lean();
    res.json({ items, count: items.length });
  }
);

// --- activity_logs -----------------------------------------------------------
app.post(
  "/api/activity-logs",
  requireAuth,
  requireMongo,
  async (req: AuthedRequest, res: Response) => {
    const parsed = activityLogBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid activity log payload.", details: parsed.error.flatten() });
      return;
    }
    const doc = await ActivityLogModel.create({
      ...parsed.data,
      tenant_id: req.auth!.tenant_id,
      actor_id: req.auth!.user_id,
      created_at: new Date(),
    });
    res.status(201).json(doc);
  }
);

app.get(
  "/api/activity-logs",
  requireAuth,
  requireMongo,
  async (req: AuthedRequest, res: Response) => {
    const filter: Record<string, unknown> = { tenant_id: req.auth!.tenant_id };
    if (typeof req.query.lead_id === "string" && req.query.lead_id.trim()) {
      filter.lead_id = req.query.lead_id.trim();
    }
    if (typeof req.query.kind === "string" && req.query.kind.trim()) {
      filter.kind = req.query.kind.trim();
    }
    const limit = parseLimit(req.query.limit);
    const items = await ActivityLogModel.find(filter)
      .sort({ created_at: -1 })
      .limit(limit)
      .lean();
    res.json({ items, count: items.length });
  }
);

// --- ai_chat_transcripts -----------------------------------------------------
app.post(
  "/api/ai-transcripts",
  requireAuth,
  requireMongo,
  async (req: AuthedRequest, res: Response) => {
    const parsed = aiTranscriptBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid AI transcript payload.", details: parsed.error.flatten() });
      return;
    }
    const doc = await AiChatTranscriptModel.create({
      ...parsed.data,
      tenant_id: req.auth!.tenant_id,
      user_id: req.auth!.user_id,
      created_at: new Date(),
    });
    res.status(201).json(doc);
  }
);

app.get(
  "/api/ai-transcripts",
  requireAuth,
  requireMongo,
  async (req: AuthedRequest, res: Response) => {
    const filter: Record<string, unknown> = { tenant_id: req.auth!.tenant_id };
    if (typeof req.query.session_id === "string" && req.query.session_id.trim()) {
      filter.session_id = req.query.session_id.trim();
    }
    const limit = parseLimit(req.query.limit, 100, 500);
    const items = await AiChatTranscriptModel.find(filter)
      .sort({ created_at: 1 })
      .limit(limit)
      .lean();
    res.json({ items, count: items.length });
  }
);

app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  console.error("[mongo-events] Unhandled error:", err);
  res.status(500).json({ error: "Internal server error." });
});

async function main(): Promise<void> {
  await connectMongo(config);
  app.listen(config.port, "0.0.0.0", () => {
    console.log(
      `[mongo-events] Listening on http://127.0.0.1:${config.port} (mongodb=${getMongoStatus()})`
    );
  });
}

void main();
