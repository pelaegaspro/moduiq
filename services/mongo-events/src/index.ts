import crypto from "node:crypto";
import type { Server } from "node:http";
import express, { type Request, type Response, type NextFunction, type RequestHandler } from "express";
import mongoose from "mongoose";
import { z } from "zod";
import { createAuthMiddleware, type AuthedRequest } from "./auth.js";
import { loadConfig } from "./config.js";
import { connectMongo, disconnectMongo, getMongoStatus, isMongoConnected } from "./db.js";
import {
  answerWithSources,
  chunkText,
  cosineSimilarity,
  embedText,
  extractPdfTextWithGemini,
  fetchUrlText,
  lexicalScore,
  type KnowledgeCitation,
} from "./knowledge.js";
import {
  ActivityLogModel,
  AiChatTranscriptModel,
  KnowledgeChunkModel,
  KnowledgeSourceModel,
  McpOAuthStateModel,
  McpOAuthTokenModel,
  WebhookEventModel,
  WhatsAppConnectionModel,
  WhatsAppMessageModel,
} from "./models.js";

const config = loadConfig();
const app = express();

app.disable("x-powered-by");

app.use((req: Request, res: Response, next: NextFunction) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Access-Control-Allow-Origin", config.corsAllowOrigin);
  if (config.corsAllowOrigin !== "*") {
    res.setHeader("Vary", "Origin");
  }
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
  res.setHeader(
    "Access-Control-Allow-Headers",
    "Authorization, Content-Type, X-Service-Key, X-Tenant-Id, X-User-Id"
  );
  if (req.method === "OPTIONS") {
    res.sendStatus(204);
    return;
  }
  next();
});

app.use(express.json({ limit: "15mb" }));

const OBJECT_ID_RE = /^[a-fA-F0-9]{24}$/;

const optionalExpiresAt = z
  .string()
  .datetime({ offset: true })
  .transform((value) => new Date(value))
  .optional();

const webhookEventBody = z.object({
  source: z.string().min(1).max(100),
  direction: z.enum(["inbound", "outbound"]).optional().default("inbound"),
  event_type: z.string().min(1).max(150),
  payload: z.record(z.unknown()).optional().default({}),
  status_code: z.number().int().min(100).max(599).optional(),
  expires_at: optionalExpiresAt,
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
  expires_at: optionalExpiresAt,
});

function asyncHandler(
  fn: (req: AuthedRequest, res: Response, next: NextFunction) => Promise<void>
): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    void fn(req as AuthedRequest, res, next).catch(next);
  };
}

function parseLimit(raw: unknown, fallback = 50, max = 200): number {
  const n = typeof raw === "string" ? Number.parseInt(raw, 10) : NaN;
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.min(n, max);
}

function parseBeforeCursor(
  raw: unknown
): { ok: true; date: Date | null } | { ok: false } {
  if (raw === undefined || raw === "") {
    return { ok: true, date: null };
  }
  if (typeof raw !== "string") {
    return { ok: false };
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: true, date: null };
  }
  const ms = Date.parse(trimmed);
  if (Number.isNaN(ms)) {
    return { ok: false };
  }
  return { ok: true, date: new Date(ms) };
}

function parseObjectIdParam(raw: string | string[] | undefined): mongoose.Types.ObjectId | null {
  const id = typeof raw === "string" ? raw.trim() : "";
  if (!OBJECT_ID_RE.test(id)) {
    return null;
  }
  return new mongoose.Types.ObjectId(id);
}

function toCountMap(rows: Array<{ _id: string | null; count: number }>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const row of rows) {
    const key = row._id && row._id.trim() ? row._id : "(unspecified)";
    out[key] = row.count;
  }
  return out;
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

// --- stats (aggregation pipeline) --------------------------------------------
app.get(
  "/api/stats",
  requireAuth,
  requireMongo,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const tenantId = req.auth!.tenant_id;

    interface FacetBucket {
      _id: string | null;
      count: number;
    }
    interface TotalBucket {
      count: number;
    }

    const [webhookAgg, activityAgg, transcriptAgg] = await Promise.all([
      WebhookEventModel.aggregate<{
        total: TotalBucket[];
        by_source: FacetBucket[];
      }>([
        { $match: { tenant_id: tenantId } },
        {
          $facet: {
            total: [{ $count: "count" }],
            by_source: [
              { $group: { _id: "$source", count: { $sum: 1 } } },
              { $sort: { count: -1, _id: 1 } },
            ],
          },
        },
      ]),
      ActivityLogModel.aggregate<{
        total: TotalBucket[];
        by_kind: FacetBucket[];
        by_outcome: FacetBucket[];
      }>([
        { $match: { tenant_id: tenantId } },
        {
          $facet: {
            total: [{ $count: "count" }],
            by_kind: [
              { $group: { _id: "$kind", count: { $sum: 1 } } },
              { $sort: { count: -1, _id: 1 } },
            ],
            by_outcome: [
              { $group: { _id: "$outcome", count: { $sum: 1 } } },
              { $sort: { count: -1, _id: 1 } },
            ],
          },
        },
      ]),
      AiChatTranscriptModel.aggregate<{
        total: TotalBucket[];
        by_model: FacetBucket[];
      }>([
        { $match: { tenant_id: tenantId } },
        {
          $facet: {
            total: [{ $count: "count" }],
            by_model: [
              { $group: { _id: "$model", count: { $sum: 1 } } },
              { $sort: { count: -1, _id: 1 } },
            ],
          },
        },
      ]),
    ]);

    const webhookFacet = webhookAgg[0];
    const activityFacet = activityAgg[0];
    const transcriptFacet = transcriptAgg[0];

    res.json({
      tenant_id: tenantId,
      webhook_events: {
        total: webhookFacet?.total[0]?.count ?? 0,
        by_source: toCountMap(webhookFacet?.by_source ?? []),
      },
      activity_logs: {
        total: activityFacet?.total[0]?.count ?? 0,
        by_kind: toCountMap(activityFacet?.by_kind ?? []),
        by_outcome: toCountMap(activityFacet?.by_outcome ?? []),
      },
      ai_chat_transcripts: {
        total: transcriptFacet?.total[0]?.count ?? 0,
        by_model: toCountMap(transcriptFacet?.by_model ?? []),
      },
    });
  })
);

// --- webhook_events ----------------------------------------------------------
app.post(
  "/api/webhook-events",
  requireAuth,
  requireMongo,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const parsed = webhookEventBody.safeParse(req.body);
    if (!parsed.success) {
      res
        .status(400)
        .json({ error: "Invalid webhook event payload.", details: parsed.error.flatten() });
      return;
    }
    const tenantId = req.auth!.tenant_id;
    const doc = await WebhookEventModel.create({
      ...parsed.data,
      tenant_id: tenantId,
      created_at: new Date(),
    });
    res.status(201).json(doc);
  })
);

app.get(
  "/api/webhook-events",
  requireAuth,
  requireMongo,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const tenantId = req.auth!.tenant_id;
    const filter: Record<string, unknown> = { tenant_id: tenantId };
    if (typeof req.query.source === "string" && req.query.source.trim()) {
      filter.source = req.query.source.trim();
    }
    const cursor = parseBeforeCursor(req.query.before);
    if (!cursor.ok) {
      res.status(400).json({ error: "Invalid 'before' cursor. Expected ISO-8601 timestamp." });
      return;
    }
    if (cursor.date) {
      filter.created_at = { $lt: cursor.date };
    }
    const limit = parseLimit(req.query.limit);
    const items = await WebhookEventModel.find(filter)
      .sort({ created_at: -1 })
      .limit(limit)
      .lean();
    const lastItem = items.length === limit ? items[items.length - 1] : undefined;
    const next_cursor =
      lastItem?.created_at instanceof Date ? lastItem.created_at.toISOString() : null;
    res.json({ items, count: items.length, next_cursor });
  })
);

app.delete(
  "/api/webhook-events/:id",
  requireAuth,
  requireMongo,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const objectId = parseObjectIdParam(req.params.id);
    if (!objectId) {
      res.status(400).json({ error: "Invalid webhook event id." });
      return;
    }
    const deleted = await WebhookEventModel.findOneAndDelete({
      _id: objectId,
      tenant_id: req.auth!.tenant_id,
    }).lean();
    if (!deleted) {
      res.status(404).json({ error: "Webhook event not found." });
      return;
    }
    res.json({ deleted: true, id: objectId.toHexString() });
  })
);

// --- activity_logs -----------------------------------------------------------
app.post(
  "/api/activity-logs",
  requireAuth,
  requireMongo,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const parsed = activityLogBody.safeParse(req.body);
    if (!parsed.success) {
      res
        .status(400)
        .json({ error: "Invalid activity log payload.", details: parsed.error.flatten() });
      return;
    }
    const doc = await ActivityLogModel.create({
      ...parsed.data,
      tenant_id: req.auth!.tenant_id,
      actor_id: req.auth!.user_id,
      created_at: new Date(),
    });
    res.status(201).json(doc);
  })
);

app.get(
  "/api/activity-logs",
  requireAuth,
  requireMongo,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const filter: Record<string, unknown> = { tenant_id: req.auth!.tenant_id };
    if (typeof req.query.lead_id === "string" && req.query.lead_id.trim()) {
      filter.lead_id = req.query.lead_id.trim();
    }
    if (typeof req.query.kind === "string" && req.query.kind.trim()) {
      filter.kind = req.query.kind.trim();
    }
    const cursor = parseBeforeCursor(req.query.before);
    if (!cursor.ok) {
      res.status(400).json({ error: "Invalid 'before' cursor. Expected ISO-8601 timestamp." });
      return;
    }
    if (cursor.date) {
      filter.created_at = { $lt: cursor.date };
    }
    const limit = parseLimit(req.query.limit);
    const items = await ActivityLogModel.find(filter)
      .sort({ created_at: -1 })
      .limit(limit)
      .lean();
    const lastItem = items.length === limit ? items[items.length - 1] : undefined;
    const next_cursor =
      lastItem?.created_at instanceof Date ? lastItem.created_at.toISOString() : null;
    res.json({ items, count: items.length, next_cursor });
  })
);

app.delete(
  "/api/activity-logs/:id",
  requireAuth,
  requireMongo,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const objectId = parseObjectIdParam(req.params.id);
    if (!objectId) {
      res.status(400).json({ error: "Invalid activity log id." });
      return;
    }
    const deleted = await ActivityLogModel.findOneAndDelete({
      _id: objectId,
      tenant_id: req.auth!.tenant_id,
    }).lean();
    if (!deleted) {
      res.status(404).json({ error: "Activity log not found." });
      return;
    }
    res.json({ deleted: true, id: objectId.toHexString() });
  })
);

// --- ai_chat_transcripts -----------------------------------------------------
app.post(
  "/api/ai-transcripts",
  requireAuth,
  requireMongo,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const parsed = aiTranscriptBody.safeParse(req.body);
    if (!parsed.success) {
      res
        .status(400)
        .json({ error: "Invalid AI transcript payload.", details: parsed.error.flatten() });
      return;
    }
    const doc = await AiChatTranscriptModel.create({
      ...parsed.data,
      tenant_id: req.auth!.tenant_id,
      user_id: req.auth!.user_id,
      created_at: new Date(),
    });
    res.status(201).json(doc);
  })
);

app.get(
  "/api/ai-transcripts",
  requireAuth,
  requireMongo,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const filter: Record<string, unknown> = { tenant_id: req.auth!.tenant_id };
    if (typeof req.query.session_id === "string" && req.query.session_id.trim()) {
      filter.session_id = req.query.session_id.trim();
    }
    const cursor = parseBeforeCursor(req.query.before);
    if (!cursor.ok) {
      res.status(400).json({ error: "Invalid 'before' cursor. Expected ISO-8601 timestamp." });
      return;
    }
    if (cursor.date) {
      filter.created_at = { $lt: cursor.date };
    }
    const limit = parseLimit(req.query.limit, 100, 500);
    const items = await AiChatTranscriptModel.find(filter)
      .sort({ created_at: 1 })
      .limit(limit)
      .lean();
    const boundaryItem = items.length === limit ? items[0] : undefined;
    const next_cursor =
      boundaryItem?.created_at instanceof Date ? boundaryItem.created_at.toISOString() : null;
    res.json({ items, count: items.length, next_cursor });
  })
);

// --- knowledge_sources & knowledge_chunks (NotebookLM-style RAG) -------------
const knowledgeIngestBody = z.object({
  title: z.string().min(1).max(180),
  kind: z.enum(["pdf", "text", "csv", "url", "note"]).default("text"),
  file_name: z.string().max(240).optional(),
  url: z.string().url().max(1000).optional(),
  size_bytes: z.number().int().min(0).max(20 * 1024 * 1024).optional(),
  text: z.string().max(200000).optional(),
  pdf_base64: z.string().max(15 * 1024 * 1024).optional(),
});

const knowledgeAskBody = z.object({
  question: z.string().min(2).max(2000),
  source_ids: z.array(z.string().min(1)).optional(),
  top_k: z.number().int().min(1).max(10).optional().default(5),
});

app.get(
  "/api/knowledge/sources",
  requireAuth,
  requireMongo,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const items = await KnowledgeSourceModel.find({ tenant_id: req.auth!.tenant_id })
      .sort({ created_at: -1 })
      .limit(100)
      .lean();
    res.json({ items, count: items.length });
  })
);

app.post(
  "/api/knowledge/ingest",
  requireAuth,
  requireMongo,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const parsed = knowledgeIngestBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: "Invalid knowledge source payload.",
        details: parsed.error.flatten(),
      });
      return;
    }

    const { title, kind, file_name, url, size_bytes, text, pdf_base64 } = parsed.data;
    const tenantId = req.auth!.tenant_id;

    let extractedText = (text ?? "").trim();
    try {
      if (kind === "pdf" && pdf_base64 && !extractedText) {
        extractedText = await extractPdfTextWithGemini(
          pdf_base64,
          file_name ?? title,
          config.geminiApiKey
        );
      } else if (kind === "url" && url && !extractedText) {
        extractedText = await fetchUrlText(url);
      }
    } catch (err) {
      res.status(422).json({
        error: err instanceof Error ? err.message : "Failed to extract text from source.",
      });
      return;
    }

    const chunks = chunkText(extractedText);
    if (chunks.length === 0) {
      res.status(400).json({ error: "No readable text found in that source." });
      return;
    }

    // Create source document first
    const source = await KnowledgeSourceModel.create({
      tenant_id: tenantId,
      title: title.trim(),
      kind,
      file_name,
      url,
      size_bytes,
      chunk_count: chunks.length,
      status: "ready",
      created_at: new Date(),
    });

    // Embed up to 12 chunks synchronously with Gemini (keeps upload fast and resilient)
    let embeddingModel: string | undefined;
    const chunkDocs = [];
    for (let idx = 0; idx < chunks.length; idx++) {
      const piece = chunks[idx]!;
      let vector: number[] = [];
      if (idx < 12 && config.geminiApiKey) {
        const embedded = await embedText(piece, config.geminiApiKey);
        vector = embedded.vector;
        if (embedded.model && !embeddingModel) {
          embeddingModel = embedded.model;
        }
      }
      chunkDocs.push({
        tenant_id: tenantId,
        source_id: String(source._id),
        source_title: source.title,
        chunk_index: idx,
        text: piece,
        embedding: vector,
        created_at: new Date(),
      });
    }

    await KnowledgeChunkModel.insertMany(chunkDocs);
    if (embeddingModel) {
      await KnowledgeSourceModel.updateOne(
        { _id: source._id, tenant_id: tenantId },
        { $set: { embedding_model: embeddingModel } }
      );
    }

    res.status(201).json({
      source: {
        ...source.toObject(),
        embedding_model: embeddingModel,
      },
      chunks_indexed: chunkDocs.length,
      embedded_chunks: chunkDocs.filter((c) => c.embedding.length > 0).length,
    });
  })
);

app.delete(
  "/api/knowledge/sources/:id",
  requireAuth,
  requireMongo,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const objectId = parseObjectIdParam(req.params.id);
    if (!objectId) {
      res.status(400).json({ error: "Invalid source id." });
      return;
    }
    const tenantId = req.auth!.tenant_id;
    const deleted = await KnowledgeSourceModel.findOneAndDelete({
      _id: objectId,
      tenant_id: tenantId,
    }).lean();
    if (!deleted) {
      res.status(404).json({ error: "Knowledge source not found." });
      return;
    }
    await KnowledgeChunkModel.deleteMany({
      tenant_id: tenantId,
      source_id: objectId.toHexString(),
    });
    res.json({ deleted: true, id: objectId.toHexString() });
  })
);

app.post(
  "/api/knowledge/ask",
  requireAuth,
  requireMongo,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const parsed = knowledgeAskBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: "Invalid question payload.",
        details: parsed.error.flatten(),
      });
      return;
    }

    const { question, source_ids, top_k } = parsed.data;
    const tenantId = req.auth!.tenant_id;

    const filter: Record<string, unknown> = { tenant_id: tenantId };
    if (source_ids && source_ids.length > 0) {
      filter.source_id = { $in: source_ids };
    }

    const candidates = await KnowledgeChunkModel.find(filter).limit(300).lean();
    if (candidates.length === 0) {
      res.json({
        answer:
          "No knowledge sources are indexed yet. Upload a PDF, CSV, text file, or paste a note/URL on the left to start asking grounded questions.",
        citations: [],
        mode: "empty",
        model: "none",
      });
      return;
    }

    const hasVectors = candidates.some((c) => Array.isArray(c.embedding) && c.embedding.length > 0);
    const queryEmb =
      hasVectors && config.geminiApiKey
        ? await embedText(question, config.geminiApiKey)
        : { vector: [], model: undefined };

    const useVector = queryEmb.vector.length > 0;

    const ranked = candidates
      .map((c) => {
        const lex = lexicalScore(question, c.text);
        const vec =
          useVector && Array.isArray(c.embedding) && c.embedding.length === queryEmb.vector.length
            ? cosineSimilarity(queryEmb.vector, c.embedding)
            : 0;
        const score = useVector ? vec * 0.72 + lex * 0.28 : lex;
        return { chunk: c, score };
      })
      .sort((a, b) => b.score - a.score)
      .slice(0, top_k);

    const citations: KnowledgeCitation[] = ranked.map((r, i) => ({
      index: i + 1,
      source_id: r.chunk.source_id,
      source_title: r.chunk.source_title,
      snippet: r.chunk.text.slice(0, 260) + (r.chunk.text.length > 260 ? "…" : ""),
      score: Math.round(r.score * 100) / 100,
    }));

    const fullTexts = ranked.map((r) => r.chunk.text);
    const { answer, model } = await answerWithSources(
      question,
      citations,
      fullTexts,
      config.geminiApiKey
    );

    res.json({
      answer,
      citations,
      mode: useVector ? "hybrid_vector" : "lexical",
      model,
    });
  })
);

// --- seo/crawl (Live on-page crawler & technical audit) ----------------------
const seoCrawlBody = z.object({
  url: z.string().url().max(1000),
});

interface CrawlIssue {
  severity: "error" | "warning" | "notice";
  code: string;
  message: string;
}

function decodeHtmlEntities(s: string): string {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function extractTagAttr(html: string, re: RegExp): string {
  const m = html.match(re);
  return m?.[1] ? decodeHtmlEntities(m[1]) : "";
}

app.post(
  "/api/seo/crawl",
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const parsed = seoCrawlBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Please enter a valid http:// or https:// URL." });
      return;
    }

    const target = new URL(parsed.data.url);
    if (target.protocol !== "https:" && target.protocol !== "http:") {
      res.status(400).json({ error: "Only http:// and https:// URLs are supported." });
      return;
    }

    const started = Date.now();
    let html = "";
    let statusCode = 0;
    let finalUrl = target.toString();

    try {
      const pageRes = await fetch(target.toString(), {
        headers: {
          "User-Agent": "ModuIQ-SEOCrawler/1.0 (+https://moduiq.local)",
          Accept: "text/html,application/xhtml+xml",
        },
        redirect: "follow",
        signal: AbortSignal.timeout(12000),
      });
      statusCode = pageRes.status;
      finalUrl = pageRes.url || finalUrl;
      html = await pageRes.text();
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? `Failed to fetch URL: ${err.message}` : "Failed to fetch URL.",
      });
      return;
    }
    const responseMs = Date.now() - started;

    const title = extractTagAttr(html, /<title[^>]*>([\s\S]*?)<\/title>/i);
    const metaDescription =
      extractTagAttr(html, /<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)["']/i) ||
      extractTagAttr(html, /<meta[^>]+content=["']([^"']*)["'][^>]+name=["']description["']/i);
    const canonical =
      extractTagAttr(html, /<link[^>]+rel=["']canonical["'][^>]+href=["']([^"']*)["']/i) ||
      extractTagAttr(html, /<link[^>]+href=["']([^"']*)["'][^>]+rel=["']canonical["']/i);
    const ogImage =
      extractTagAttr(html, /<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']*)["']/i) ||
      extractTagAttr(html, /<meta[^>]+content=["']([^"']*)["'][^>]+property=["']og:image["']/i);
    const robotsMeta =
      extractTagAttr(html, /<meta[^>]+name=["']robots["'][^>]+content=["']([^"']*)["']/i);

    const h1Matches = [...html.matchAll(/<h1[^>]*>([\s\S]*?)<\/h1>/gi)].map((m) =>
      decodeHtmlEntities((m[1] ?? "").replace(/<[^>]+>/g, " "))
    );
    const h2Count = (html.match(/<h2[^>]*>/gi) ?? []).length;

    const imgTags = html.match(/<img\b[^>]*>/gi) ?? [];
    const missingAltCount = imgTags.filter((tag) => {
      const altMatch = tag.match(/\balt=["']([^"']*)["']/i);
      return !altMatch || altMatch[1]?.trim() === "";
    }).length;

    const bodyText = decodeHtmlEntities(
      html
        .replace(/<script[\s\S]*?<\/script>/gi, " ")
        .replace(/<style[\s\S]*?<\/style>/gi, " ")
        .replace(/<[^>]+>/g, " ")
    );
    const wordCount = bodyText ? bodyText.split(/\s+/).filter(Boolean).length : 0;

    // Check robots.txt and sitemap.xml concurrently (best effort, 4s timeout)
    const origin = target.origin;
    const [hasRobotsTxt, hasSitemapXml] = await Promise.all([
      fetch(`${origin}/robots.txt`, { method: "HEAD", signal: AbortSignal.timeout(4000) })
        .then((r) => r.ok)
        .catch(() => false),
      fetch(`${origin}/sitemap.xml`, { method: "HEAD", signal: AbortSignal.timeout(4000) })
        .then((r) => r.ok)
        .catch(() => false),
    ]);

    const issues: CrawlIssue[] = [];
    let score = 100;

    if (statusCode >= 400) {
      issues.push({ severity: "error", code: "http_status", message: `Page returned HTTP ${statusCode}.` });
      score -= 40;
    }
    if (!title) {
      issues.push({ severity: "error", code: "missing_title", message: "Missing <title> tag." });
      score -= 20;
    } else if (title.length < 30 || title.length > 60) {
      issues.push({
        severity: "warning",
        code: "title_length",
        message: `Title length is ${title.length} chars (recommended: 30–60).`,
      });
      score -= 8;
    }
    if (!metaDescription) {
      issues.push({
        severity: "error",
        code: "missing_meta",
        message: "Missing meta description.",
      });
      score -= 15;
    } else if (metaDescription.length < 120 || metaDescription.length > 160) {
      issues.push({
        severity: "warning",
        code: "meta_length",
        message: `Meta description is ${metaDescription.length} chars (recommended: 120–160).`,
      });
      score -= 6;
    }
    if (h1Matches.length === 0) {
      issues.push({ severity: "error", code: "missing_h1", message: "Missing <h1> heading." });
      score -= 12;
    } else if (h1Matches.length > 1) {
      issues.push({
        severity: "warning",
        code: "multiple_h1",
        message: `Found ${h1Matches.length} <h1> tags (recommended: 1).`,
      });
      score -= 5;
    }
    if (robotsMeta.toLowerCase().includes("noindex")) {
      issues.push({ severity: "error", code: "noindex", message: "Page has noindex directive." });
      score -= 25;
    }
    if (!canonical) {
      issues.push({ severity: "warning", code: "missing_canonical", message: "Missing canonical URL tag." });
      score -= 5;
    }
    if (!ogImage) {
      issues.push({ severity: "notice", code: "missing_og_image", message: "Missing OpenGraph og:image." });
      score -= 3;
    }
    if (missingAltCount > 0) {
      issues.push({
        severity: "warning",
        code: "missing_alt",
        message: `${missingAltCount} of ${imgTags.length} image(s) missing alt text.`,
      });
      score -= Math.min(10, missingAltCount * 2);
    }
    if (wordCount < 300) {
      issues.push({
        severity: "notice",
        code: "thin_content",
        message: `Low word count (${wordCount} words; aim for 300+ for organic ranking).`,
      });
      score -= 5;
    }
    if (!hasRobotsTxt) {
      issues.push({ severity: "notice", code: "missing_robots", message: "robots.txt not found at site root." });
      score -= 2;
    }
    if (!hasSitemapXml) {
      issues.push({ severity: "notice", code: "missing_sitemap", message: "sitemap.xml not found at site root." });
      score -= 3;
    }
    if (responseMs > 1500) {
      issues.push({
        severity: "warning",
        code: "slow_ttfb",
        message: `Slow response time (${responseMs} ms; target < 1,500 ms).`,
      });
      score -= 5;
    }

    res.json({
      url: finalUrl,
      status_code: statusCode,
      response_ms: responseMs,
      seo_score: Math.max(0, Math.min(100, score)),
      title,
      meta_description: metaDescription,
      canonical,
      og_image: ogImage,
      h1_count: h1Matches.length,
      h1_sample: h1Matches[0] ?? "",
      h2_count: h2Count,
      images_total: imgTags.length,
      images_missing_alt: missingAltCount,
      word_count: wordCount,
      has_robots_txt: hasRobotsTxt,
      has_sitemap_xml: hasSitemapXml,
      issues,
      crawled_at: new Date().toISOString(),
    });
  })
);

// --- whatsapp (Cloud API 1-click connect, webhook & two-way inbox) -----------
function maskToken(token?: string): string | null {
  if (!token || token.length < 4) return null;
  return `••••${token.slice(-4)}`;
}

function normalizePhone(raw: string): string {
  return raw.replace(/[^\d+]/g, "").trim();
}

const whatsappConnectBody = z.object({
  mode: z.enum(["cloud_api", "meta_oauth", "sandbox"]).default("cloud_api"),
  phone_number_id: z.string().min(1).max(120),
  waba_id: z.string().max(120).optional(),
  display_phone: z.string().max(40).optional(),
  access_token: z.string().max(2000).optional(),
  verify_token: z.string().min(6).max(120).optional(),
});

const whatsappSendBody = z.object({
  to: z.string().min(5).max(32),
  contact_name: z.string().max(120).optional(),
  body: z.string().min(1).max(4096),
});

app.get(
  "/api/whatsapp/connection",
  requireAuth,
  requireMongo,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const conn = await WhatsAppConnectionModel.findOne({
      tenant_id: req.auth!.tenant_id,
    }).lean();

    if (!conn || conn.status !== "connected") {
      res.json({
        connected: false,
        webhook_url: `http://127.0.0.1:${config.port}/api/whatsapp/webhook`,
      });
      return;
    }

    res.json({
      connected: true,
      mode: conn.mode,
      phone_number_id: conn.phone_number_id,
      waba_id: conn.waba_id ?? null,
      display_phone: conn.display_phone ?? null,
      token_masked: maskToken(conn.access_token),
      verify_token: conn.verify_token,
      webhook_url: `http://127.0.0.1:${config.port}/api/whatsapp/webhook`,
      connected_at: conn.connected_at,
    });
  })
);

app.post(
  "/api/whatsapp/connect",
  requireAuth,
  requireMongo,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const parsed = whatsappConnectBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: "Invalid WhatsApp connection details.",
        details: parsed.error.flatten(),
      });
      return;
    }

    const { mode, phone_number_id, waba_id, display_phone, access_token, verify_token } =
      parsed.data;
    const tenantId = req.auth!.tenant_id;
    const generatedVerify =
      verify_token?.trim() || `miq_wa_${crypto.randomBytes(12).toString("hex")}`;

    const conn = await WhatsAppConnectionModel.findOneAndUpdate(
      { tenant_id: tenantId },
      {
        $set: {
          mode,
          phone_number_id: phone_number_id.trim(),
          waba_id: waba_id?.trim() || undefined,
          display_phone: display_phone?.trim() || undefined,
          access_token: access_token?.trim() || undefined,
          verify_token: generatedVerify,
          status: "connected",
          connected_at: new Date(),
        },
      },
      { upsert: true, new: true }
    ).lean();

    res.status(201).json({
      connected: true,
      mode: conn.mode,
      phone_number_id: conn.phone_number_id,
      waba_id: conn.waba_id ?? null,
      display_phone: conn.display_phone ?? null,
      token_masked: maskToken(conn.access_token),
      verify_token: conn.verify_token,
      webhook_url: `http://127.0.0.1:${config.port}/api/whatsapp/webhook`,
      connected_at: conn.connected_at,
    });
  })
);

app.delete(
  "/api/whatsapp/connection",
  requireAuth,
  requireMongo,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    await WhatsAppConnectionModel.deleteOne({ tenant_id: req.auth!.tenant_id });
    res.json({ disconnected: true });
  })
);

// Official Meta webhook verification handshake
app.get(
  "/api/whatsapp/webhook",
  requireMongo,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const mode = req.query["hub.mode"];
    const token = req.query["hub.verify_token"];
    const challenge = req.query["hub.challenge"];

    if (mode !== "subscribe" || typeof token !== "string" || typeof challenge !== "string") {
      res.sendStatus(400);
      return;
    }

    const match = await WhatsAppConnectionModel.findOne({
      verify_token: token,
      status: "connected",
    }).lean();

    if (!match) {
      res.sendStatus(403);
      return;
    }

    res.status(200).send(challenge);
  })
);

// Official Meta Cloud API inbound webhook receiver
app.post(
  "/api/whatsapp/webhook",
  requireMongo,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    interface MetaEntry {
      changes?: Array<{
        value?: {
          metadata?: { phone_number_id?: string };
          contacts?: Array<{ wa_id?: string; profile?: { name?: string } }>;
          messages?: Array<{
            id?: string;
            from?: string;
            text?: { body?: string };
            type?: string;
          }>;
        };
      }>;
    }
    const entries = (req.body as { entry?: MetaEntry[] })?.entry ?? [];
    for (const entry of entries) {
      for (const change of entry.changes ?? []) {
        const val = change.value;
        const phoneNumberId = val?.metadata?.phone_number_id;
        if (!phoneNumberId) continue;

        const conn = await WhatsAppConnectionModel.findOne({
          phone_number_id: phoneNumberId,
          status: "connected",
        }).lean();
        if (!conn) continue;

        const contactNameMap = new Map<string, string>();
        for (const c of val?.contacts ?? []) {
          if (c.wa_id && c.profile?.name) {
            contactNameMap.set(c.wa_id, c.profile.name);
          }
        }

        for (const msg of val?.messages ?? []) {
          const from = msg.from ? normalizePhone(msg.from) : "";
          const textBody = msg.text?.body?.trim() || `[${msg.type ?? "media"} message]`;
          if (!from) continue;

          await WhatsAppMessageModel.create({
            tenant_id: conn.tenant_id,
            contact_phone: from,
            contact_name: contactNameMap.get(msg.from ?? ""),
            direction: "inbound",
            body: textBody,
            status: "received",
            meta_message_id: msg.id,
            created_at: new Date(),
          });

          await WebhookEventModel.create({
            tenant_id: conn.tenant_id,
            source: "whatsapp_cloud_api",
            direction: "inbound",
            event_type: "message.received",
            payload: { from, body: textBody, meta_message_id: msg.id },
            created_at: new Date(),
          });
        }
      }
    }

    res.sendStatus(200);
  })
);

app.get(
  "/api/whatsapp/conversations",
  requireAuth,
  requireMongo,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const tenantId = req.auth!.tenant_id;
    const threads = await WhatsAppMessageModel.aggregate<{
      _id: string;
      contact_name?: string;
      last_message: string;
      last_direction: string;
      last_at: Date;
      message_count: number;
    }>([
      { $match: { tenant_id: tenantId } },
      { $sort: { created_at: -1 } },
      {
        $group: {
          _id: "$contact_phone",
          contact_name: { $first: "$contact_name" },
          last_message: { $first: "$body" },
          last_direction: { $first: "$direction" },
          last_at: { $first: "$created_at" },
          message_count: { $sum: 1 },
        },
      },
      { $sort: { last_at: -1 } },
      { $limit: 100 },
    ]);

    res.json({
      items: threads.map((t) => ({
        contact_phone: t._id,
        contact_name: t.contact_name ?? null,
        last_message: t.last_message,
        last_direction: t.last_direction,
        last_at: t.last_at,
        message_count: t.message_count,
      })),
    });
  })
);

app.get(
  "/api/whatsapp/messages",
  requireAuth,
  requireMongo,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const phone = typeof req.query.phone === "string" ? normalizePhone(req.query.phone) : "";
    if (!phone) {
      res.status(400).json({ error: "Query param 'phone' is required." });
      return;
    }
    const items = await WhatsAppMessageModel.find({
      tenant_id: req.auth!.tenant_id,
      contact_phone: phone,
    })
      .sort({ created_at: 1 })
      .limit(200)
      .lean();
    res.json({ items });
  })
);

app.post(
  "/api/whatsapp/send",
  requireAuth,
  requireMongo,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const parsed = whatsappSendBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: "Invalid message payload.",
        details: parsed.error.flatten(),
      });
      return;
    }

    const tenantId = req.auth!.tenant_id;
    const to = normalizePhone(parsed.data.to);
    const conn = await WhatsAppConnectionModel.findOne({
      tenant_id: tenantId,
      status: "connected",
    }).lean();

    if (!conn) {
      res.status(409).json({ error: "Connect WhatsApp Business first to send messages." });
      return;
    }

    let status: "sent" | "sandbox" | "failed" = "sandbox";
    let metaMessageId: string | undefined;

    if (conn.mode !== "sandbox" && conn.access_token) {
      try {
        const metaRes = await fetch(
          `https://graph.facebook.com/v21.0/${encodeURIComponent(conn.phone_number_id)}/messages`,
          {
            method: "POST",
            headers: {
              Authorization: `Bearer ${conn.access_token}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              messaging_product: "whatsapp",
              to: to.replace(/^\+/, ""),
              type: "text",
              text: { body: parsed.data.body },
            }),
            signal: AbortSignal.timeout(10000),
          }
        );
        if (!metaRes.ok) {
          const errText = await metaRes.text().catch(() => "");
          res.status(502).json({
            error: `Meta WhatsApp API rejected send (HTTP ${metaRes.status}). ${errText.slice(0, 180)}`,
          });
          return;
        }
        const data = (await metaRes.json()) as {
          messages?: Array<{ id?: string }>;
        };
        metaMessageId = data.messages?.[0]?.id;
        status = "sent";
      } catch (err) {
        res.status(502).json({
          error: err instanceof Error ? err.message : "Failed to reach Meta Graph API.",
        });
        return;
      }
    }

    const saved = await WhatsAppMessageModel.create({
      tenant_id: tenantId,
      contact_phone: to,
      contact_name: parsed.data.contact_name?.trim() || undefined,
      direction: "outbound",
      body: parsed.data.body.trim(),
      status,
      meta_message_id: metaMessageId,
      created_at: new Date(),
    });

    res.status(201).json(saved);
  })
);

// --- mcp/probe (Real MCP JSON-RPC 2.0 initialize + tools/list handshake) -----
const mcpProbeBody = z.object({
  endpoint_url: z.string().url().max(1000),
  access_token: z.string().max(4000).optional(),
});

function parseMcpJsonOrSse(rawText: string): Record<string, unknown> | null {
  const trimmed = rawText.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("{")) {
    try {
      return JSON.parse(trimmed) as Record<string, unknown>;
    } catch {
      return null;
    }
  }
  // Streamable HTTP servers may reply with `text/event-stream` (`data: {...}`)
  const lines = trimmed.split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]?.trim() ?? "";
    if (line.startsWith("data:")) {
      const jsonPart = line.slice(5).trim();
      if (jsonPart.startsWith("{")) {
        try {
          return JSON.parse(jsonPart) as Record<string, unknown>;
        } catch {
          continue;
        }
      }
    }
  }
  return null;
}

app.post(
  "/api/mcp/probe",
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const parsed = mcpProbeBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Enter a valid http:// or https:// MCP endpoint URL." });
      return;
    }

    const { endpoint_url, access_token } = parsed.data;
    const urlObj = new URL(endpoint_url);
    if (urlObj.protocol !== "https:" && urlObj.protocol !== "http:") {
      res.status(400).json({ error: "Only http:// and https:// MCP endpoints are supported." });
      return;
    }

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    };
    if (access_token?.trim()) {
      headers.Authorization = `Bearer ${access_token.trim()}`;
    }

    const started = Date.now();
    try {
      const initRes = await fetch(endpoint_url, {
        method: "POST",
        headers,
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: {
            protocolVersion: "2025-03-26",
            capabilities: {},
            clientInfo: { name: "ModuIQ", version: "1.0.0" },
          },
        }),
        signal: AbortSignal.timeout(10000),
      });

      const latencyMs = Date.now() - started;
      const wwwAuth = initRes.headers.get("www-authenticate");
      const sessionId = initRes.headers.get("mcp-session-id");

      if (initRes.status === 401 || initRes.status === 403) {
        res.json({
          ok: false,
          status: "auth_required",
          http_status: initRes.status,
          latency_ms: latencyMs,
          auth_challenge: wwwAuth ?? "Bearer token or OAuth sign-in required.",
          server_info: null,
          tools: [],
        });
        return;
      }

      if (!initRes.ok) {
        const snippet = (await initRes.text().catch(() => "")).slice(0, 220);
        res.json({
          ok: false,
          status: "http_error",
          http_status: initRes.status,
          latency_ms: latencyMs,
          error: snippet || `Server returned HTTP ${initRes.status}.`,
          server_info: null,
          tools: [],
        });
        return;
      }

      const initText = await initRes.text();
      const initJson = parseMcpJsonOrSse(initText);
      const resultObj = initJson?.result as
        | { serverInfo?: { name?: string; version?: string }; protocolVersion?: string }
        | undefined;
      const serverInfo = resultObj?.serverInfo ?? null;

      // Attempt real tools/list discovery using the MCP session ID if provided
      const toolsHeaders: Record<string, string> = { ...headers };
      if (sessionId) {
        toolsHeaders["Mcp-Session-Id"] = sessionId;
      }

      let tools: Array<{ name: string; description: string }> = [];
      try {
        const toolsRes = await fetch(endpoint_url, {
          method: "POST",
          headers: toolsHeaders,
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 2,
            method: "tools/list",
            params: {},
          }),
          signal: AbortSignal.timeout(8000),
        });
        if (toolsRes.ok) {
          const toolsJson = parseMcpJsonOrSse(await toolsRes.text());
          const rawTools = (
            toolsJson?.result as {
              tools?: Array<{ name?: string; description?: string }>;
            }
          )?.tools;
          if (Array.isArray(rawTools)) {
            tools = rawTools
              .filter((t) => typeof t.name === "string" && t.name.length > 0)
              .slice(0, 40)
              .map((t) => ({
                name: String(t.name),
                description: typeof t.description === "string" ? t.description.slice(0, 140) : "",
              }));
          }
        }
      } catch {
        // initialize succeeded even if tools/list wasn't exposed without extra scopes
      }

      res.json({
        ok: Boolean(initJson?.result),
        status: initJson?.result ? "connected" : "not_mcp",
        http_status: initRes.status,
        latency_ms: latencyMs,
        protocol_version: resultObj?.protocolVersion ?? null,
        server_info: serverInfo,
        tools,
        error: initJson?.result
          ? null
          : "Endpoint responded 200 OK, but not with an MCP JSON-RPC initialize result.",
      });
    } catch (err) {
      res.json({
        ok: false,
        status: "unreachable",
        http_status: 0,
        latency_ms: Date.now() - started,
        error: err instanceof Error ? err.message : "Could not reach MCP server.",
        server_info: null,
        tools: [],
      });
    }
  })
);

// --- mcp/discover-oauth (Real RFC 9728 + RFC 8414 OAuth Discovery like AGY) --
app.post(
  "/api/mcp/discover-oauth",
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const parsed = mcpProbeBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Enter a valid http:// or https:// MCP endpoint URL." });
      return;
    }

    const { endpoint_url } = parsed.data;
    const urlObj = new URL(endpoint_url);
    if (urlObj.protocol !== "https:" && urlObj.protocol !== "http:") {
      res.status(400).json({ error: "Only http:// and https:// MCP endpoints are supported." });
      return;
    }

    try {
      // Step 1: Probe MCP endpoint to read WWW-Authenticate header
      const probeRes = await fetch(endpoint_url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: {
            protocolVersion: "2025-03-26",
            capabilities: {},
            clientInfo: { name: "ModuIQ", version: "1.0.0" },
          },
        }),
        signal: AbortSignal.timeout(8000),
      });

      const wwwAuth = probeRes.headers.get("www-authenticate") ?? "";
      const metaMatch = wwwAuth.match(/resource_metadata=["']?([^"',\s]+)["']?/i);
      const resourceMetadataUrl =
        metaMatch?.[1] ?? `${urlObj.origin}/.well-known/oauth-protected-resource`;

      // Step 2: Fetch RFC 9728 Protected Resource Metadata
      let authServers: string[] = [];
      let scopesSupported: string[] = [];
      let resourceMetaOk = false;
      try {
        const rmRes = await fetch(resourceMetadataUrl, {
          signal: AbortSignal.timeout(6000),
        });
        if (rmRes.ok) {
          const rm = (await rmRes.json()) as {
            authorization_servers?: string[];
            scopes_supported?: string[];
          };
          authServers = Array.isArray(rm.authorization_servers) ? rm.authorization_servers : [];
          scopesSupported = Array.isArray(rm.scopes_supported) ? rm.scopes_supported : [];
          resourceMetaOk = true;
        }
      } catch {
        // Fallback to origin metadata below
      }

      // Step 3: Fetch RFC 8414 Authorization Server Metadata
      const issuerBase = (authServers[0] ?? urlObj.origin).replace(/\/+$/, "");
      interface AuthServerMeta {
        issuer?: string;
        authorization_endpoint?: string;
        token_endpoint?: string;
        registration_endpoint?: string;
        scopes_supported?: string[];
      }
      let authServerMeta: AuthServerMeta | null = null;

      for (const candidate of [
        `${issuerBase}/.well-known/oauth-authorization-server`,
        `${issuerBase}/.well-known/openid-configuration`,
      ]) {
        try {
          const asRes = await fetch(candidate, {
            signal: AbortSignal.timeout(6000),
          });
          if (asRes.ok) {
            authServerMeta = (await asRes.json()) as AuthServerMeta;
            break;
          }
        } catch {
          continue;
        }
      }

      const resolvedMeta = authServerMeta as AuthServerMeta | null;

      res.json({
        http_status: probeRes.status,
        www_authenticate: wwwAuth || null,
        resource_metadata_url: resourceMetadataUrl,
        resource_metadata_found: resourceMetaOk,
        authorization_servers: authServers,
        scopes_supported:
          scopesSupported.length > 0
            ? scopesSupported
            : (resolvedMeta?.scopes_supported ?? []),
        authorization_endpoint: resolvedMeta?.authorization_endpoint ?? null,
        token_endpoint: resolvedMeta?.token_endpoint ?? null,
        registration_endpoint: resolvedMeta?.registration_endpoint ?? null,
        supports_dynamic_registration: Boolean(resolvedMeta?.registration_endpoint),
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : "OAuth discovery failed.",
      });
    }
  })
);

// --- mcp/oauth/start (PKCE + Dynamic Client Registration RFC 7591) -----------
const mcpOAuthStartBody = z.object({
  provider: z.string().min(1).max(80),
  display_name: z.string().min(1).max(120),
  endpoint_url: z.string().url().max(1000),
  redirect_uri: z.string().url().max(1000),
  client_id: z.string().max(400).optional(),
  client_secret: z.string().max(400).optional(),
  scope: z.string().max(600).optional(),
});

const mcpOAuthCallbackBody = z.object({
  code: z.string().min(1).max(4000),
  state: z.string().min(8).max(200),
});

function base64Url(buf: Buffer): string {
  return buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

app.post(
  "/api/mcp/oauth/start",
  requireAuth,
  requireMongo,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const parsed = mcpOAuthStartBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid OAuth start payload.", details: parsed.error.flatten() });
      return;
    }

    const { provider, display_name, endpoint_url, redirect_uri, scope } = parsed.data;
    const urlObj = new URL(endpoint_url);

    // 1. Discover OAuth metadata (RFC 9728 -> RFC 8414)
    const probeRes = await fetch(endpoint_url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-03-26",
          capabilities: {},
          clientInfo: { name: "ModuIQ", version: "1.0.0" },
        },
      }),
      signal: AbortSignal.timeout(8000),
    });

    const wwwAuth = probeRes.headers.get("www-authenticate") ?? "";
    const metaMatch = wwwAuth.match(/resource_metadata=["']?([^"',\s]+)["']?/i);
    const resourceMetadataUrl =
      metaMatch?.[1] ?? `${urlObj.origin}/.well-known/oauth-protected-resource`;

    let authServers: string[] = [];
    let rmScopes: string[] = [];
    try {
      const rmRes = await fetch(resourceMetadataUrl, { signal: AbortSignal.timeout(6000) });
      if (rmRes.ok) {
        const rm = (await rmRes.json()) as {
          authorization_servers?: string[];
          scopes_supported?: string[];
        };
        authServers = Array.isArray(rm.authorization_servers) ? rm.authorization_servers : [];
        rmScopes = Array.isArray(rm.scopes_supported) ? rm.scopes_supported : [];
      }
    } catch {
      // continue to origin fallback
    }

    const issuerBase = (authServers[0] ?? urlObj.origin).replace(/\/+$/, "");
    interface AsMeta {
      authorization_endpoint?: string;
      token_endpoint?: string;
      registration_endpoint?: string;
      scopes_supported?: string[];
    }
    let asMeta: AsMeta | null = null;
    for (const candidate of [
      `${issuerBase}/.well-known/oauth-authorization-server`,
      `${issuerBase}/.well-known/openid-configuration`,
    ]) {
      try {
        const asRes = await fetch(candidate, { signal: AbortSignal.timeout(6000) });
        if (asRes.ok) {
          asMeta = (await asRes.json()) as AsMeta;
          break;
        }
      } catch {
        continue;
      }
    }

    const resolvedAs = asMeta as AsMeta | null;
    if (!resolvedAs?.authorization_endpoint || !resolvedAs?.token_endpoint) {
      res.status(422).json({
        error:
          "This endpoint does not advertise OAuth authorization/token metadata. Use a Bearer access token instead.",
      });
      return;
    }

    // 2. Resolve client_id (User input -> Env var -> Dynamic Client Registration RFC 7591)
    const envPrefix = `OAUTH_${provider.toUpperCase().replace(/[^A-Z0-9]/g, "_")}`;
    let clientId = parsed.data.client_id?.trim() || process.env[`${envPrefix}_CLIENT_ID`]?.trim() || "";
    let clientSecret =
      parsed.data.client_secret?.trim() || process.env[`${envPrefix}_CLIENT_SECRET`]?.trim() || undefined;
    let registrationMode: "user" | "env" | "dynamic" = parsed.data.client_id?.trim()
      ? "user"
      : clientId
        ? "env"
        : "dynamic";

    if (!clientId && resolvedAs.registration_endpoint) {
      const regRes = await fetch(resolvedAs.registration_endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          client_name: "ModuIQ CRM",
          redirect_uris: [redirect_uri],
          grant_types: ["authorization_code", "refresh_token"],
          response_types: ["code"],
          token_endpoint_auth_method: "none",
        }),
        signal: AbortSignal.timeout(8000),
      });
      if (!regRes.ok) {
        const errBody = (await regRes.text().catch(() => "")).slice(0, 200);
        res.status(422).json({
          error: `Dynamic Client Registration failed (HTTP ${regRes.status}). Provide a registered Client ID instead. ${errBody}`,
        });
        return;
      }
      const regData = (await regRes.json()) as { client_id?: string; client_secret?: string };
      if (!regData.client_id) {
        res.status(422).json({ error: "Registration endpoint did not return a client_id." });
        return;
      }
      clientId = regData.client_id;
      clientSecret = regData.client_secret;
      registrationMode = "dynamic";
    }

    if (!clientId) {
      res.status(422).json({
        error: `${display_name} does not support Dynamic Client Registration. Enter your OAuth App Client ID (or set ${envPrefix}_CLIENT_ID in .env) to enable browser OAuth redirect.`,
        authorization_endpoint: resolvedAs.authorization_endpoint,
      });
      return;
    }

    // 3. Build PKCE S256 challenge + persist one-time state
    const codeVerifier = base64Url(crypto.randomBytes(32));
    const codeChallenge = base64Url(crypto.createHash("sha256").update(codeVerifier).digest());
    const state = base64Url(crypto.randomBytes(24));

    await McpOAuthStateModel.create({
      state,
      tenant_id: req.auth!.tenant_id,
      user_id: req.auth!.user_id,
      provider,
      display_name,
      endpoint_url,
      token_endpoint: resolvedAs.token_endpoint,
      client_id: clientId,
      client_secret: clientSecret,
      code_verifier: codeVerifier,
      redirect_uri,
      created_at: new Date(),
      expires_at: new Date(Date.now() + 10 * 60 * 1000),
    });

    const authUrl = new URL(resolvedAs.authorization_endpoint);
    authUrl.searchParams.set("response_type", "code");
    authUrl.searchParams.set("client_id", clientId);
    authUrl.searchParams.set("redirect_uri", redirect_uri);
    authUrl.searchParams.set("state", state);
    authUrl.searchParams.set("code_challenge", codeChallenge);
    authUrl.searchParams.set("code_challenge_method", "S256");

    const finalScope =
      scope?.trim() ||
      (rmScopes.length > 0
        ? rmScopes.join(" ")
        : (resolvedAs.scopes_supported ?? []).slice(0, 8).join(" "));
    if (finalScope) {
      authUrl.searchParams.set("scope", finalScope);
    }

    res.json({
      authorize_url: authUrl.toString(),
      state,
      registration_mode: registrationMode,
    });
  })
);

app.post(
  "/api/mcp/oauth/callback",
  requireAuth,
  requireMongo,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const parsed = mcpOAuthCallbackBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Missing code or state parameter." });
      return;
    }

    const { code, state } = parsed.data;
    const tenantId = req.auth!.tenant_id;

    const record = await McpOAuthStateModel.findOneAndDelete({
      state,
      tenant_id: tenantId,
    }).lean();

    if (!record) {
      res.status(400).json({ error: "OAuth session expired or invalid state." });
      return;
    }

    const form = new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: record.redirect_uri,
      client_id: record.client_id,
      code_verifier: record.code_verifier,
    });
    if (record.client_secret) {
      form.set("client_secret", record.client_secret);
    }

    const tokenRes = await fetch(record.token_endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
      },
      body: form.toString(),
      signal: AbortSignal.timeout(10000),
    });

    if (!tokenRes.ok) {
      const errText = (await tokenRes.text().catch(() => "")).slice(0, 240);
      res.status(502).json({
        error: `Token exchange failed (HTTP ${tokenRes.status}). ${errText}`,
      });
      return;
    }

    const tokenData = (await tokenRes.json()) as {
      access_token?: string;
      refresh_token?: string;
      scope?: string;
    };

    if (!tokenData.access_token) {
      res.status(502).json({ error: "Provider did not return an access_token." });
      return;
    }

    await McpOAuthTokenModel.findOneAndUpdate(
      { tenant_id: tenantId, provider: record.provider, endpoint_url: record.endpoint_url },
      {
        $set: {
          access_token: tokenData.access_token,
          refresh_token: tokenData.refresh_token,
          scope: tokenData.scope,
          connected_at: new Date(),
        },
      },
      { upsert: true }
    );

    // Probe live MCP tools/list using the newly acquired OAuth Bearer token
    let serverInfo: { name?: string; version?: string } | null = null;
    let tools: Array<{ name: string; description: string }> = [];
    try {
      const mcpHeaders: Record<string, string> = {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        Authorization: `Bearer ${tokenData.access_token}`,
      };
      const initRes = await fetch(record.endpoint_url, {
        method: "POST",
        headers: mcpHeaders,
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: {
            protocolVersion: "2025-03-26",
            capabilities: {},
            clientInfo: { name: "ModuIQ", version: "1.0.0" },
          },
        }),
        signal: AbortSignal.timeout(8000),
      });
      const sessionId = initRes.headers.get("mcp-session-id");
      if (initRes.ok) {
        const initJson = parseMcpJsonOrSse(await initRes.text());
        serverInfo =
          (initJson?.result as { serverInfo?: { name?: string; version?: string } })?.serverInfo ??
          null;
        if (sessionId) mcpHeaders["Mcp-Session-Id"] = sessionId;
        const toolsRes = await fetch(record.endpoint_url, {
          method: "POST",
          headers: mcpHeaders,
          body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }),
          signal: AbortSignal.timeout(8000),
        });
        if (toolsRes.ok) {
          const tJson = parseMcpJsonOrSse(await toolsRes.text());
          const raw = (
            tJson?.result as { tools?: Array<{ name?: string; description?: string }> }
          )?.tools;
          if (Array.isArray(raw)) {
            tools = raw
              .filter((t) => typeof t.name === "string")
              .slice(0, 40)
              .map((t) => ({ name: String(t.name), description: t.description ?? "" }));
          }
        }
      }
    } catch {
      // OAuth succeeded even if MCP tools/list timed out
    }

    res.json({
      ok: true,
      provider: record.provider,
      display_name: record.display_name,
      endpoint_url: record.endpoint_url,
      access_token_masked: maskToken(tokenData.access_token),
      server_info: serverInfo,
      tools,
    });
  })
);

app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  console.error("[mongo-events] Unhandled error:", err);
  if (res.headersSent) {
    return;
  }
  res.status(500).json({ error: "Internal server error." });
});

async function main(): Promise<void> {
  await connectMongo(config);
  const server: Server = app.listen(config.port, "0.0.0.0", () => {
    console.log(
      `[mongo-events] Listening on http://127.0.0.1:${config.port} (mongodb=${getMongoStatus()})`
    );
  });

  let shuttingDown = false;
  const shutdown = (signal: NodeJS.Signals): void => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[mongo-events] Received ${signal} — shutting down gracefully...`);

    const forceTimer = setTimeout(() => {
      console.error("[mongo-events] Graceful shutdown timed out; forcing exit.");
      process.exit(1);
    }, 10000);
    forceTimer.unref();

    server.close((closeErr) => {
      if (closeErr) {
        console.error("[mongo-events] Error closing HTTP server:", closeErr);
      }
      void disconnectMongo()
        .then(() => {
          clearTimeout(forceTimer);
          process.exit(closeErr ? 1 : 0);
        })
        .catch((dbErr) => {
          console.error("[mongo-events] Error disconnecting MongoDB:", dbErr);
          clearTimeout(forceTimer);
          process.exit(1);
        });
    });
  };

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}

void main();
