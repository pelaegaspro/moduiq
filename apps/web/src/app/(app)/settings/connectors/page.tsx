"use client";

import * as React from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowUpRight,
  Check,
  Copy,
  FileSpreadsheet,
  Loader2,
  Lock,
  Pause,
  Play,
  Plus,
  Radar,
  Search,
  Trash2,
  Webhook,
} from "lucide-react";
import { ProviderLogo } from "@/components/connectors/provider-logo";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  API_BASE_URL,
  createConnector,
  deleteConnector,
  fetchAndMigrateFromCrm,
  listConnectors,
  updateConnector,
  type DirectCrmMigrateResponse,
} from "@/lib/api-client";
import { getSession } from "@/lib/auth-session";
import {
  CONNECTOR_CATEGORIES,
  CONNECTORS_CATALOG,
  type ConnectorCategory,
  type ConnectorDef,
} from "@/lib/connectors-catalog";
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

export default function ConnectorsSettingsPage() {
  const queryClient = useQueryClient();

  // Directory filters
  const [category, setCategory] = React.useState<ConnectorCategory>("All");
  const [search, setSearch] = React.useState("");

  // Focused Dialog states (zero clutter on main canvas)
  const [connectOpen, setConnectOpen] = React.useState(false);
  const [webhookOpen, setWebhookOpen] = React.useState(false);
  const [migrateOpen, setMigrateOpen] = React.useState(false);

  // Connect dialog form
  const [provider, setProvider] = React.useState("custom_mcp");
  const [displayName, setDisplayName] = React.useState("");
  const [endpointUrl, setEndpointUrl] = React.useState("https://");
  const [secretToken, setSecretToken] = React.useState("");
  const [connectError, setConnectError] = React.useState<string | null>(null);
  const [probeResult, setProbeResult] = React.useState<McpProbeResult | null>(null);
  const [probeError, setProbeError] = React.useState<string | null>(null);

  // Live row probing
  const [rowProbes, setRowProbes] = React.useState<Record<string, McpProbeResult>>({});
  const [probingRowId, setProbingRowId] = React.useState<string | null>(null);

  // Webhook copy state
  const [copiedKey, setCopiedKey] = React.useState<"url" | "curl" | null>(null);
  const webhookUrl = `${API_BASE_URL}/webhooks/inbound`;
  const curlSnippet = `curl -X POST "${webhookUrl}" \\\n  -H "Authorization: Bearer YOUR_MODUIQ_TOKEN" \\\n  -H "Content-Type: application/json" \\\n  -d '{"full_name":"Sara Al Mansoori","phone":"+971501234567","source":"website"}'`;

  // Migration dialog state
  const [migrateProvider, setMigrateProvider] = React.useState<
    "hubspot" | "pipedrive" | "zoho" | "salesforce" | "airtable"
  >("hubspot");
  const [migrateToken, setMigrateToken] = React.useState("");
  const [migrateScope, setMigrateScope] = React.useState("");
  const [migrateEntityMode, setMigrateEntityMode] = React.useState<
    "both" | "contacts" | "deals"
  >("both");
  const [migrateResult, setMigrateResult] =
    React.useState<DirectCrmMigrateResponse | null>(null);
  const [migrateError, setMigrateError] = React.useState<string | null>(null);

  const connectorsQuery = useQuery({
    queryKey: ["connectors"],
    queryFn: listConnectors,
  });

  const installed = connectorsQuery.data ?? [];

  const filteredCatalog = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    return CONNECTORS_CATALOG.filter((item) => {
      if (category !== "All" && item.category !== category) return false;
      if (!q) return true;
      return (
        item.label.toLowerCase().includes(q) ||
        item.desc.toLowerCase().includes(q) ||
        item.protocol.toLowerCase().includes(q)
      );
    });
  }, [category, search]);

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
        provider,
        display_name: displayName.trim(),
        endpoint_url: endpointUrl.trim(),
        enabled_tools: [],
        secret_token: secretToken.trim() || undefined,
      }),
    onSuccess: () => {
      setConnectOpen(false);
      setDisplayName("");
      setEndpointUrl("https://");
      setSecretToken("");
      setConnectError(null);
      setProbeResult(null);
      void queryClient.invalidateQueries({ queryKey: ["connectors"] });
    },
    onError: (err: Error) => setConnectError(err.message),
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

  const migrateMutation = useMutation({
    mutationFn: (dryRun: boolean) =>
      fetchAndMigrateFromCrm({
        provider: migrateProvider,
        api_token: migrateToken.trim(),
        target_scope: migrateScope.trim() || undefined,
        entity_mode: migrateEntityMode,
        duplicate_mode: "update",
        max_records: 500,
        dry_run: dryRun,
      }),
    onSuccess: (res) => {
      setMigrateError(null);
      setMigrateResult(res);
      if (!res.dry_run) {
        void queryClient.invalidateQueries({ queryKey: ["leads"] });
      }
    },
    onError: (err: Error) => setMigrateError(err.message),
  });

  function openConnectModal(def?: ConnectorDef) {
    setConnectError(null);
    setProbeResult(null);
    setProbeError(null);
    setSecretToken("");
    if (def) {
      setProvider(def.id);
      setDisplayName(def.label);
      setEndpointUrl(def.defaultUrl);
    } else {
      setProvider("custom_mcp");
      setDisplayName("");
      setEndpointUrl("https://");
    }
    setConnectOpen(true);
  }

  async function handleProbeRow(id: string, url: string) {
    setProbingRowId(id);
    try {
      const res = await probeMcpEndpoint(url);
      setRowProbes((prev) => ({ ...prev, [id]: res }));
    } catch (err) {
      setRowProbes((prev) => ({
        ...prev,
        [id]: {
          ok: false,
          status: "unreachable",
          http_status: 0,
          latency_ms: 0,
          server_info: null,
          tools: [],
          error: err instanceof Error ? err.message : "Probe failed.",
        },
      }));
    } finally {
      setProbingRowId(null);
    }
  }

  function copy(text: string, which: "url" | "curl") {
    void navigator.clipboard.writeText(text);
    setCopiedKey(which);
    setTimeout(() => setCopiedKey(null), 1600);
  }

  return (
    <div className="mx-auto max-w-6xl space-y-8">
      {/* Calm Header with Focused Actions */}
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-border pb-5">
        <div className="space-y-1">
          <h1 className="text-xl font-semibold tracking-tight text-foreground">
            Integrations &amp; MCP
          </h1>
          <p className="text-xs text-muted-foreground">
            Connect live MCP servers, ad platforms, and messaging tools to your workspace.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            className="h-8 gap-1.5 text-xs"
            onClick={() => setWebhookOpen(true)}
          >
            <Webhook className="size-3.5" />
            Webhook
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="h-8 gap-1.5 text-xs"
            onClick={() => {
              setMigrateError(null);
              setMigrateResult(null);
              setMigrateOpen(true);
            }}
          >
            <FileSpreadsheet className="size-3.5" />
            Import CRM
          </Button>
          <Link
            href="/settings/connectors/custom_mcp"
            className="inline-flex h-8 items-center gap-1.5 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground transition-colors hover:opacity-90"
          >
            <Plus className="size-3.5" />
            Custom App
          </Link>
        </div>
      </header>

      {/* Section 1: Installed / Connected Apps (Front & Center) */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-foreground">
            Connected
            <span className="ml-1.5 font-normal text-muted-foreground tabular-nums">
              ({installed.length})
            </span>
          </h2>
          <Link
            href="/settings/mcp/tokens"
            className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground"
          >
            Manage API tokens
            <ArrowUpRight className="size-3" />
          </Link>
        </div>

        {connectorsQuery.isLoading ? (
          <div className="flex h-20 items-center justify-center rounded-xl border border-border text-xs text-muted-foreground">
            <Loader2 className="mr-2 size-3.5 animate-spin" />
            Loading connected apps…
          </div>
        ) : installed.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border px-4 py-6 text-center text-xs text-muted-foreground">
            No external apps connected yet. Pick any integration below to get started.
          </div>
        ) : (
          <div className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
            {installed.map((conn) => {
              const probe = rowProbes[conn.id];
              return (
                <div
                  key={conn.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <ProviderLogo provider={conn.provider} />
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="truncate font-medium text-foreground">
                          {conn.display_name}
                        </span>
                        <span
                          className={cn(
                            "rounded px-1.5 py-0.5 text-[10px] font-medium capitalize",
                            conn.status === "active"
                              ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                              : "bg-muted text-muted-foreground"
                          )}
                        >
                          {conn.status}
                        </span>
                        {conn.has_secret && (
                          <span className="inline-flex items-center gap-1 text-[10px] text-muted-foreground">
                            <Lock className="size-2.5" /> Key saved
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 truncate font-mono text-[11px] text-muted-foreground">
                        {conn.endpoint_url}
                      </div>
                      {probe && (
                        <div className="mt-1 text-[11px]">
                          {probe.status === "connected" ? (
                            <span className="text-emerald-600 dark:text-emerald-400">
                              Live MCP · {probe.latency_ms} ms · {probe.tools.length} tool(s)
                            </span>
                          ) : probe.status === "auth_required" ? (
                            <span className="text-amber-600 dark:text-amber-400">
                              Auth required (HTTP {probe.http_status}) · {probe.latency_ms} ms
                            </span>
                          ) : (
                            <span className="text-rose-600 dark:text-rose-400">
                              {probe.error || probe.status}
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 gap-1 px-2.5 text-[11px]"
                      disabled={probingRowId === conn.id}
                      onClick={() => void handleProbeRow(conn.id, conn.endpoint_url)}
                    >
                      {probingRowId === conn.id ? (
                        <Loader2 className="size-3 animate-spin" />
                      ) : (
                        <Radar className="size-3" />
                      )}
                      Test
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-7 px-2 text-[11px]"
                      disabled={toggleMutation.isPending}
                      onClick={() =>
                        toggleMutation.mutate({
                          id: conn.id,
                          next: conn.status === "active" ? "paused" : "active",
                        })
                      }
                    >
                      {conn.status === "active" ? (
                        <Pause className="size-3.5" />
                      ) : (
                        <Play className="size-3.5" />
                      )}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label="Remove integration"
                      className="h-7 px-2 text-muted-foreground hover:text-destructive"
                      disabled={deleteMutation.isPending}
                      onClick={() => deleteMutation.mutate(conn.id)}
                    >
                      <Trash2 className="size-3.5" />
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Section 2: Discover Integrations */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-sm font-semibold text-foreground">
            Discover
            <span className="ml-1.5 font-normal text-muted-foreground tabular-nums">
              ({filteredCatalog.length})
            </span>
          </h2>
          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute top-2.5 left-2.5 size-3.5 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search integrations…"
              className="h-8 rounded-lg pl-8 text-xs"
            />
          </div>
        </div>

        <Tabs
          value={category}
          onValueChange={(v) => setCategory(v as ConnectorCategory)}
        >
          <div className="overflow-x-auto border-b border-border">
            <TabsList variant="line" className="h-9 gap-3">
              {CONNECTOR_CATEGORIES.map((cat) => (
                <TabsTrigger key={cat} value={cat} className="shrink-0 text-xs">
                  {cat}
                </TabsTrigger>
              ))}
            </TabsList>
          </div>
        </Tabs>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {filteredCatalog.map((item) => {
            const isConnected = installed.some(
              (c) => c.provider === item.id && c.status === "active"
            );
            return (
              <div
                key={item.id}
                className="group flex flex-col justify-between gap-4 rounded-xl border border-border bg-card p-4 transition-colors hover:border-foreground/25"
              >
                <div className="flex items-start gap-3">
                  <ProviderLogo provider={item.id} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-[13px] font-semibold text-foreground">
                        {item.label}
                      </span>
                      <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                        {item.protocol}
                      </span>
                      {item.zeroConfigOAuth && (
                        <span className="shrink-0 rounded border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-300">
                          1-Click OAuth
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-xs leading-snug text-muted-foreground">
                      {item.desc}
                    </p>
                  </div>
                </div>

                <div className="flex items-center justify-end gap-2">
                  {item.internalHref && (
                    <Link
                      href={item.internalHref}
                      className="inline-flex h-7 items-center rounded-lg border border-border bg-background px-2.5 text-[11px] font-medium text-foreground transition-colors hover:bg-muted"
                    >
                      Open
                    </Link>
                  )}
                  <Link
                    href={`/settings/connectors/${encodeURIComponent(item.id)}`}
                    className={cn(
                      "inline-flex h-7 items-center rounded-lg px-3 text-[11px] font-medium transition-colors",
                      isConnected
                        ? "border border-border bg-background text-foreground hover:bg-muted"
                        : "bg-primary text-primary-foreground hover:opacity-90"
                    )}
                  >
                    {isConnected ? "Manage" : "Connect"}
                  </Link>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Focused Modal: Connect App / Test Live MCP */}
      <Dialog open={connectOpen} onOpenChange={setConnectOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base">
              <ProviderLogo provider={provider} />
              {displayName || "Connect Custom App"}
            </DialogTitle>
            <DialogDescription className="text-xs">
              Verify the HTTPS endpoint with a live MCP handshake before saving.
            </DialogDescription>
          </DialogHeader>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              setConnectError(null);
              createMutation.mutate();
            }}
            className="space-y-3 py-1 text-xs"
          >
            <div className="space-y-1.5">
              <Label htmlFor="m-name">Display name</Label>
              <Input
                id="m-name"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="e.g. GitHub MCP"
                className="h-9 rounded-lg text-xs"
                required
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="m-url">Endpoint URL (HTTPS)</Label>
              <Input
                id="m-url"
                type="url"
                value={endpointUrl}
                onChange={(e) => setEndpointUrl(e.target.value)}
                placeholder="https://example.com/mcp"
                className="h-9 rounded-lg font-mono text-xs"
                required
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="m-token">Access token (optional)</Label>
              <Input
                id="m-token"
                type="password"
                value={secretToken}
                onChange={(e) => setSecretToken(e.target.value)}
                placeholder="Stored server-side"
                autoComplete="new-password"
                className="h-9 rounded-lg text-xs"
              />
              <p className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
                <Lock className="size-3" />
                Enter tokens here — never paste them in AI chat.
              </p>
            </div>

            {probeError && (
              <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-[11px] text-destructive">
                {probeError}
              </div>
            )}

            {probeResult && (
              <div className="space-y-1.5 rounded-lg border border-border bg-muted/40 p-3 text-[11px]">
                <div className="flex items-center justify-between gap-2 font-medium text-foreground">
                  <span>
                    {probeResult.status === "connected"
                      ? `Connected · ${probeResult.server_info?.name ?? "MCP Server"}`
                      : probeResult.status === "auth_required"
                        ? `Auth required (HTTP ${probeResult.http_status})`
                        : probeResult.status === "not_mcp"
                          ? "200 OK — not an MCP JSON-RPC server"
                          : `Failed (${probeResult.status})`}
                  </span>
                  <span className="text-muted-foreground tabular-nums">
                    {probeResult.latency_ms} ms
                  </span>
                </div>
                {probeResult.error && (
                  <p className="text-destructive">{probeResult.error}</p>
                )}
                {probeResult.tools.length > 0 && (
                  <div className="flex flex-wrap gap-1 pt-1">
                    {probeResult.tools.map((t) => (
                      <span
                        key={t.name}
                        className="rounded border border-border bg-background px-1.5 py-0.5 font-mono text-[10px]"
                      >
                        {t.name}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            )}

            {connectError && (
              <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-[11px] text-destructive">
                {connectError}
              </div>
            )}

            <DialogFooter className="gap-2 pt-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 gap-1.5 text-xs"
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
                type="submit"
                size="sm"
                className="h-8 text-xs"
                disabled={!displayName.trim() || createMutation.isPending}
              >
                {createMutation.isPending ? "Saving…" : "Save & Connect"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Focused Modal: Inbound Webhook */}
      <Dialog open={webhookOpen} onOpenChange={setWebhookOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Website &amp; Storefront Webhook</DialogTitle>
            <DialogDescription className="text-xs">
              Send leads or orders from Shopify, WooCommerce, Next.js, or n8n.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-1 text-xs">
            <div className="flex items-center gap-1.5">
              <Input readOnly value={webhookUrl} className="h-9 font-mono text-xs" />
              <Button
                variant="outline"
                size="sm"
                className="h-9 shrink-0 gap-1 text-xs"
                onClick={() => copy(webhookUrl, "url")}
              >
                {copiedKey === "url" ? (
                  <Check className="size-3.5 text-emerald-500" />
                ) : (
                  <Copy className="size-3.5" />
                )}
                {copiedKey === "url" ? "Copied" : "Copy"}
              </Button>
            </div>
            <div className="flex items-center justify-between rounded-lg border border-border bg-muted/40 px-3 py-2">
              <span className="font-mono text-[11px] text-muted-foreground">
                POST /webhooks/inbound · Bearer token
              </span>
              <Button
                variant="ghost"
                size="sm"
                className="h-6 gap-1 px-2 text-[11px]"
                onClick={() => copy(curlSnippet, "curl")}
              >
                {copiedKey === "curl" ? (
                  <Check className="size-3 text-emerald-500" />
                ) : (
                  <Copy className="size-3" />
                )}
                cURL
              </Button>
            </div>
            <p className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
              <Lock className="size-3" /> Generate your token in{" "}
              <Link href="/settings/mcp/tokens" className="font-medium text-primary hover:underline">
                API Tokens
              </Link>{" "}
              — never paste it in AI chat.
            </p>
          </div>
        </DialogContent>
      </Dialog>

      {/* Focused Modal: Import from Old CRM */}
      <Dialog open={migrateOpen} onOpenChange={setMigrateOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Import from Old CRM</DialogTitle>
            <DialogDescription className="text-xs">
              Fetch contacts and deals directly using your API key — no CSV needed.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-1 text-xs">
            <div className="grid grid-cols-2 gap-2">
              <Select
                value={migrateProvider}
                onValueChange={(v) => v && setMigrateProvider(v as typeof migrateProvider)}
              >
                <SelectTrigger className="h-9 w-full rounded-lg bg-background text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="hubspot" className="text-xs">HubSpot</SelectItem>
                  <SelectItem value="pipedrive" className="text-xs">Pipedrive</SelectItem>
                  <SelectItem value="zoho" className="text-xs">Zoho CRM</SelectItem>
                  <SelectItem value="salesforce" className="text-xs">Salesforce</SelectItem>
                  <SelectItem value="airtable" className="text-xs">Airtable</SelectItem>
                </SelectContent>
              </Select>
              <Select
                value={migrateEntityMode}
                onValueChange={(v) => v && setMigrateEntityMode(v as typeof migrateEntityMode)}
              >
                <SelectTrigger className="h-9 w-full rounded-lg bg-background text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="both" className="text-xs">Contacts + Deals</SelectItem>
                  <SelectItem value="contacts" className="text-xs">Contacts Only</SelectItem>
                  <SelectItem value="deals" className="text-xs">Deals Only</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <Input
              type="password"
              placeholder="Paste CRM API key / token…"
              value={migrateToken}
              onChange={(e) => setMigrateToken(e.target.value)}
              className="h-9 rounded-lg text-xs"
            />
            {(migrateProvider === "zoho" ||
              migrateProvider === "salesforce" ||
              migrateProvider === "airtable") && (
              <Input
                placeholder={
                  migrateProvider === "zoho"
                    ? "Region (com, ae, in, eu)"
                    : migrateProvider === "salesforce"
                      ? "yourorg.my.salesforce.com"
                      : "appXXXXXXXX/Contacts"
                }
                value={migrateScope}
                onChange={(e) => setMigrateScope(e.target.value)}
                className="h-9 rounded-lg text-xs"
              />
            )}
            <p className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
              <Lock className="size-3" /> Enter keys here — never paste them in AI chat.
            </p>
            {migrateError && (
              <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-[11px] text-destructive">
                {migrateError}
              </div>
            )}
            {migrateResult && (
              <div className="rounded-lg border border-border bg-muted/40 px-3 py-2 text-[11px]">
                {migrateResult.dry_run
                  ? `Preview: ${migrateResult.fetched_count} records found.`
                  : `Imported: ${migrateResult.created_count} created, ${migrateResult.updated_count} updated.`}
              </div>
            )}
          </div>
          <DialogFooter className="gap-2">
            <Button
              variant="outline"
              size="sm"
              className="h-8 text-xs"
              disabled={!migrateToken.trim() || migrateMutation.isPending}
              onClick={() => migrateMutation.mutate(true)}
            >
              Preview
            </Button>
            <Button
              size="sm"
              className="h-8 text-xs"
              disabled={!migrateToken.trim() || migrateMutation.isPending}
              onClick={() => migrateMutation.mutate(false)}
            >
              Import Now
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
