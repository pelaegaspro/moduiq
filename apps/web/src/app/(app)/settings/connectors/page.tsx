"use client";

import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link2, Loader2, Pause, Play, Trash2 } from "lucide-react";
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
  createConnector,
  deleteConnector,
  listConnectors,
  updateConnector,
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
                    <Badge
                      className={
                        conn.status === "active"
                          ? "h-4 bg-emerald-600 px-1.5 text-[10px] text-white"
                          : "h-4 bg-muted px-1.5 text-[10px] text-muted-foreground"
                      }
                    >
                      {conn.status}
                    </Badge>
                    {conn.has_secret && (
                      <Badge variant="secondary" className="h-4 px-1.5 text-[10px]">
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
