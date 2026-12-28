"use client";

import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Copy, FileSpreadsheet, KeyRound, Link2, Loader2, Pause, Play, Trash2, Webhook } from "lucide-react";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ProviderLogo } from "@/components/connectors/provider-logo";
import {
  API_BASE_URL,
  createConnector,
  deleteConnector,
  fetchAndMigrateFromCrm,
  listConnectors,
  updateConnector,
  type DirectCrmMigrateResponse,
} from "@/lib/api-client";

const PROVIDER_OPTIONS = [
  { id: "custom_mcp", label: "Custom App", defaultUrl: "https://" },
  { id: "n8n", label: "n8n Automation", defaultUrl: "https://" },
  { id: "slack", label: "Slack", defaultUrl: "https://mcp.slack.com/mcp" },
  { id: "notion", label: "Notion", defaultUrl: "https://mcp.notion.com/mcp" },
  { id: "linear", label: "Linear", defaultUrl: "https://mcp.linear.app/mcp" },
  { id: "gmail", label: "Gmail", defaultUrl: "https://gmailmcp.googleapis.com/mcp/v1" },
  {
    id: "google_calendar",
    label: "Google Calendar",
    defaultUrl: "https://calendarmcp.googleapis.com/mcp/v1",
  },
  {
    id: "google_drive",
    label: "Google Drive",
    defaultUrl: "https://drivemcp.googleapis.com/mcp/v1",
  },
  {
    id: "github",
    label: "GitHub",
    defaultUrl: "https://api.githubcopilot.com/mcp/",
  },
  { id: "hubspot", label: "HubSpot", defaultUrl: "https://mcp.hubspot.com" },
  {
    id: "salesforce",
    label: "Salesforce",
    defaultUrl: "https://api.salesforce.com/platform/mcp/v1/platform/headless",
  },
  { id: "jira", label: "Jira (Atlassian)", defaultUrl: "https://mcp.atlassian.com/v2/mcp" },
  { id: "asana", label: "Asana", defaultUrl: "https://mcp.asana.com/v2/mcp" },
  { id: "trello", label: "Trello", defaultUrl: "https://mcp.trello.com/v1" },
  { id: "stripe", label: "Stripe", defaultUrl: "https://mcp.stripe.com" },
  { id: "shopify", label: "Shopify", defaultUrl: "https://setup.shopify.com/mcp" },
  {
    id: "zapier",
    label: "Zapier",
    defaultUrl: "https://mcp.zapier.com/api/v1/connect",
  },
  { id: "airtable", label: "Airtable", defaultUrl: "https://mcp.airtable.com/mcp" },
];

export default function ConnectorsSettingsPage() {
  const queryClient = useQueryClient();
  const [provider, setProvider] = React.useState("custom_mcp");
  const [displayName, setDisplayName] = React.useState("");
  const [endpointUrl, setEndpointUrl] = React.useState("https://");
  const [secretToken, setSecretToken] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [copiedWebhook, setCopiedWebhook] = React.useState(false);
  const [copiedSnippet, setCopiedSnippet] = React.useState(false);

  // Direct old-CRM fetch & import state
  const [migrateProvider, setMigrateProvider] = React.useState<
    "hubspot" | "pipedrive" | "zoho" | "salesforce" | "airtable"
  >("hubspot");
  const [migrateToken, setMigrateToken] = React.useState("");
  const [migrateScope, setMigrateScope] = React.useState("");
  const [migrateEntityMode, setMigrateEntityMode] = React.useState<"both" | "contacts" | "deals">("both");
  const [migrateDupMode, setMigrateDupMode] = React.useState<"update" | "skip">("update");
  const [migrateLimit, setMigrateLimit] = React.useState("500");
  const [migrateResult, setMigrateResult] = React.useState<DirectCrmMigrateResponse | null>(null);
  const [migrateError, setMigrateError] = React.useState<string | null>(null);

  const migrateMutation = useMutation({
    mutationFn: (dryRun: boolean) =>
      fetchAndMigrateFromCrm({
        provider: migrateProvider,
        api_token: migrateToken.trim(),
        target_scope: migrateScope.trim() || undefined,
        entity_mode: migrateEntityMode,
        duplicate_mode: migrateDupMode,
        max_records: Number(migrateLimit) || 500,
        dry_run: dryRun,
      }),
    onSuccess: (res) => {
      setMigrateError(null);
      setMigrateResult(res);
      if (!res.dry_run) {
        void queryClient.invalidateQueries({ queryKey: ["leads"] });
      }
    },
    onError: (err: Error) => {
      setMigrateError(err.message);
    },
  });

  const webhookUrl = `${API_BASE_URL}/webhooks/inbound`;
  const curlSnippet = `curl -X POST "${webhookUrl}" \\\n  -H "Authorization: Bearer YOUR_MODUIQ_TOKEN" \\\n  -H "Content-Type: application/json" \\\n  -d '{"full_name":"Sara Al Mansoori","phone":"+971501234567","email":"sara@example.ae","source":"website","estimated_value_aed":450}'`;

  function copyText(text: string, which: "webhook" | "snippet") {
    void navigator.clipboard.writeText(text);
    if (which === "webhook") {
      setCopiedWebhook(true);
      setTimeout(() => setCopiedWebhook(false), 2000);
    } else {
      setCopiedSnippet(true);
      setTimeout(() => setCopiedSnippet(false), 2000);
    }
  }

  const connectorsQuery = useQuery({
    queryKey: ["connectors"],
    queryFn: listConnectors,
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
      setDisplayName("");
      setEndpointUrl("https://");
      setSecretToken("");
      setError(null);
      void queryClient.invalidateQueries({ queryKey: ["connectors"] });
    },
    onError: (err: Error) => setError(err.message),
  });

  const toggleMutation = useMutation({
    mutationFn: ({ id, next }: { id: string; next: "active" | "paused" }) =>
      updateConnector(id, { status: next }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["connectors"] });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteConnector(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["connectors"] });
    },
  });

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <div className="flex items-center gap-2">
          <Link2 className="size-5 text-primary" />
          <h2 className="text-xl font-semibold tracking-tight">Connected Apps</h2>
        </div>
        <p className="text-xs text-muted-foreground">
          Link external services to your workspace. Credentials are protected automatically on the server.
        </p>
      </div>

      {/* Quick Connect & Old CRM Migration */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader className="pb-2">
            <div className="flex items-center justify-between gap-2">
              <CardTitle className="flex items-center gap-2 text-sm font-semibold">
                <Webhook className="size-4 text-primary" /> Connect Your Website / Storefront
              </CardTitle>
              <Link href="/settings/mcp/tokens">
                <Button variant="outline" size="sm" className="h-7 gap-1 text-[11px]">
                  <KeyRound className="size-3" /> Get API Token
                </Button>
              </Link>
            </div>
            <CardDescription className="text-xs">
              Send leads, checkouts, or WhatsApp events from Shopify, WooCommerce, Next.js, or n8n.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2.5 text-xs">
            <div className="flex items-center gap-1.5">
              <Input readOnly value={webhookUrl} className="h-8 font-mono text-[11px]" />
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 shrink-0 gap-1 text-xs"
                onClick={() => copyText(webhookUrl, "webhook")}
              >
                {copiedWebhook ? <Check className="size-3.5 text-emerald-500" /> : <Copy className="size-3.5" />}
                {copiedWebhook ? "Copied" : "Copy URL"}
              </Button>
            </div>
            <div className="flex items-center justify-between rounded-md border border-border bg-muted/30 px-2.5 py-2">
              <span className="truncate font-mono text-[11px] text-muted-foreground">
                POST /webhooks/inbound · Bearer token (leads:write)
              </span>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-6 shrink-0 gap-1 px-2 text-[11px]"
                onClick={() => copyText(curlSnippet, "snippet")}
              >
                {copiedSnippet ? <Check className="size-3 text-emerald-500" /> : <Copy className="size-3" />}
                {copiedSnippet ? "Copied cURL" : "Copy cURL"}
              </Button>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <div className="flex items-center justify-between gap-2">
              <CardTitle className="flex items-center gap-2 text-sm font-semibold">
                <FileSpreadsheet className="size-4 text-primary" /> Direct Fetch from Old CRM
              </CardTitle>
              <Link href="/leads?import=1">
                <Button variant="ghost" size="sm" className="h-7 text-[11px]">
                  Or upload CSV/Excel
                </Button>
              </Link>
            </div>
            <CardDescription className="text-xs">
              Paste your old CRM API token to fetch contacts &amp; deals directly into ModuIQ—no CSV needed.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2.5 text-xs">
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <select
                value={migrateProvider}
                onChange={(e) => {
                  setMigrateProvider(e.target.value as typeof migrateProvider);
                  setMigrateResult(null);
                  setMigrateError(null);
                }}
                className="h-8 rounded-md border border-input bg-background px-2 text-xs"
              >
                <option value="hubspot">HubSpot (Private App Token)</option>
                <option value="pipedrive">Pipedrive (API Token)</option>
                <option value="zoho">Zoho CRM (OAuth Token)</option>
                <option value="salesforce">Salesforce (Access Token)</option>
                <option value="airtable">Airtable (Personal Access Token)</option>
              </select>
              <Input
                type="password"
                placeholder="Paste CRM API key / token…"
                value={migrateToken}
                onChange={(e) => setMigrateToken(e.target.value)}
                className="h-8 text-xs"
              />
            </div>

            {(migrateProvider === "zoho" ||
              migrateProvider === "salesforce" ||
              migrateProvider === "airtable") && (
              <Input
                placeholder={
                  migrateProvider === "zoho"
                    ? "Zoho region: com, ae, in, or eu (default: com)"
                    : migrateProvider === "salesforce"
                      ? "Instance host (e.g. yourorg.my.salesforce.com)"
                      : "Base & Table (e.g. appXXXXXXXX/Contacts)"
                }
                value={migrateScope}
                onChange={(e) => setMigrateScope(e.target.value)}
                className="h-8 text-xs"
              />
            )}

            <div className="grid grid-cols-3 gap-2">
              <select
                value={migrateEntityMode}
                onChange={(e) => setMigrateEntityMode(e.target.value as typeof migrateEntityMode)}
                className="h-8 rounded-md border border-input bg-background px-2 text-[11px]"
              >
                <option value="both">Contacts + Deals</option>
                <option value="contacts">Contacts Only</option>
                <option value="deals">Deals Only</option>
              </select>
              <select
                value={migrateDupMode}
                onChange={(e) => setMigrateDupMode(e.target.value as typeof migrateDupMode)}
                className="h-8 rounded-md border border-input bg-background px-2 text-[11px]"
              >
                <option value="update">Update Duplicates</option>
                <option value="skip">Skip Duplicates</option>
              </select>
              <select
                value={migrateLimit}
                onChange={(e) => setMigrateLimit(e.target.value)}
                className="h-8 rounded-md border border-input bg-background px-2 text-[11px]"
              >
                <option value="100">Up to 100</option>
                <option value="500">Up to 500</option>
                <option value="1000">Up to 1,000</option>
                <option value="2000">Up to 2,000</option>
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 text-xs"
                disabled={!migrateToken.trim() || migrateMutation.isPending}
                onClick={() => migrateMutation.mutate(true)}
              >
                {migrateMutation.isPending ? <Loader2 className="mr-1 size-3 animate-spin" /> : null}
                Preview Records
              </Button>
              <Button
                type="button"
                size="sm"
                className="h-8 text-xs"
                disabled={!migrateToken.trim() || migrateMutation.isPending}
                onClick={() => migrateMutation.mutate(false)}
              >
                Fetch &amp; Import Now
              </Button>
            </div>

            {migrateError && (
              <div className="rounded-md border border-destructive/40 bg-destructive/10 px-2.5 py-1.5 text-[11px] text-destructive">
                {migrateError}
              </div>
            )}

            {migrateResult && (
              <div className="rounded-md border border-border bg-muted/30 px-2.5 py-2 text-[11px] space-y-1.5">
                <div className="font-medium">
                  {migrateResult.dry_run
                    ? `Preview: ${migrateResult.fetched_count} records across ${migrateResult.pages_fetched} API page(s).`
                    : `Done (${migrateResult.pages_fetched} pages): ${migrateResult.created_count} created, ${migrateResult.updated_count} updated, ${migrateResult.skipped_count} skipped.`}
                </div>
                {migrateResult.preview.slice(0, 4).map((p, idx) => (
                  <div key={idx} className="flex items-center justify-between gap-2 text-muted-foreground">
                    <span className="truncate">
                      • [{p.record_type}] {p.full_name} {p.email ? `(${p.email})` : ""}
                    </span>
                    <span className="shrink-0 capitalize">{p.stage}</span>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-sm font-medium">Add App</CardTitle>
          <CardDescription className="text-xs">
            Enter an HTTPS address and optional access token to connect an app.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setError(null);
              createMutation.mutate();
            }}
            className="space-y-3"
          >
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor="conn-provider" className="text-xs">
                  Type
                </Label>
                <div className="flex items-center gap-2">
                  <ProviderLogo provider={provider} />
                  <select
                    id="conn-provider"
                    value={provider}
                    onChange={(e) => {
                      const next = e.target.value;
                      setProvider(next);
                      const opt = PROVIDER_OPTIONS.find((p) => p.id === next);
                      if (opt && endpointUrl === "https://") {
                        setEndpointUrl(opt.defaultUrl);
                      }
                    }}
                    className="flex h-8 w-full rounded-md border border-input bg-background px-2.5 text-xs outline-none"
                  >
                    {PROVIDER_OPTIONS.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="space-y-1">
                <Label htmlFor="conn-name" className="text-xs">
                  Name
                </Label>
                <Input
                  id="conn-name"
                  placeholder="My connected app"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  required
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="conn-url" className="text-xs">
                  Address (HTTPS)
                </Label>
                <Input
                  id="conn-url"
                  type="url"
                  value={endpointUrl}
                  onChange={(e) => setEndpointUrl(e.target.value)}
                  placeholder="https://example.com/mcp"
                  required
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="conn-secret" className="text-xs">
                  Access token (optional)
                </Label>
                <Input
                  id="conn-secret"
                  type="password"
                  value={secretToken}
                  onChange={(e) => setSecretToken(e.target.value)}
                  placeholder="Stored securely on server"
                  autoComplete="new-password"
                />
              </div>
            </div>

            {error && (
              <div
                role="alert"
                className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
              >
                {error}
              </div>
            )}

            <div className="flex justify-end pt-1">
              <Button size="sm" type="submit" disabled={createMutation.isPending}>
                {createMutation.isPending && (
                  <Loader2 className="size-3.5 animate-spin" />
                )}
                Connect app
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <div className="overflow-hidden rounded-lg border border-border bg-card">
        <div className="border-b border-border px-4 py-2.5 text-xs font-medium">
          Your Apps ({connectorsQuery.data?.length ?? 0})
        </div>
        {connectorsQuery.isLoading ? (
          <div className="flex items-center justify-center py-8 text-xs text-muted-foreground">
            <Loader2 className="mr-2 size-3.5 animate-spin" />
            Loading apps…
          </div>
        ) : (connectorsQuery.data ?? []).length === 0 ? (
          <div className="px-4 py-8 text-center text-xs text-muted-foreground">
            No apps connected yet.
          </div>
        ) : (
          <div className="divide-y divide-border/70">
            {connectorsQuery.data?.map((conn) => (
              <div
                key={conn.id}
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <ProviderLogo provider={conn.provider} />
                    <span className="font-medium text-foreground">
                      {conn.display_name}
                    </span>
                    <span
                      className={
                        conn.status === "active"
                          ? "rounded-md border border-border bg-muted/40 px-2 py-0.5 text-[11px] font-medium capitalize text-emerald-600 dark:text-emerald-400"
                          : "rounded-md border border-border bg-muted/30 px-2 py-0.5 text-[11px] font-normal capitalize text-muted-foreground"
                      }
                    >
                      {conn.status}
                    </span>
                    {conn.has_secret && (
                      <Badge variant="secondary" className="rounded-md px-2 py-0.5 text-[11px] font-normal">
                        Key saved
                      </Badge>
                    )}
                  </div>
                  <p className="font-mono text-[11px] text-muted-foreground">
                    {conn.endpoint_url}
                  </p>
                </div>

                <div className="flex items-center gap-1.5">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={toggleMutation.isPending}
                    onClick={() =>
                      toggleMutation.mutate({
                        id: conn.id,
                        next: conn.status === "active" ? "paused" : "active",
                      })
                    }
                  >
                    {conn.status === "active" ? (
                      <>
                        <Pause className="size-3.5" />
                        Pause
                      </>
                    ) : (
                      <>
                        <Play className="size-3.5" />
                        Resume
                      </>
                    )}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                    disabled={deleteMutation.isPending}
                    onClick={() => deleteMutation.mutate(conn.id)}
                  >
                    <Trash2 className="size-3.5" />
                    Remove
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
