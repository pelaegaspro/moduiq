"use client";

import * as React from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { AlertCircle, CheckCircle2, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { createConnector } from "@/lib/api-client";
import { getSession } from "@/lib/auth-session";
import { MONGO_EVENTS_URL } from "@/lib/knowledge-client";

interface CallbackResponse {
  ok: boolean;
  provider: string;
  display_name: string;
  endpoint_url: string;
  server_info: { name?: string; version?: string } | null;
  tools: Array<{ name: string; description: string }>;
  error?: string;
}

function OAuthCallbackInner() {
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();
  const ranRef = React.useRef(false);

  const [status, setStatus] = React.useState<"loading" | "ok" | "error">("loading");
  const [result, setResult] = React.useState<CallbackResponse | null>(null);
  const [errorMsg, setErrorMsg] = React.useState<string>("");

  React.useEffect(() => {
    if (ranRef.current) return;
    ranRef.current = true;

    const errParam = searchParams.get("error_description") ?? searchParams.get("error");
    if (errParam) {
      setStatus("error");
      setErrorMsg(errParam);
      return;
    }

    const code = searchParams.get("code");
    const state = searchParams.get("state");
    if (!code || !state) {
      setStatus("error");
      setErrorMsg("Missing OAuth authorization code or state parameter.");
      return;
    }

    const token = getSession()?.accessToken;
    if (!token) {
      setStatus("error");
      setErrorMsg("Session expired. Please sign in and retry connecting.");
      return;
    }

    void (async () => {
      try {
        const res = await fetch(`${MONGO_EVENTS_URL}/api/mcp/oauth/callback`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ code, state }),
        });
        const data = (await res.json().catch(() => ({}))) as CallbackResponse;
        if (!res.ok || !data.ok) {
          throw new Error(data.error ?? `OAuth callback failed (HTTP ${res.status}).`);
        }

        // Persist connector record in PostgreSQL with discovered tool names
        await createConnector({
          provider: data.provider,
          display_name: data.display_name,
          endpoint_url: data.endpoint_url,
          enabled_tools: data.tools.map((t) => t.name),
        }).catch(() => undefined);

        await queryClient.invalidateQueries({ queryKey: ["connectors"] });
        setResult(data);
        setStatus("ok");
      } catch (err) {
        setStatus("error");
        setErrorMsg(err instanceof Error ? err.message : "Failed to complete OAuth.");
      }
    })();
  }, [searchParams, queryClient]);

  return (
    <div className="mx-auto flex max-w-lg flex-col items-center justify-center py-16 text-center">
      {status === "loading" && (
        <div className="space-y-3">
          <Loader2 className="mx-auto size-7 animate-spin text-primary" />
          <h1 className="text-base font-semibold text-foreground">
            Completing OAuth handshake…
          </h1>
          <p className="text-xs text-muted-foreground">
            Exchanging authorization code and discovering live MCP tools.
          </p>
        </div>
      )}

      {status === "ok" && result && (
        <div className="w-full space-y-4 rounded-xl border border-border bg-card p-6 text-left">
          <div className="flex items-center gap-2 text-emerald-600 dark:text-emerald-400">
            <CheckCircle2 className="size-5" />
            <h1 className="text-base font-semibold text-foreground">
              {result.display_name} connected
            </h1>
          </div>
          <p className="text-xs text-muted-foreground">
            {result.server_info?.name
              ? `Live MCP server: ${result.server_info.name}`
              : result.endpoint_url}
          </p>
          {result.tools.length > 0 && (
            <div className="space-y-1.5 border-t border-border pt-3">
              <div className="text-[11px] font-medium text-foreground">
                Discovered tools ({result.tools.length})
              </div>
              <div className="flex flex-wrap gap-1.5">
                {result.tools.map((t) => (
                  <span
                    key={t.name}
                    className="rounded border border-border bg-muted px-2 py-0.5 font-mono text-[10.5px]"
                  >
                    {t.name}
                  </span>
                ))}
              </div>
            </div>
          )}
          <Link href="/settings/connectors" className="block pt-2">
            <Button size="sm" className="h-8 w-full text-xs">
              Back to Integrations &amp; MCP
            </Button>
          </Link>
        </div>
      )}

      {status === "error" && (
        <div className="w-full space-y-4 rounded-xl border border-destructive/40 bg-destructive/5 p-6 text-left">
          <div className="flex items-center gap-2 text-destructive">
            <AlertCircle className="size-5" />
            <h1 className="text-base font-semibold">OAuth connection failed</h1>
          </div>
          <p className="text-xs text-muted-foreground">{errorMsg}</p>
          <Link href="/settings/connectors" className="block">
            <Button variant="outline" size="sm" className="h-8 w-full text-xs">
              Back to Integrations &amp; MCP
            </Button>
          </Link>
        </div>
      )}
    </div>
  );
}

export default function ConnectorOAuthCallbackPage() {
  return (
    <React.Suspense
      fallback={
        <div className="flex items-center justify-center py-20 text-xs text-muted-foreground">
          <Loader2 className="mr-2 size-4 animate-spin" />
          Loading OAuth callback…
        </div>
      }
    >
      <OAuthCallbackInner />
    </React.Suspense>
  );
}
