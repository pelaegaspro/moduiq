import mongoose, { Schema, type Model } from "mongoose";

export interface WebhookEventDoc {
  tenant_id: string;
  source: string;
  direction: "inbound" | "outbound";
  event_type: string;
  payload: Record<string, unknown>;
  status_code?: number;
  created_at: Date;
}

export interface ActivityLogDoc {
  tenant_id: string;
  lead_id: string;
  kind: string;
  subject?: string;
  body?: string;
  outcome?: string;
  duration_minutes?: number;
  actor_id?: string;
  metadata: Record<string, unknown>;
  created_at: Date;
}

export interface AiChatTranscriptDoc {
  tenant_id: string;
  session_id: string;
  user_id?: string;
  role: "user" | "assistant" | "tool";
  content: string;
  model?: string;
  tool_calls: Array<Record<string, unknown>>;
  metadata: Record<string, unknown>;
  created_at: Date;
}

const webhookEventSchema = new Schema<WebhookEventDoc>(
  {
    tenant_id: { type: String, required: true },
    source: { type: String, required: true },
    direction: { type: String, enum: ["inbound", "outbound"], default: "inbound" },
    event_type: { type: String, required: true },
    payload: { type: Schema.Types.Mixed, default: {} },
    status_code: { type: Number },
    created_at: { type: Date, default: Date.now },
  },
  {
    collection: "webhook_events",
    versionKey: false,
  }
);
webhookEventSchema.index({ tenant_id: 1, source: 1, created_at: -1 });

const activityLogSchema = new Schema<ActivityLogDoc>(
  {
    tenant_id: { type: String, required: true },
    lead_id: { type: String, required: true },
    kind: { type: String, required: true },
    subject: { type: String },
    body: { type: String },
    outcome: { type: String },
    duration_minutes: { type: Number },
    actor_id: { type: String },
    metadata: { type: Schema.Types.Mixed, default: {} },
    created_at: { type: Date, default: Date.now },
  },
  {
    collection: "activity_logs",
    versionKey: false,
  }
);
activityLogSchema.index({ tenant_id: 1, lead_id: 1, created_at: -1 });

const aiChatTranscriptSchema = new Schema<AiChatTranscriptDoc>(
  {
    tenant_id: { type: String, required: true },
    session_id: { type: String, required: true },
    user_id: { type: String },
    role: { type: String, enum: ["user", "assistant", "tool"], required: true },
    content: { type: String, required: true },
    model: { type: String },
    tool_calls: { type: Schema.Types.Mixed, default: [] },
    metadata: { type: Schema.Types.Mixed, default: {} },
    created_at: { type: Date, default: Date.now },
  },
  {
    collection: "ai_chat_transcripts",
    versionKey: false,
  }
);
aiChatTranscriptSchema.index({ tenant_id: 1, session_id: 1, created_at: 1 });

export const WebhookEventModel: Model<WebhookEventDoc> =
  mongoose.models.WebhookEvent ??
  mongoose.model<WebhookEventDoc>("WebhookEvent", webhookEventSchema);

export const ActivityLogModel: Model<ActivityLogDoc> =
  mongoose.models.ActivityLog ??
  mongoose.model<ActivityLogDoc>("ActivityLog", activityLogSchema);

export const AiChatTranscriptModel: Model<AiChatTranscriptDoc> =
  mongoose.models.AiChatTranscript ??
  mongoose.model<AiChatTranscriptDoc>("AiChatTranscript", aiChatTranscriptSchema);
