"use client";

import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Check,
  Copy,
  KeyRound,
  Loader2,
  Plus,
  ShieldAlert,
  Trash2,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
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
import {
  createMcpToken,
  listMcpTokens,
  revokeMcpToken,
  type McpTokenDto,
} from "@/lib/api-client";
import { cn } from "@/lib/utils";

type AccessLevelId = "read" | "write" | "full";

const ACCESS_LEVELS: {
  id: AccessLevelId;
  label: string;
  desc: string;
  scopes: string[];
}[] = [
  {
    id: "read",
    label: "Read only",
    desc: "View records, tasks, and custom screens.",
    scopes: ["leads:read", "tasks:read", "modules:read", "marketplace:read"],
  },
  {
    id: "write",
    label: "Read & write",
    desc: "View and create records and tasks.",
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
    label: "Full workspace",
    desc: "Create records, tasks, and add new custom screens.",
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

function summarizeAccess(scopes: string[]): string {
  if (scopes.includes("modules:write")) return "Full workspace";
  if (scopes.includes("leads:write") || scopes.includes("tasks:write")) {
    return "Read & write";
  }
  return "Read only";
}

function formatRelative(iso: string | null): string {
  if (!iso) return "Never";
  const diffMs = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return "Just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return new Date(iso).toLocaleDateString();
}

export default function McpTokensPage() {
  const queryClient = useQueryClient();
  const [createOpen, setCreateOpen] = React.useState(false);
  const [name, setName] = React.useState("");
  const [expiryDays, setExpiryDays] = React.useState("90");
  const [accessLevel, setAccessLevel] = React.useState<AccessLevelId>("full");
  const [generatedToken, setGeneratedToken] = React.useState<string | null>(null);
  const [copied, setCopied] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [revokeTarget, setRevokeTarget] = React.useState<McpTokenDto | null>(null);

  const tokensQuery = useQuery({
    queryKey: ["mcp-tokens"],
    queryFn: listMcpTokens,
  });

  const createMutation = useMutation({
    mutationFn: () => {
      const level =
        ACCESS_LEVELS.find((l) => l.id === accessLevel) ?? ACCESS_LEVELS[0];
      return createMcpToken({
        name: name.trim(),
        scopes: level.scopes,
        expires_in_days: Number(expiryDays) || 90,
      });
    },
    onSuccess: (res) => {
      setGeneratedToken(res.token);
      setError(null);
      void queryClient.invalidateQueries({ queryKey: ["mcp-tokens"] });
    },
    onError: (err: Error) => setError(err.message),
  });

  const revokeMutation = useMutation({
    mutationFn: (id: string) => revokeMcpToken(id),
    onSuccess: () => {
      setRevokeTarget(null);
      void queryClient.invalidateQueries({ queryKey: ["mcp-tokens"] });
    },
  });

  function closeCreateModal() {
    setCreateOpen(false);
    setName("");
    setExpiryDays("90");
    setAccessLevel("full");
    setGeneratedToken(null);
    setCopied(false);
    setError(null);
  }

  async function copyToken() {
    if (!generatedToken) return;
    try {
      await navigator.clipboard.writeText(generatedToken);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard may be unavailable outside secure contexts.
    }
  }

  const tokens = tokensQuery.data ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <KeyRound className="size-5 text-primary" />
            <h2 className="text-xl font-semibold tracking-tight">
              Access Tokens
            </h2>
          </div>
          <p className="text-xs text-muted-foreground">
            Manage workspace access keys for connected agents.
          </p>
        </div>

        <Button size="sm" onClick={() => setCreateOpen(true)}>
          <Plus className="size-3.5" />
          New token
        </Button>
      </div>

      {/* Notion / Linear clean table layout */}
      <div className="overflow-hidden rounded-lg border border-border bg-card">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead className="border-b border-border bg-muted/40 text-[11px] text-muted-foreground">
              <tr>
                <th className="px-4 py-2.5 font-medium">Name</th>
                <th className="px-4 py-2.5 font-medium">Key</th>
                <th className="px-4 py-2.5 font-medium">Access</th>
                <th className="px-4 py-2.5 font-medium">Status</th>
                <th className="px-4 py-2.5 font-medium">Last used</th>
                <th className="px-4 py-2.5 text-right font-medium">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/70">
              {tokensQuery.isLoading ? (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-muted-foreground">
                    <Loader2 className="mr-2 inline size-3.5 animate-spin" />
                    Loading tokens…
                  </td>
                </tr>
              ) : tokens.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-12 text-center">
                    <p className="text-sm font-medium text-foreground">
                      No tokens yet
                    </p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      Create a token to connect Claude, Antigravity, or another cloud agent.
                    </p>
                    <Button
                      size="sm"
                      variant="outline"
                      className="mt-3"
                      onClick={() => setCreateOpen(true)}
                    >
                      <Plus className="size-3.5" />
                      New token
                    </Button>
                  </td>
                </tr>
              ) : (
                tokens.map((tok) => (
                  <tr key={tok.id} className="hover:bg-muted/20">
                    <td className="px-4 py-3 font-medium text-foreground">
                      {tok.name}
                    </td>
                    <td className="px-4 py-3 font-mono text-[11px] text-muted-foreground">
                      {tok.token_prefix}••••
                    </td>
                    <td className="px-4 py-3">
                      <Badge variant="secondary" className="rounded-md text-[11px] font-normal">
                        {summarizeAccess(tok.scopes)}
                      </Badge>
                    </td>
                    <td className="px-4 py-3">
                      {tok.revoked_at ? (
                        <span className="inline-flex items-center rounded-md border border-border bg-muted/30 px-2 py-0.5 text-[11px] font-normal text-muted-foreground">
                          Revoked
                        </span>
                      ) : (
                        <span className="inline-flex items-center rounded-md border border-border bg-muted/40 px-2 py-0.5 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                          Active
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-[11px] text-muted-foreground">
                      {formatRelative(tok.last_used_at)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      {!tok.revoked_at && (
                        <Button
                          size="xs"
                          variant="ghost"
                          className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                          onClick={() => setRevokeTarget(tok)}
                        >
                          <Trash2 className="size-3" />
                          Revoke
                        </Button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Create Token Modal (Notion / Linear pattern) */}
      <Dialog
        open={createOpen}
        onOpenChange={(open) => {
          if (!open) closeCreateModal();
        }}
      >
        <DialogContent className="sm:max-w-md">
          {!generatedToken ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                setError(null);
                createMutation.mutate();
              }}
              className="space-y-4"
            >
              <DialogHeader>
                <DialogTitle>Create access token</DialogTitle>
                <DialogDescription className="text-xs">
                  Choose a workspace access level for your connected agent.
                </DialogDescription>
              </DialogHeader>

              <div className="space-y-3">
                <div className="space-y-1">
                  <Label htmlFor="tok-name" className="text-xs">
                    Name
                  </Label>
                  <Input
                    id="tok-name"
                    placeholder="Claude Desktop"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    required
                  />
                </div>

                <div className="space-y-1.5">
                  <Label className="text-xs">Workspace access</Label>
                  <div className="space-y-2">
                    {ACCESS_LEVELS.map((lvl) => {
                      const active = lvl.id === accessLevel;
                      return (
                        <button
                          key={lvl.id}
                          type="button"
                          onClick={() => setAccessLevel(lvl.id)}
                          className={cn(
                            "w-full rounded-lg border px-3 py-2.5 text-left transition-colors",
                            active
                              ? "border-primary bg-primary/5 ring-1 ring-primary/20"
                              : "border-border hover:bg-muted/40"
                          )}
                        >
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-medium text-foreground">
                              {lvl.label}
                            </span>
                            {lvl.id === "full" && (
                              <Badge variant="secondary" className="h-4 px-1.5 text-[10px] font-normal">
                                Adds screens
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

                <div className="space-y-1">
                  <Label htmlFor="tok-exp" className="text-xs">
                    Expiration
                  </Label>
                  <Select
                    value={expiryDays}
                    onValueChange={(v) => {
                      if (v) setExpiryDays(v);
                    }}
                  >
                    <SelectTrigger id="tok-exp" className="h-8 w-full text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="7">7 days</SelectItem>
                      <SelectItem value="30">30 days</SelectItem>
                      <SelectItem value="90">90 days</SelectItem>
                      <SelectItem value="365">1 year</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                {error && (
                  <div
                    role="alert"
                    className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
                  >
                    {error}
                  </div>
                )}
              </div>

              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={closeCreateModal}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  size="sm"
                  disabled={!name.trim() || createMutation.isPending}
                >
                  {createMutation.isPending && (
                    <Loader2 className="size-3.5 animate-spin" />
                  )}
                  Generate token
                </Button>
              </DialogFooter>
            </form>
          ) : (
            <div className="space-y-4">
              <DialogHeader>
                <DialogTitle>Token created</DialogTitle>
                <DialogDescription className="text-xs">
                  Save this key now. For your security, it will not be shown again.
                </DialogDescription>
              </DialogHeader>

              <div className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
                <ShieldAlert className="mr-1.5 inline size-3.5" />
                Copy and store this token somewhere safe before closing.
              </div>

              <div className="flex items-center gap-2">
                <Input
                  value={generatedToken}
                  readOnly
                  className="font-mono text-xs"
                />
                <Button size="sm" onClick={() => void copyToken()}>
                  {copied ? (
                    <Check className="size-3.5" />
                  ) : (
                    <Copy className="size-3.5" />
                  )}
                  {copied ? "Copied" : "Copy"}
                </Button>
              </div>

              <DialogFooter>
                <Button size="sm" onClick={closeCreateModal}>
                  Done
                </Button>
              </DialogFooter>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Guarded Revoke Confirmation Modal */}
      <Dialog
        open={Boolean(revokeTarget)}
        onOpenChange={(open) => {
          if (!open) setRevokeTarget(null);
        }}
      >
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Revoke “{revokeTarget?.name}”?</DialogTitle>
            <DialogDescription className="text-xs">
              Any agent using this token will lose access immediately. This cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setRevokeTarget(null)}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              size="sm"
              disabled={revokeMutation.isPending}
              onClick={() => revokeTarget && revokeMutation.mutate(revokeTarget.id)}
            >
              {revokeMutation.isPending && (
                <Loader2 className="size-3.5 animate-spin" />
              )}
              Revoke token
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
