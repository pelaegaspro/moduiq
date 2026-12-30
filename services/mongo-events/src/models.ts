import mongoose, { Schema, type Model } from "mongoose";

export interface WebhookEventDoc {
  tenant_id: string;
  source: string;
  direction: "inbound" | "outbound";
  event_type: string;
  payload: Record<string, unknown>;
  status_code?: number;
  created_at: Date;
  expires_at?: Date;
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
  expires_at?: Date;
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
    expires_at: { type: Date },
  },
  {
    collection: "webhook_events",
    versionKey: false,
  }
);
webhookEventSchema.index({ tenant_id: 1, source: 1, created_at: -1 });
webhookEventSchema.index({ expires_at: 1 }, { expireAfterSeconds: 0, sparse: true });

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
activityLogSchema.index({ tenant_id: 1, kind: 1, created_at: -1 });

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
    expires_at: { type: Date },
  },
  {
    collection: "ai_chat_transcripts",
    versionKey: false,
  }
);
aiChatTranscriptSchema.index({ tenant_id: 1, session_id: 1, created_at: 1 });
aiChatTranscriptSchema.index({ expires_at: 1 }, { expireAfterSeconds: 0, sparse: true });

export interface KnowledgeSourceDoc {
  tenant_id: string;
  title: string;
  kind: "pdf" | "text" | "csv" | "url" | "note";
  file_name?: string;
  url?: string;
  size_bytes?: number;
  chunk_count: number;
  embedding_model?: string;
  status: "ready" | "error";
  created_at: Date;
}

export interface KnowledgeChunkDoc {
  tenant_id: string;
  source_id: string;
  source_title: string;
  chunk_index: number;
  text: string;
  embedding: number[];
  created_at: Date;
}

const knowledgeSourceSchema = new Schema<KnowledgeSourceDoc>(
  {
    tenant_id: { type: String, required: true },
    title: { type: String, required: true },
    kind: { type: String, enum: ["pdf", "text", "csv", "url", "note"], required: true },
    file_name: { type: String },
    url: { type: String },
    size_bytes: { type: Number },
    chunk_count: { type: Number, default: 0 },
    embedding_model: { type: String },
    status: { type: String, enum: ["ready", "error"], default: "ready" },
    created_at: { type: Date, default: Date.now },
  },
  {
    collection: "knowledge_sources",
    versionKey: false,
  }
);
knowledgeSourceSchema.index({ tenant_id: 1, created_at: -1 });

const knowledgeChunkSchema = new Schema<KnowledgeChunkDoc>(
  {
    tenant_id: { type: String, required: true },
    source_id: { type: String, required: true },
    source_title: { type: String, required: true },
    chunk_index: { type: Number, required: true },
    text: { type: String, required: true },
    embedding: { type: [Number], default: [] },
    created_at: { type: Date, default: Date.now },
  },
  {
    collection: "knowledge_chunks",
    versionKey: false,
  }
);
knowledgeChunkSchema.index({ tenant_id: 1, source_id: 1, chunk_index: 1 });

export interface WhatsAppConnectionDoc {
  tenant_id: string;
  mode: "cloud_api" | "meta_oauth" | "sandbox";
  phone_number_id: string;
  waba_id?: string;
  display_phone?: string;
  access_token?: string;
  verify_token: string;
  status: "connected" | "disconnected";
  connected_at: Date;
}

export interface WhatsAppMessageDoc {
  tenant_id: string;
  contact_phone: string;
  contact_name?: string;
  direction: "inbound" | "outbound";
  body: string;
  status: "sent" | "delivered" | "received" | "failed" | "sandbox";
  meta_message_id?: string;
  created_at: Date;
}

const whatsAppConnectionSchema = new Schema<WhatsAppConnectionDoc>(
  {
    tenant_id: { type: String, required: true, unique: true },
    mode: { type: String, enum: ["cloud_api", "meta_oauth", "sandbox"], default: "cloud_api" },
    phone_number_id: { type: String, required: true },
    waba_id: { type: String },
    display_phone: { type: String },
    access_token: { type: String },
    verify_token: { type: String, required: true },
    status: { type: String, enum: ["connected", "disconnected"], default: "connected" },
    connected_at: { type: Date, default: Date.now },
  },
  {
    collection: "whatsapp_connections",
    versionKey: false,
  }
);

const whatsAppMessageSchema = new Schema<WhatsAppMessageDoc>(
  {
    tenant_id: { type: String, required: true },
    contact_phone: { type: String, required: true },
    contact_name: { type: String },
    direction: { type: String, enum: ["inbound", "outbound"], required: true },
    body: { type: String, required: true },
    status: {
      type: String,
      enum: ["sent", "delivered", "received", "failed", "sandbox"],
      default: "sent",
    },
    meta_message_id: { type: String },
    created_at: { type: Date, default: Date.now },
  },
  {
    collection: "whatsapp_messages",
    versionKey: false,
  }
);
whatsAppMessageSchema.index({ tenant_id: 1, contact_phone: 1, created_at: 1 });
whatsAppMessageSchema.index({ tenant_id: 1, created_at: -1 });

export interface McpOAuthStateDoc {
  state: string;
  tenant_id: string;
  user_id?: string;
  provider: string;
  display_name: string;
  endpoint_url: string;
  token_endpoint: string;
  client_id: string;
  client_secret?: string;
  code_verifier: string;
  redirect_uri: string;
  created_at: Date;
  expires_at: Date;
}

export interface McpOAuthTokenDoc {
  tenant_id: string;
  provider: string;
  endpoint_url: string;
  access_token: string;
  refresh_token?: string;
  scope?: string;
  connected_at: Date;
}

const mcpOAuthStateSchema = new Schema<McpOAuthStateDoc>(
  {
    state: { type: String, required: true, unique: true },
    tenant_id: { type: String, required: true },
    user_id: { type: String },
    provider: { type: String, required: true },
    display_name: { type: String, required: true },
    endpoint_url: { type: String, required: true },
    token_endpoint: { type: String, required: true },
    client_id: { type: String, required: true },
    client_secret: { type: String },
    code_verifier: { type: String, required: true },
    redirect_uri: { type: String, required: true },
    created_at: { type: Date, default: Date.now },
    expires_at: { type: Date, required: true },
  },
  { collection: "mcp_oauth_states", versionKey: false }
);
mcpOAuthStateSchema.index({ expires_at: 1 }, { expireAfterSeconds: 0 });

const mcpOAuthTokenSchema = new Schema<McpOAuthTokenDoc>(
  {
    tenant_id: { type: String, required: true },
    provider: { type: String, required: true },
    endpoint_url: { type: String, required: true },
    access_token: { type: String, required: true },
    refresh_token: { type: String },
    scope: { type: String },
    connected_at: { type: Date, default: Date.now },
  },
  { collection: "mcp_oauth_tokens", versionKey: false }
);
mcpOAuthTokenSchema.index({ tenant_id: 1, provider: 1, endpoint_url: 1 }, { unique: true });

export const WebhookEventModel: Model<WebhookEventDoc> =
  mongoose.models.WebhookEvent ??
  mongoose.model<WebhookEventDoc>("WebhookEvent", webhookEventSchema);

export const ActivityLogModel: Model<ActivityLogDoc> =
  mongoose.models.ActivityLog ??
  mongoose.model<ActivityLogDoc>("ActivityLog", activityLogSchema);

export const AiChatTranscriptModel: Model<AiChatTranscriptDoc> =
  mongoose.models.AiChatTranscript ??
  mongoose.model<AiChatTranscriptDoc>("AiChatTranscript", aiChatTranscriptSchema);

export const KnowledgeSourceModel: Model<KnowledgeSourceDoc> =
  mongoose.models.KnowledgeSource ??
  mongoose.model<KnowledgeSourceDoc>("KnowledgeSource", knowledgeSourceSchema);

export const KnowledgeChunkModel: Model<KnowledgeChunkDoc> =
  mongoose.models.KnowledgeChunk ??
  mongoose.model<KnowledgeChunkDoc>("KnowledgeChunk", knowledgeChunkSchema);

export const WhatsAppConnectionModel: Model<WhatsAppConnectionDoc> =
  mongoose.models.WhatsAppConnection ??
  mongoose.model<WhatsAppConnectionDoc>("WhatsAppConnection", whatsAppConnectionSchema);

export const WhatsAppMessageModel: Model<WhatsAppMessageDoc> =
  mongoose.models.WhatsAppMessage ??
  mongoose.model<WhatsAppMessageDoc>("WhatsAppMessage", whatsAppMessageSchema);

export const McpOAuthStateModel: Model<McpOAuthStateDoc> =
  mongoose.models.McpOAuthState ??
  mongoose.model<McpOAuthStateDoc>("McpOAuthState", mcpOAuthStateSchema);

export const McpOAuthTokenModel: Model<McpOAuthTokenDoc> =
  mongoose.models.McpOAuthToken ??
  mongoose.model<McpOAuthTokenDoc>("McpOAuthToken", mcpOAuthTokenSchema);
