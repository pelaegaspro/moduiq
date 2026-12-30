"use client";

import * as React from "react";
import { Blocks, ExternalLink } from "lucide-react";
import { isUIResource } from "@mcp-ui/client";

export interface ShibaMcpUiPayload {
  title: string;
  html: string;
  source?: string;
  uri?: string;
  height?: number;
}

/**
 * Helper to detect whether an unknown MCP tool response content block is an
 * official MCP-UI resource (`ui://...`) ready to be rendered in Shiba.
 */
export function extractMcpUiResource(raw: unknown): ShibaMcpUiPayload | null {
  if (!raw || typeof raw !== "object") return null;
  if (!isUIResource(raw as Parameters<typeof isUIResource>[0])) return null;
  const resource = (raw as { resource?: { uri?: string; text?: string; mimeType?: string } }).resource;
  if (!resource || typeof resource.text !== "string") return null;
  return {
    title: resource.uri ? resource.uri.replace(/^ui:\/\//, "") : "MCP Widget",
    html: resource.text,
    uri: resource.uri,
    source: "MCP-UI",
  };
}

export function ShibaMcpUiCard({
  payload,
}: {
  payload: ShibaMcpUiPayload;
}) {
  const height = payload.height ?? 260;

  return (
    <div className="overflow-hidden rounded-2xl border border-border bg-card">
      <div className="flex items-center justify-between gap-2 border-b border-border bg-muted/40 px-3 py-2 text-[11px]">
        <div className="flex min-w-0 items-center gap-1.5 font-medium text-foreground">
          <Blocks className="size-3.5 shrink-0 text-primary" />
          <span className="truncate">{payload.title}</span>
        </div>
        <span className="inline-flex shrink-0 items-center gap-1 rounded bg-background px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground border border-border">
          {payload.source ?? "MCP-UI"}
          <ExternalLink className="size-2.5" />
        </span>
      </div>

      {/* Sandboxed iframe (no allow-same-origin for strict isolation) */}
      <iframe
        title={payload.title}
        srcDoc={payload.html}
        sandbox="allow-scripts allow-forms"
        className="w-full border-0 bg-white dark:bg-slate-950"
        style={{ height }}
      />
    </div>
  );
}
