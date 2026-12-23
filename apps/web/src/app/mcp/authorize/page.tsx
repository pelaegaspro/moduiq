"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeftRight,
  Check,
  CheckCircle2,
  Copy,
  Loader2,
  Lock,
  ShieldCheck,
  X,
} from "lucide-react";
import { BrandLogo } from "@/components/brand-logo";
import { BrandMark } from "@/components/brand-mark";
import { ThemeToggle } from "@/components/theme-toggle";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useMe } from "@/hooks/use-me";
import {
  API_BASE_URL,
  createMcpToken,
  type CreateMcpTokenResponse,
} from "@/lib/api-client";
import {
  getHasSessionServerSnapshot,
  getHasSessionSnapshot,
  subscribeSession,
} from "@/lib/auth-session";
import { cn } from "@/lib/utils";

interface AgentPreset {
  id: string;
  name: string;
  subtitle: string;
  defaultAccess: AccessLevelId;
  brand: string;
}

type AccessLevelId = "read" | "write" | "full";

const AGENT_PRESETS: AgentPreset[] = [
  {
    id: "antigravity",
    name: "Antigravity",
    subtitle: "Connect directly as a workspace agent",
    defaultAccess: "full",
    brand: "google",
  },
  {
    id: "claude_code",
    name: "Claude Code",
    subtitle: "Connect Claude CLI or Desktop",
    defaultAccess: "full",
    brand: "claude_code",
  },
  {
    id: "google_gemini",
    name: "Google Gemini / AI",
    subtitle: "Connect a cloud AI agent",
    defaultAccess: "write",
    brand: "google_gemini",
  },
  {
    id: "cursor",
    name: "Cursor / Custom Agent",
    subtitle: "Connect any compatible AI tool",
    defaultAccess: "write",
    brand: "cursor",
  },
];

const ACCESS_LEVELS: {
  id: AccessLevelId;
  title: string;
  desc: string;
  badge?: string;
  scopes: string[];
}[] = [
  {
    id: "read",
    title: "Read only",
    desc: "View workspace records, tasks, and custom screens.",
    scopes: ["leads:read", "tasks:read", "modules:read", "marketplace:read"],
  },
  {
    id: "write",
    title: "Read & write",
    desc: "View and create records and follow-up tasks.",
    scopes: [
      "leads:read",
      "leads:write",
      "tasks:read",
      "tasks:write",
      "modules:read",
      "marketplace:read",
    ],
  },
  {
    id: "full",
    title: "Full workspace",
    desc: "Read, create records & tasks, and add new custom screens inside your CRM.",
    badge: "Recommended",
    scopes: [
      "leads:read",
      "leads:write",
      "tasks:read",
      "tasks:write",
      "modules:read",
      "modules:write",
      "marketplace:read",
    ],
  },
];

function AuthorizePortalInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();
  const hasSession = React.useSyncExternalStore(
    subscribeSession,
    getHasSessionSnapshot,
    getHasSessionServerSnapshot
  );
  const { data: me, isLoading: meLoading } = useMe();

  const initialClient = searchParams.get("client") ?? "antigravity";
  const matchedPreset =
    AGENT_PRESETS.find((p) => p.id === initialClient) ?? AGENT_PRESETS[0];

  const [selectedAgentId, setSelectedAgentId] = React.useState(matchedPreset.id);
  const [label, setLabel] = React.useState(matchedPreset.name);
  const [accessLevel, setAccessLevel] = React.useState<AccessLevelId>(
    matchedPreset.defaultAccess
  );
  const [expiryDays, setExpiryDays] = React.useState("90");
  const [error, setError] = React.useState<string | null>(null);
  const [issued, setIssued] = React.useState<CreateMcpTokenResponse | null>(null);
  const [copied, setCopied] = React.useState<"tok" | "cli" | "cfg" | null>(null);

  React.useEffect(() => {
    if (hasSession === false) {
      router.replace("/login");
    }
  }, [hasSession, router]);

  const authorizeMutation = useMutation({
    mutationFn: () => {
      const level =
        ACCESS_LEVELS.find((l) => l.id === accessLevel) ?? ACCESS_LEVELS[2];
      return createMcpToken({
        name: label.trim() || matchedPreset.name,
        scopes: level.scopes,
        expires_in_days: expiryDays ? Number(expiryDays) : 90,
      });
    },
    onSuccess: (res) => {
      setIssued(res);
      setError(null);
      void queryClient.invalidateQueries({ queryKey: ["mcp-tokens"] });
    },
    onError: (err: Error) => setError(err.message),
  });

  function selectAgent(preset: AgentPreset) {
    setSelectedAgentId(preset.id);
    setLabel(preset.name);
    setAccessLevel(preset.defaultAccess);
    setError(null);
  }

  async function copy(text: string, kind: "tok" | "cli" | "cfg") {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(kind);
      setTimeout(() => setCopied(null), 1800);
    } catch {
      // Clipboard API may be unavailable outside secure contexts.
    }
  }

  const activeAgent =
    AGENT_PRESETS.find((p) => p.id === selectedAgentId) ?? AGENT_PRESETS[0];
  const mcpUrl = `${API_BASE_URL}/mcp`;
  const cliCommand = issued
    ? `claude mcp add --transport http moduiq-crm ${mcpUrl} --header "Authorization: Bearer ${issued.token}"`
    : "";
  const clientConfig = issued
    ? JSON.stringify(
        {
          mcpServers: {
            "moduiq-crm": {
              type: "http",
              url: mcpUrl,
              headers: { Authorization: `Bearer ${issued.token}` },
            },
          },
        },
        null,
        2
      )
    : "";

  if (hasSession !== true || meLoading) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-background text-sm text-muted-foreground">
        <Loader2 className="mr-2 size-4 animate-spin" />
        Loading authorization portal…
      </div>
    );
  }

  const canAuthorize = Boolean(me?.permissions.includes("mcp:manage"));

  return (
    <div className="relative flex min-h-dvh flex-col items-center justify-center bg-background px-4 py-16 text-foreground">
      <div className="absolute top-4 right-4 left-4 flex items-center justify-between">
        <Link href="/settings/mcp" className="flex items-center gap-2">
          <BrandMark />
          <span className="text-sm font-semibold tracking-tight">ModuIQ</span>
          <Badge variant="outline" className="text-[10px] font-normal">
            MCP Portal
          </Badge>
        </Link>
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant="ghost"
            nativeButton={false}
            render={<Link href="/settings/mcp" />}
          >
            Back to MCP
          </Button>
          <ThemeToggle />
        </div>
      </div>

      <Card className="w-full max-w-xl border-border/80 shadow-sm">
        {!issued ? (
          <>
            <CardHeader className="space-y-4 text-center">
              <div className="mx-auto flex items-center justify-center gap-3">
                <div className="flex size-11 items-center justify-center rounded-xl border border-border bg-muted/40">
                  <BrandMark />
                </div>
                <ArrowLeftRight className="size-4 text-muted-foreground" />
                <span className="inline-flex size-11 items-center justify-center rounded-xl border border-primary/30 bg-primary/10">
                  <BrandLogo name={activeAgent.brand} className="size-8" />
                </span>
              </div>

              <div className="space-y-1">
                <CardTitle className="text-lg font-semibold tracking-tight">
                  Authorize {activeAgent.name}
                </CardTitle>
                <CardDescription className="text-xs">
                  Grant workspace access to{" "}
                  <strong className="font-medium text-foreground">
                    {me?.tenant.name ?? "your workspace"}
                  </strong>{" "}
                  as{" "}
                  <span className="font-mono text-[11px]">{me?.user.email}</span>
                </CardDescription>
              </div>
            </CardHeader>

            <CardContent className="space-y-5">
              <div className="space-y-2">
                <p className="text-[11px] font-medium text-muted-foreground">
                  1. Choose agent
                </p>
                <div className="grid grid-cols-2 gap-2">
                  {AGENT_PRESETS.map((preset) => {
                    const selected = preset.id === selectedAgentId;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => selectAgent(preset)}
                        className={cn(
                          "rounded-lg border p-3 text-left transition-colors",
                          selected
                            ? "border-primary bg-primary/5 ring-1 ring-primary/20"
                            : "border-border hover:bg-muted/40"
                        )}
                      >
                        <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
                          <BrandLogo name={preset.brand} />
                          {preset.name}
                        </div>
                        <div className="mt-0.5 text-[11px] leading-snug text-muted-foreground">
                          {preset.subtitle}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="space-y-1 sm:col-span-2">
                  <label
                    htmlFor="auth-label"
                    className="text-[11px] font-medium text-muted-foreground"
                  >
                    Connection name
                  </label>
                  <Input
                    id="auth-label"
                    value={label}
                    onChange={(e) => setLabel(e.target.value)}
                    className="h-8 text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <label
                    htmlFor="auth-exp"
                    className="text-[11px] font-medium text-muted-foreground"
                  >
                    Expiration
                  </label>
                  <select
                    id="auth-exp"
                    value={expiryDays}
                    onChange={(e) => setExpiryDays(e.target.value)}
                    className="flex h-8 w-full rounded-md border border-input bg-background px-2 text-xs outline-none"
                  >
                    <option value="7">7 days</option>
                    <option value="30">30 days</option>
                    <option value="90">90 days</option>
                    <option value="365">1 year</option>
                  </select>
                </div>
              </div>

              <div className="space-y-2">
                <p className="text-[11px] font-medium text-muted-foreground">
                  2. Workspace access level
                </p>
                <div className="space-y-2">
                  {ACCESS_LEVELS.map((lvl) => {
                    const selected = lvl.id === accessLevel;
                    return (
                      <button
                        key={lvl.id}
                        type="button"
                        onClick={() => setAccessLevel(lvl.id)}
                        className={cn(
                          "w-full rounded-lg border px-3.5 py-3 text-left transition-colors",
                          selected
                            ? "border-primary bg-primary/5 ring-1 ring-primary/20"
                            : "border-border hover:bg-muted/30"
                        )}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-medium text-foreground">
                            {lvl.title}
                          </span>
                          {lvl.badge && (
                            <Badge variant="secondary" className="h-4 px-1.5 text-[10px] font-normal">
                              {lvl.badge}
                            </Badge>
                          )}
                        </div>
                        <p className="mt-0.5 text-[11px] text-muted-foreground">
                          {lvl.desc}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex items-start gap-2 rounded-md border border-border bg-muted/30 px-3 py-2.5 text-[11px] text-muted-foreground">
                <Lock className="mt-0.5 size-3.5 shrink-0 text-emerald-600" />
                <span>
                  Permanent deletion, billing changes, and role changes are never granted. You can revoke access anytime.
                </span>
              </div>

              {!canAuthorize && (
                <div
                  role="alert"
                  className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
                >
                  Only workspace owners or admins can authorize external agents.
                </div>
              )}

              {error && (
                <div
                  role="alert"
                  className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
                >
                  {error}
                </div>
              )}
            </CardContent>

            <CardFooter className="flex items-center justify-between gap-2">
              <Button
                variant="outline"
                size="sm"
                nativeButton={false}
                render={<Link href="/settings/mcp" />}
              >
                <X className="size-3.5" />
                Cancel
              </Button>
              <Button
                size="sm"
                disabled={!canAuthorize || authorizeMutation.isPending}
                onClick={() => {
                  setError(null);
                  authorizeMutation.mutate();
                }}
              >
                {authorizeMutation.isPending ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <ShieldCheck className="size-3.5" />
                )}
                Authorize &amp; Connect
              </Button>
            </CardFooter>
          </>
        ) : (
          <>
            <CardHeader className="space-y-3 text-center">
              <div className="mx-auto flex size-12 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-600">
                <CheckCircle2 className="size-6" />
              </div>
              <div className="space-y-1">
                <CardTitle className="text-lg font-semibold">
                  {activeAgent.name} Authorized
                </CardTitle>
                <CardDescription className="text-xs">
                  Copy your one-time connection details below. This token will not be shown again.
                </CardDescription>
              </div>
            </CardHeader>

            <CardContent className="space-y-4">
              <div className="space-y-1.5">
                <p className="text-[11px] font-medium text-muted-foreground">
                  One-time access token
                </p>
                <div className="flex items-center gap-2">
                  <Input
                    value={issued.token}
                    readOnly
                    className="font-mono text-xs"
                  />
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => void copy(issued.token, "tok")}
                  >
                    {copied === "tok" ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
                    Copy
                  </Button>
                </div>
              </div>

              <div className="space-y-1.5">
                <p className="text-[11px] font-medium text-muted-foreground">
                  Claude Code command
                </p>
                <div className="relative rounded-md border border-border bg-muted/40 p-3 pr-20">
                  <pre className="overflow-x-auto font-mono text-[11px]">
                    {cliCommand}
                  </pre>
                  <Button
                    size="xs"
                    variant="outline"
                    className="absolute top-2 right-2"
                    onClick={() => void copy(cliCommand, "cli")}
                  >
                    {copied === "cli" ? <Check className="size-3" /> : <Copy className="size-3" />}
                    Copy
                  </Button>
                </div>
              </div>

              <div className="space-y-1.5">
                <p className="text-[11px] font-medium text-muted-foreground">
                  Antigravity / Cursor / Custom config
                </p>
                <div className="relative rounded-md border border-border bg-muted/40 p-3 pr-20">
                  <pre className="overflow-x-auto font-mono text-[11px]">
                    {clientConfig}
                  </pre>
                  <Button
                    size="xs"
                    variant="outline"
                    className="absolute top-2 right-2"
                    onClick={() => void copy(clientConfig, "cfg")}
                  >
                    {copied === "cfg" ? <Check className="size-3" /> : <Copy className="size-3" />}
                    Copy
                  </Button>
                </div>
              </div>
            </CardContent>

            <CardFooter className="flex items-center justify-between">
              <Button
                variant="outline"
                size="sm"
                nativeButton={false}
                render={<Link href="/settings/mcp/tokens" />}
              >
                View tokens
              </Button>
              <Button
                size="sm"
                nativeButton={false}
                render={<Link href="/settings/mcp" />}
              >
                Done
              </Button>
            </CardFooter>
          </>
        )}
      </Card>
    </div>
  );
}

export default function McpAuthorizePage() {
  return (
    <React.Suspense
      fallback={
        <div className="flex min-h-dvh items-center justify-center bg-background text-sm text-muted-foreground">
          <Loader2 className="mr-2 size-4 animate-spin" />
          Loading authorization portal…
        </div>
      }
    >
      <AuthorizePortalInner />
    </React.Suspense>
  );
}
