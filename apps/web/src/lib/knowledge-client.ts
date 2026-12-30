import { getSession } from "@/lib/auth-session";

export const MONGO_EVENTS_URL = (
  process.env.NEXT_PUBLIC_MONGO_EVENTS_URL ?? "http://127.0.0.1:8090"
).replace(/\/+$/, "");

export interface KnowledgeSourceDto {
  _id: string;
  tenant_id: string;
  title: string;
  kind: "pdf" | "text" | "csv" | "url" | "note";
  file_name?: string;
  url?: string;
  size_bytes?: number;
  chunk_count: number;
  embedding_model?: string;
  status: "ready" | "error";
  created_at: string;
}

export interface KnowledgeCitationDto {
  index: number;
  source_id: string;
  source_title: string;
  snippet: string;
  score: number;
}

export interface KnowledgeAskResponse {
  answer: string;
  citations: KnowledgeCitationDto[];
  mode: "hybrid_vector" | "lexical" | "empty";
  model: string;
}

export interface IngestKnowledgeInput {
  title: string;
  kind: "pdf" | "text" | "csv" | "url" | "note";
  file_name?: string;
  url?: string;
  size_bytes?: number;
  text?: string;
  pdf_base64?: string;
}

async function knowledgeFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getSession()?.accessToken;
  if (!token) {
    throw new Error("Please sign in again to access Knowledge Base.");
  }

  const res = await fetch(`${MONGO_EVENTS_URL}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
      ...(init.headers ?? {}),
    },
  });

  const data = (await res.json().catch(() => ({}))) as { error?: string } & T;
  if (!res.ok) {
    throw new Error(data.error ?? `Request failed (HTTP ${res.status}).`);
  }
  return data;
}

export async function listKnowledgeSources(): Promise<KnowledgeSourceDto[]> {
  const res = await knowledgeFetch<{ items: KnowledgeSourceDto[] }>(
    "/api/knowledge/sources"
  );
  return res.items;
}

export async function ingestKnowledgeSource(
  input: IngestKnowledgeInput
): Promise<{
  source: KnowledgeSourceDto;
  chunks_indexed: number;
  embedded_chunks: number;
}> {
  return knowledgeFetch("/api/knowledge/ingest", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export async function deleteKnowledgeSource(id: string): Promise<void> {
  await knowledgeFetch(`/api/knowledge/sources/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}

export async function askKnowledgeNotebook(input: {
  question: string;
  source_ids?: string[];
  top_k?: number;
}): Promise<KnowledgeAskResponse> {
  return knowledgeFetch<KnowledgeAskResponse>("/api/knowledge/ask", {
    method: "POST",
    body: JSON.stringify(input),
  });
}
