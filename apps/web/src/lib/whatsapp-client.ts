import { getSession } from "@/lib/auth-session";
import { MONGO_EVENTS_URL } from "@/lib/knowledge-client";

export interface WhatsAppConnectionDto {
  connected: boolean;
  mode?: "cloud_api" | "meta_oauth" | "sandbox";
  phone_number_id?: string;
  waba_id?: string | null;
  display_phone?: string | null;
  token_masked?: string | null;
  verify_token?: string;
  webhook_url: string;
  connected_at?: string;
}

export interface WhatsAppConversationDto {
  contact_phone: string;
  contact_name: string | null;
  last_message: string;
  last_direction: "inbound" | "outbound";
  last_at: string;
  message_count: number;
}

export interface WhatsAppMessageDto {
  _id: string;
  tenant_id: string;
  contact_phone: string;
  contact_name?: string;
  direction: "inbound" | "outbound";
  body: string;
  status: "sent" | "delivered" | "received" | "failed" | "sandbox";
  meta_message_id?: string;
  created_at: string;
}

async function waFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getSession()?.accessToken;
  if (!token) {
    throw new Error("Please sign in again to access WhatsApp Inbox.");
  }
  const res = await fetch(`${MONGO_EVENTS_URL}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
      ...(init.headers ?? {}),
    },
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data.error ?? `Request failed (HTTP ${res.status}).`);
  }
  return data;
}

export function getWhatsAppConnection(): Promise<WhatsAppConnectionDto> {
  return waFetch<WhatsAppConnectionDto>("/api/whatsapp/connection");
}

export function connectWhatsApp(input: {
  mode: "cloud_api" | "meta_oauth" | "sandbox";
  phone_number_id: string;
  waba_id?: string;
  display_phone?: string;
  access_token?: string;
  verify_token?: string;
}): Promise<WhatsAppConnectionDto> {
  return waFetch<WhatsAppConnectionDto>("/api/whatsapp/connect", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function disconnectWhatsApp(): Promise<{ disconnected: boolean }> {
  return waFetch<{ disconnected: boolean }>("/api/whatsapp/connection", {
    method: "DELETE",
  });
}

export async function listWhatsAppConversations(): Promise<WhatsAppConversationDto[]> {
  const res = await waFetch<{ items: WhatsAppConversationDto[] }>(
    "/api/whatsapp/conversations"
  );
  return res.items;
}

export async function listWhatsAppMessages(phone: string): Promise<WhatsAppMessageDto[]> {
  const res = await waFetch<{ items: WhatsAppMessageDto[] }>(
    `/api/whatsapp/messages?phone=${encodeURIComponent(phone)}`
  );
  return res.items;
}

export function sendWhatsAppMessage(input: {
  to: string;
  contact_name?: string;
  body: string;
}): Promise<WhatsAppMessageDto> {
  return waFetch<WhatsAppMessageDto>("/api/whatsapp/send", {
    method: "POST",
    body: JSON.stringify(input),
  });
}
