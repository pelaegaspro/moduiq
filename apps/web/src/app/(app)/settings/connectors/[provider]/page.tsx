"use client";

import * as React from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  ArrowUpRight,
  CheckCircle2,
  ExternalLink,
  Loader2,
  Lock,
  Pause,
  Play,
  Radar,
  Trash2,
} from "lucide-react";
import { ProviderLogo } from "@/components/connectors/provider-logo";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  createConnector,
  deleteConnector,
  listConnectors,
  updateConnector,
} from "@/lib/api-client";
import { getSession } from "@/lib/auth-session";
import { getConnectorDef } from "@/lib/connectors-catalog";
import { MONGO_EVENTS_URL } from "@/lib/knowledge-client";
import { cn } from "@/lib/utils";

interface McpProbeResult {
  ok: boolean;
  status: "connected" | "auth_required" | "http_error" | "not_mcp" | "unreachable";
  http_status: number;
  latency_ms: number;
  protocol_version?: string | null;
  auth_challenge?: string | null;
  server_info: { name?: string; version?: string } | null;
  tools: Array<{ name: string; description: string }>;
  error?: string | null;
}

async function probeMcpEndpoint(
  endpoint_url: string,
  access_token?: string
): Promise<McpProbeResult> {
  const token = getSession()?.accessToken;
  if (!token) {
    throw new Error("Please sign in again to test MCP endpoints.");
  }
  const res = await fetch(`${MONGO_EVENTS_URL}/api/mcp/probe`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      endpoint_url,
      access_token: access_token?.trim() || undefined,
    }),
  });
  const data = (await res.json().catch(() => ({}))) as McpProbeResult & {
    error?: string;
  };
  if (!res.ok) {
    throw new Error(data.error ?? `Probe failed (HTTP ${res.status}).`);
  }
  return data;
}

interface McpOAuthDiscovery {
  http_status: number;
  www_authenticate: string | null;
  resource_metadata_url: string;
  resource_metadata_found: boolean;
  authorization_servers: string[];
  scopes_supported: string[];
  authorization_endpoint: string | null;
  token_endpoint: string | null;
  registration_endpoint: string | null;
  supports_dynamic_registration: boolean;
}

async function discoverMcpOAuth(endpoint_url: string): Promise<McpOAuthDiscovery> {
  const token = getSession()?.accessToken;
  if (!token) {
    throw new Error("Please sign in again to discover MCP OAuth.");
  }
  const res = await fetch(`${MONGO_EVENTS_URL}/api/mcp/discover-oauth`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ endpoint_url }),
  });
  const data = (await res.json().catch(() => ({}))) as McpOAuthDiscovery & {
    error?: string;
  };
  if (!res.ok) {
    throw new Error(data.error ?? `OAuth discovery failed (HTTP ${res.status}).`);
  }
  return data;
}

export default function ConnectorDetailTemplatePage() {
  const params = useParams<{ provider: string }>();
  const router = useRouter();
  const queryClient = useQueryClient();
  const providerSlug = decodeURIComponent(params?.provider ?? "custom_mcp");
  const def = React.useMemo(() => getConnectorDef(providerSlug), [providerSlug]);

  const [displayName, setDisplayName] = React.useState(def.label);
  const [endpointUrl, setEndpointUrl] = React.useState(def.defaultUrl);
  const [secretToken, setSecretToken] = React.useState("");
  const [saveError, setSaveError] = React.useState<string | null>(null);
  const [probeResult, setProbeResult] = React.useState<McpProbeResult | null>(null);
  const [probeError, setProbeError] = React.useState<string | null>(null);
  const [oauthInfo, setOauthInfo] = React.useState<McpOAuthDiscovery | null>(null);
  const [oauthError, setOauthError] = React.useState<string | null>(null);
  const [oauthChecking, setOauthChecking] = React.useState(false);
  const [clientId, setClientId] = React.useState("");
  const [oauthStarting, setOauthStarting] = React.useState(false);

  // Auto-run real RFC 9728 / 8414 OAuth discovery on mount for MCP providers
  React.useEffect(() => {
    setDisplayName(def.label);
    setEndpointUrl(def.defaultUrl);
    setSecretToken("");
    setSaveError(null);
    setProbeResult(null);
    setProbeError(null);
    setOauthInfo(null);
    setOauthError(null);

    if (def.protocol !== "MCP" || !def.defaultUrl || def.defaultUrl === "https://") {
      return;
    }

    let cancelled = false;
    setOauthChecking(true);
    void discoverMcpOAuth(def.defaultUrl)
      .then((info) => {
        if (!cancelled) setOauthInfo(info);
      })
      .catch(() => {
        // Silent auto-probe failure; user can still click Discover OAuth manually
      })
      .finally(() => {
        if (!cancelled) setOauthChecking(false);
      });
    return () => {
      cancelled = true;
    };
  }, [def]);

  async function handleStartOAuth() {
    setOauthError(null);
    setOauthStarting(true);
    try {
      const token = getSession()?.accessToken;
      if (!token) throw new Error("Please sign in again to start OAuth.");
      const redirectUri = `${window.location.origin}/settings/connectors/callback`;
      const res = await fetch(`${MONGO_EVENTS_URL}/api/mcp/oauth/start`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          provider: def.id,
          display_name: displayName.trim() || def.label,
          endpoint_url: endpointUrl.trim(),
          redirect_uri: redirectUri,
          client_id: clientId.trim() || undefined,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        authorize_url?: string;
        error?: string;
      };
      if (!res.ok || !data.authorize_url) {
        throw new Error(data.error ?? `OAuth start failed (HTTP ${res.status}).`);
      }
      window.location.href = data.authorize_url;
    } catch (err) {
      setOauthError(err instanceof Error ? err.message : "Could not start OAuth redirect.");
      setOauthStarting(false);
    }
  }

  const oauthMutation = useMutation({
    mutationFn: () => discoverMcpOAuth(endpointUrl.trim()),
    onSuccess: (res) => {
      setOauthError(null);
      setOauthInfo(res);
    },
    onError: (err: Error) => {
      setOauthInfo(null);
      setOauthError(err.message);
    },
  });

  const connectorsQuery = useQuery({
    queryKey: ["connectors"],
    queryFn: listConnectors,
  });

  const existing = (connectorsQuery.data ?? []).filter(
    (c) => c.provider === def.id
  );

  const probeMutation = useMutation({
    mutationFn: () => probeMcpEndpoint(endpointUrl.trim(), secretToken),
    onSuccess: (res) => {
      setProbeError(null);
      setProbeResult(res);
    },
    onError: (err: Error) => {
      setProbeResult(null);
      setProbeError(err.message);
    },
  });

  const createMutation = useMutation({
    mutationFn: () =>
      createConnector({
        provider: def.id,
        display_name: displayName.trim(),
        endpoint_url: endpointUrl.trim(),
        enabled_tools: probeResult?.tools.map((t) => t.name) ?? [],
        secret_token: secretToken.trim() || undefined,
      }),
    onSuccess: () => {
      setSecretToken("");
      setSaveError(null);
      void queryClient.invalidateQueries({ queryKey: ["connectors"] });
      router.push("/settings/connectors");
    },
    onError: (err: Error) => setSaveError(err.message),
  });

  const toggleMutation = useMutation({
    mutationFn: ({ id, next }: { id: string; next: "active" | "paused" }) =>
      updateConnector(id, { status: next }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["connectors"] }),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteConnector(id),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["connectors"] }),
  });

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      {/* Back breadcrumb */}
      <div className="flex items-center justify-between gap-3">
        <Link
          href="/settings/connectors"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
        >
          <ArrowLeft className="size-3.5" />
          Back to Integrations &amp; MCP
        </Link>
        <a
          href={def.docsUrl}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground"
        >
          Official Docs
          <ExternalLink className="size-3" />
        </a>
      </div>

      {/* Dynamic Integration Header */}
      <header className="flex flex-wrap items-start justify-between gap-4 border-b border-border pb-5">
        <div className="flex items-start gap-3.5">
          <div className="mt-0.5 scale-125">
            <ProviderLogo provider={def.id} />
          </div>
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl font-semibold tracking-tight text-foreground">
                Connect {def.label}
              </h1>
              <span className="rounded bg-muted px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
                {def.protocol}
              </span>
              <span className="text-xs text-muted-foreground">
                {def.category}
              </span>
            </div>
            <p className="text-xs text-muted-foreground">{def.desc}</p>
          </div>
        </div>

        {def.internalHref && (
          <Link
            href={def.internalHref}
            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-border bg-card px-3 text-xs font-medium text-foreground transition-colors hover:bg-muted"
          >
            Open built-in {def.label}
            <ArrowUpRight className="size-3.5" />
          </Link>
        )}
      </header>

      {/* Main 2-column Template Layout */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        {/* Left: Connection Form */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setSaveError(null);
            createMutation.mutate();
          }}
          className="space-y-4 rounded-xl border border-border bg-card p-5 lg:col-span-2"
        >
          <div className="space-y-1.5">
            <Label htmlFor="tpl-name" className="text-xs font-medium">
              Connection name
            </Label>
            <Input
              id="tpl-name"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder={`e.g. ${def.label} Production`}
              className="h-9 rounded-lg text-xs"
              required
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="tpl-url" className="text-xs font-medium">
              {def.protocol === "MCP" ? "MCP Server Endpoint (HTTPS)" : "API Endpoint (HTTPS)"}
            </Label>
            <Input
              id="tpl-url"
              type="url"
              value={endpointUrl}
              onChange={(e) => setEndpointUrl(e.target.value)}
              placeholder="https://..."
              className="h-9 rounded-lg font-mono text-xs"
              required
            />
          </div>

          {def.protocol === "MCP" && oauthChecking && (
            <div className="flex items-center gap-2 rounded-lg border border-border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
              <Loader2 className="size-3.5 animate-spin text-primary" />
              Checking {def.label} MCP OAuth &amp; auto-registration support…
            </div>
          )}

          {def.protocol === "MCP" && oauthInfo?.supports_dynamic_registration && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-3.5 text-xs">
              <div className="space-y-0.5">
                <div className="font-semibold text-emerald-700 dark:text-emerald-300">
                  Zero-config OAuth supported (no ID needed)
                </div>
                <p className="text-[11px] text-muted-foreground">
                  {def.label} supports Dynamic Client Registration (RFC 7591). Click connect to sign in and auto-fetch all live MCP tools.
                </p>
              </div>
              <Button
                type="button"
                size="sm"
                className="h-8 gap-1.5 bg-emerald-600 text-xs text-white hover:bg-emerald-700"
                disabled={oauthStarting}
                onClick={() => void handleStartOAuth()}
              >
                {oauthStarting ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <ExternalLink className="size-3.5" />
                )}
                Connect {def.label}
              </Button>
            </div>
          )}

          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Label htmlFor="tpl-token" className="text-xs font-medium">
                Access token / API key{" "}
                {oauthInfo?.supports_dynamic_registration && (
                  <span className="font-normal text-muted-foreground">(optional — not needed with OAuth above)</span>
                )}
              </Label>
              {def.tokenUrl && !oauthInfo?.supports_dynamic_registration && (
                <a
                  href={def.tokenUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 rounded-md border border-border bg-background px-2 py-0.5 text-[11px] font-medium text-primary transition-colors hover:bg-muted"
                >
                  {def.tokenButtonLabel ?? `Create ${def.label} Token`}
                  <ExternalLink className="size-3" />
                </a>
              )}
            </div>
            <Input
              id="tpl-token"
              type="password"
              value={secretToken}
              onChange={(e) => setSecretToken(e.target.value)}
              placeholder="Stored securely on the server"
              autoComplete="new-password"
              className="h-9 rounded-lg text-xs"
            />
            <p className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
              <Lock className="size-3" />
              {def.authHint} Never paste keys into AI chat.
            </p>
          </div>

          {def.protocol === "MCP" && !oauthInfo?.supports_dynamic_registration && (
            <div className="space-y-1.5">
              <Label htmlFor="tpl-client-id" className="text-xs font-medium">
                OAuth Client ID <span className="font-normal text-muted-foreground">(required for providers without auto-registration)</span>
              </Label>
              <Input
                id="tpl-client-id"
                value={clientId}
                onChange={(e) => setClientId(e.target.value)}
                placeholder="Paste your registered OAuth Client ID"
                className="h-9 rounded-lg font-mono text-xs"
              />
            </div>
          )}

          {/* Live Handshake Result */}
          {probeError && (
            <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              {probeError}
            </div>
          )}

          {probeResult && (
            <div className="space-y-2 rounded-lg border border-border bg-muted/30 p-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span
                  className={cn(
                    "font-medium",
                    probeResult.status === "connected"
                      ? "text-emerald-600 dark:text-emerald-400"
                      : probeResult.status === "auth_required"
                        ? "text-amber-600 dark:text-amber-400"
                        : "text-rose-600 dark:text-rose-400"
                  )}
                >
                  {probeResult.status === "connected"
                    ? `Live MCP Connected · ${probeResult.server_info?.name ?? def.label}`
                    : probeResult.status === "auth_required"
                      ? `Auth required (HTTP ${probeResult.http_status})`
                      : probeResult.status === "not_mcp"
                        ? "200 OK — endpoint is REST, not MCP JSON-RPC"
                        : `Failed (${probeResult.status}${probeResult.http_status ? ` · HTTP ${probeResult.http_status}` : ""})`}
                </span>
                <span className="text-[11px] text-muted-foreground tabular-nums">
                  {probeResult.latency_ms} ms
                  {probeResult.protocol_version ? ` · MCP ${probeResult.protocol_version}` : ""}
                </span>
              </div>

              {probeResult.auth_challenge && (
                <p className="text-[11px] text-amber-700 dark:text-amber-300">
                  Server challenge: <code>{probeResult.auth_challenge.slice(0, 120)}</code>
                </p>
              )}
              {probeResult.error && (
                <p className="text-[11px] text-destructive">{probeResult.error}</p>
              )}
              {probeResult.tools.length > 0 && (
                <div className="space-y-1.5 border-t border-border pt-2">
                  <div className="text-[11px] font-medium text-foreground">
                    Discovered tools ({probeResult.tools.length})
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {probeResult.tools.map((t) => (
                      <span
                        key={t.name}
                        title={t.description}
                        className="rounded border border-border bg-background px-2 py-0.5 font-mono text-[10.5px] text-foreground"
                      >
                        {t.name}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {saveError && (
            <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              {saveError}
            </div>
          )}

          {oauthError && (
            <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              {oauthError}
            </div>
          )}

          {oauthInfo && (
            <div className="space-y-1.5 rounded-lg border border-border bg-muted/30 p-3 text-[11px]">
              <div className="font-medium text-foreground">
                MCP OAuth Discovery (RFC 9728 / RFC 8414)
              </div>
              <div className="text-muted-foreground">
                HTTP {oauthInfo.http_status} · Dynamic Client Registration:{" "}
                <span className="font-medium text-foreground">
                  {oauthInfo.supports_dynamic_registration ? "Supported" : "Not advertised"}
                </span>
              </div>
              {oauthInfo.authorization_endpoint && (
                <div className="truncate font-mono text-muted-foreground">
                  Auth: {oauthInfo.authorization_endpoint}
                </div>
              )}
              {oauthInfo.token_endpoint && (
                <div className="truncate font-mono text-muted-foreground">
                  Token: {oauthInfo.token_endpoint}
                </div>
              )}
              {oauthInfo.scopes_supported.length > 0 && (
                <div className="flex flex-wrap gap-1 pt-1">
                  {oauthInfo.scopes_supported.slice(0, 8).map((sc) => (
                    <span
                      key={sc}
                      className="rounded border border-border bg-background px-1.5 py-0.5 font-mono text-[10px]"
                    >
                      {sc}
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4">
            {def.protocol === "API" ? (
              <span className="text-[11px] text-muted-foreground">
                Standard REST API — paste your key and save directly.
              </span>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-9 gap-1.5 text-xs"
                  disabled={!endpointUrl.trim() || endpointUrl === "https://" || probeMutation.isPending}
                  onClick={() => probeMutation.mutate()}
                >
                  {probeMutation.isPending ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : (
                    <Radar className="size-3.5" />
                  )}
                  Test Handshake
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-9 text-xs"
                  disabled={!endpointUrl.trim() || endpointUrl === "https://" || oauthMutation.isPending}
                  onClick={() => oauthMutation.mutate()}
                >
                  {oauthMutation.isPending ? "Discovering…" : "Discover OAuth"}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  className="h-9 gap-1.5 text-xs"
                  disabled={!endpointUrl.trim() || endpointUrl === "https://" || oauthStarting}
                  onClick={() => void handleStartOAuth()}
                >
                  {oauthStarting ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : (
                    <ExternalLink className="size-3.5" />
                  )}
                  Sign in with OAuth
                </Button>
              </div>
            )}
            <Button
              type="submit"
              size="sm"
              className="h-9 px-4 text-xs"
              disabled={!displayName.trim() || createMutation.isPending}
            >
              {createMutation.isPending ? "Saving…" : "Save & Connect"}
            </Button>
          </div>
        </form>

        {/* Right: Tailored Setup Steps */}
        <aside className="space-y-4">
          <div className="space-y-3 rounded-xl border border-border bg-card p-4">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Setup steps
            </h2>
            <ol className="space-y-2.5 text-xs leading-relaxed text-muted-foreground">
              {def.steps.map((step, i) => (
                <li key={i} className="flex items-start gap-2">
                  <span className="mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full bg-muted text-[10px] font-semibold text-foreground">
                    {i + 1}
                  </span>
                  <span>{step}</span>
                </li>
              ))}
            </ol>
          </div>

          {existing.length > 0 && (
            <div className="space-y-2.5 rounded-xl border border-border bg-card p-4">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Active connections ({existing.length})
              </h2>
              <div className="divide-y divide-border">
                {existing.map((c) => (
                  <div key={c.id} className="flex items-center justify-between gap-2 py-2 text-xs">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 truncate font-medium text-foreground">
                        <CheckCircle2 className="size-3 shrink-0 text-emerald-500" />
                        {c.display_name}
                      </div>
                      <div className="text-[10px] capitalize text-muted-foreground">
                        {c.status}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <Button
                        variant="ghost"
                        size="icon"
                        className="size-7"
                        onClick={() =>
                          toggleMutation.mutate({
                            id: c.id,
                            next: c.status === "active" ? "paused" : "active",
                          })
                        }
                      >
                        {c.status === "active" ? (
                          <Pause className="size-3" />
                        ) : (
                          <Play className="size-3" />
                        )}
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="size-7 text-muted-foreground hover:text-destructive"
                        onClick={() => deleteMutation.mutate(c.id)}
                      >
                        <Trash2 className="size-3" />
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
