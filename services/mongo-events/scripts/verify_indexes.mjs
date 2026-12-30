import dotenv from "dotenv";
import mongoose from "mongoose";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  ActivityLogModel,
  AiChatTranscriptModel,
  WebhookEventModel,
} from "../dist/models.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, "../../../.env") });
dotenv.config({ path: path.resolve(__dirname, "../.env") });

const TENANT_ID = "tenant_test_jumeirah";

function toCountMap(rows) {
  const out = {};
  for (const row of rows) {
    const key = row._id && String(row._id).trim() ? String(row._id) : "(unspecified)";
    out[key] = row.count;
  }
  return out;
}

function summarizeIndexes(indexes) {
  return indexes.map((idx) => ({
    name: idx.name,
    key: idx.key,
    ...(idx.sparse ? { sparse: true } : {}),
    ...(idx.expireAfterSeconds !== undefined
      ? { expireAfterSeconds: idx.expireAfterSeconds }
      : {}),
  }));
}

async function main() {
  const mongodbUri = (process.env.MONGODB_URI ?? "").trim();
  const mongodbDb = (process.env.MONGODB_DB ?? "moduiq").trim() || "moduiq";

  if (!mongodbUri) {
    console.error(JSON.stringify({ ok: false, error: "MONGODB_URI is not set." }, null, 2));
    process.exit(1);
  }

  try {
    await mongoose.connect(mongodbUri, {
      dbName: mongodbDb,
      serverSelectionTimeoutMS: 8000,
    });

    // Additive only: ensures declared indexes exist without dropping any existing indexes or documents.
    await Promise.all([
      WebhookEventModel.createIndexes(),
      ActivityLogModel.createIndexes(),
      AiChatTranscriptModel.createIndexes(),
    ]);

    const [webhookIndexes, activityIndexes, transcriptIndexes] = await Promise.all([
      WebhookEventModel.collection.indexes(),
      ActivityLogModel.collection.indexes(),
      AiChatTranscriptModel.collection.indexes(),
    ]);

    const [webhookAgg, activityAgg, transcriptAgg] = await Promise.all([
      WebhookEventModel.aggregate([
        { $match: { tenant_id: TENANT_ID } },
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
      ActivityLogModel.aggregate([
        { $match: { tenant_id: TENANT_ID } },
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
      AiChatTranscriptModel.aggregate([
        { $match: { tenant_id: TENANT_ID } },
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

    const summary = {
      ok: true,
      db: mongodbDb,
      tenant_id: TENANT_ID,
      indexes: {
        webhook_events: summarizeIndexes(webhookIndexes),
        activity_logs: summarizeIndexes(activityIndexes),
        ai_chat_transcripts: summarizeIndexes(transcriptIndexes),
      },
      stats: {
        webhook_events: {
          total: webhookAgg[0]?.total[0]?.count ?? 0,
          by_source: toCountMap(webhookAgg[0]?.by_source ?? []),
        },
        activity_logs: {
          total: activityAgg[0]?.total[0]?.count ?? 0,
          by_kind: toCountMap(activityAgg[0]?.by_kind ?? []),
          by_outcome: toCountMap(activityAgg[0]?.by_outcome ?? []),
        },
        ai_chat_transcripts: {
          total: transcriptAgg[0]?.total[0]?.count ?? 0,
          by_model: toCountMap(transcriptAgg[0]?.by_model ?? []),
        },
      },
    };

    console.log(JSON.stringify(summary, null, 2));
  } catch (err) {
    console.error(
      JSON.stringify(
        {
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        },
        null,
        2
      )
    );
    process.exitCode = 1;
  } finally {
    if (mongoose.connection.readyState !== 0) {
      await mongoose.disconnect();
    }
  }
}

void main();
