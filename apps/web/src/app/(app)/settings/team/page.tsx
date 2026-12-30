"use client";

import * as React from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Check,
  Copy,
  Loader2,
  MailPlus,
  Plus,
  Shield,
  Trash2,
  UserMinus,
  Users,
} from "lucide-react";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useMe } from "@/hooks/use-me";
import {
  createCustomRole,
  createInvitation,
  fetchTeam,
  revokeInvitation,
  revokeMember,
  setMemberRole,
} from "@/lib/api-client";

const PERMISSION_LABELS: Record<string, string> = {
  "tenant:read": "View workspace",
  "tenant:update": "Edit workspace settings",
  "members:read": "View team members",
  "members:invite": "Invite teammates",
  "members:manage": "Manage member access",
  "roles:manage": "Manage roles",
  "modules:manage": "Manage marketplace & screens",
  "audit:read": "View activity log",
  "leads:read": "View records",
  "leads:write": "Create & edit records",
  "leads:delete": "Archive records",
  "leads:restore": "Restore archived records",
  "tasks:read": "View tasks",
  "tasks:write": "Create & edit tasks",
  "tasks:delete": "Archive tasks",
  "tasks:restore": "Restore archived tasks",
  "mcp:connect": "Connect external agents",
  "mcp:manage": "Manage access tokens",
  "connectors:manage": "Manage connected apps",
  "storage:manage": "Manage file storage",
};

function labelForPermission(code: string): string {
  return PERMISSION_LABELS[code] ?? code.replace(":", " · ");
}

export default function TeamPage() {
  const queryClient = useQueryClient();
  const { data: me } = useMe();

  const [inviteEmail, setInviteEmail] = React.useState("");
  const [inviteRoleId, setInviteRoleId] = React.useState("");
  const [showRoleForm, setShowRoleForm] = React.useState(false);
  const [newRoleName, setNewRoleName] = React.useState("");
  const [autoCreateScreen, setAutoCreateScreen] = React.useState(true);
  const [createdScreenLink, setCreatedScreenLink] = React.useState<{
    slug: string;
    title: string;
  } | null>(null);
  const [newRolePerms, setNewRolePerms] = React.useState<string[]>([
    "tenant:read",
    "members:read",
    "leads:read",
    "leads:write",
    "tasks:read",
    "tasks:write",
  ]);
  const [devInviteToken, setDevInviteToken] = React.useState<string | null>(null);
  const [copied, setCopied] = React.useState(false);
  const [notice, setNotice] = React.useState<{
    tone: "error" | "ok";
    text: string;
  } | null>(null);

  const canInvite = Boolean(me?.permissions.includes("members:invite"));
  const canManage = Boolean(me?.permissions.includes("members:manage"));
  const canManageRoles = Boolean(me?.permissions.includes("roles:manage"));

  const teamQuery = useQuery({
    queryKey: ["team"],
    queryFn: fetchTeam,
  });

  const defaultRoleId = React.useMemo(() => {
    const roles = teamQuery.data?.roles ?? [];
    return (
      roles.find((r) => r.name === "member")?.id ??
      roles.find((r) => r.name !== "owner")?.id ??
      ""
    );
  }, [teamQuery.data?.roles]);

  const effectiveRoleId = inviteRoleId || defaultRoleId;

  const inviteMutation = useMutation({
    mutationFn: createInvitation,
    onSuccess: (res) => {
      setInviteEmail("");
      setDevInviteToken(res.dev_invite_token ?? null);
      setNotice({
        tone: "ok",
        text: "Invitation created and seat reserved.",
      });
      void queryClient.invalidateQueries({ queryKey: ["team"] });
    },
    onError: (err: Error) => {
      setNotice({ tone: "error", text: err.message });
    },
  });

  const revokeInviteMutation = useMutation({
    mutationFn: revokeInvitation,
    onSuccess: () => {
      setNotice({ tone: "ok", text: "Invitation revoked." });
      void queryClient.invalidateQueries({ queryKey: ["team"] });
    },
    onError: (err: Error) => {
      setNotice({ tone: "error", text: err.message });
    },
  });

  const roleMutation = useMutation({
    mutationFn: ({ userId, roleId }: { userId: string; roleId: string }) =>
      setMemberRole(userId, roleId),
    onSuccess: () => {
      setNotice({ tone: "ok", text: "Member role updated." });
      void queryClient.invalidateQueries({ queryKey: ["team"] });
    },
    onError: (err: Error) => {
      setNotice({ tone: "error", text: err.message });
    },
  });

  const revokeMemberMutation = useMutation({
    mutationFn: revokeMember,
    onSuccess: () => {
      setNotice({ tone: "ok", text: "Member access revoked." });
      void queryClient.invalidateQueries({ queryKey: ["team"] });
    },
    onError: (err: Error) => {
      setNotice({ tone: "error", text: err.message });
    },
  });

  const createRoleMutation = useMutation({
    mutationFn: createCustomRole,
    onSuccess: (created) => {
      setNewRoleName("");
      setShowRoleForm(false);
      setInviteRoleId(created.id);
      if (created.created_screen_slug && created.created_screen_title) {
        setCreatedScreenLink({
          slug: created.created_screen_slug,
          title: created.created_screen_title,
        });
        setNotice({
          tone: "ok",
          text: `Role "${created.name}" and screen "${created.created_screen_title}" created.`,
        });
      } else {
        setCreatedScreenLink(null);
        setNotice({
          tone: "ok",
          text: `Role "${created.name}" created. You can now assign it when inviting teammates.`,
        });
      }
      void queryClient.invalidateQueries({ queryKey: ["team"] });
      void queryClient.invalidateQueries({ queryKey: ["active-manifests"] });
    },
    onError: (err: Error) => {
      setCreatedScreenLink(null);
      setNotice({ tone: "error", text: err.message });
    },
  });

  function toggleNewRolePerm(code: string) {
    setNewRolePerms((prev) =>
      prev.includes(code) ? prev.filter((c) => c !== code) : [...prev, code]
    );
  }

  async function copyToken() {
    if (!devInviteToken) return;
    try {
      await navigator.clipboard.writeText(devInviteToken);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard failures.
    }
  }

  const team = teamQuery.data;
  const seatPct = team
    ? Math.min(100, Math.round((team.seats_used / Math.max(1, team.seat_limit)) * 100))
    : 0;

  return (
    <div className="space-y-5">
      <section className="rounded-xl border border-border bg-card">
        <div className="flex flex-col justify-between gap-4 p-5 sm:flex-row sm:items-center">
          <div className="space-y-1">
            <h2 className="text-xl font-semibold tracking-tight">Team &amp; Roles</h2>
            <p className="text-xs text-muted-foreground">
              Manage workspace members, RBAC role assignments, and pending email
              invitations within your subscription seat limit.
            </p>
          </div>

          {team && (
            <div className="min-w-52 space-y-1.5 rounded-lg border border-border bg-background/60 px-3.5 py-2.5">
              <div className="flex items-center justify-between text-xs">
                <span className="flex items-center gap-1.5 text-muted-foreground">
                  <Users className="size-3.5" />
                  Seats used
                </span>
                <span className="font-mono font-medium tabular-nums text-foreground">
                  {team.seats_used} / {team.seat_limit}
                </span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                <div
                  className="h-full rounded-full bg-primary transition-all"
                  style={{ width: `${seatPct}%` }}
                />
              </div>
            </div>
          )}
        </div>
      </section>

      {notice && (
        <div
          role={notice.tone === "error" ? "alert" : "status"}
          className={
            notice.tone === "error"
              ? "rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
              : "flex flex-wrap items-center justify-between gap-2 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300"
          }
        >
          <span>{notice.text}</span>
          {notice.tone === "ok" && createdScreenLink && (
            <Link
              href={`/modules/${createdScreenLink.slug}`}
              className="font-medium underline underline-offset-4 hover:opacity-80"
            >
              Open {createdScreenLink.title}
            </Link>
          )}
        </div>
      )}

      {/* Invite form */}
      {canInvite && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-sm font-medium">
              <MailPlus className="size-4 text-muted-foreground" />
              Invite team member
            </CardTitle>
            <CardDescription className="text-xs">
              Invite teammates within your workspace seat limit.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                setNotice(null);
                if (!effectiveRoleId) return;
                inviteMutation.mutate({
                  email: inviteEmail.trim(),
                  role_id: effectiveRoleId,
                });
              }}
              className="flex flex-col gap-3 sm:flex-row sm:items-end"
            >
              <div className="flex-1 space-y-1">
                <Label htmlFor="invite-email" className="text-xs">
                  Work email
                </Label>
                <Input
                  id="invite-email"
                  type="email"
                  placeholder="teammate@company.ae"
                  value={inviteEmail}
                  onChange={(e) => setInviteEmail(e.target.value)}
                  required
                />
              </div>
              <div className="w-full space-y-1 sm:w-44">
                <Label htmlFor="invite-role" className="text-xs">
                  Role
                </Label>
                <Select
                  value={effectiveRoleId}
                  onValueChange={(v) => {
                    if (v) setInviteRoleId(v);
                  }}
                >
                  <SelectTrigger id="invite-role" className="h-9 w-full text-xs capitalize">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {(team?.roles ?? [])
                      .filter((r) => me?.role.name === "owner" || r.name !== "owner")
                      .map((role) => (
                        <SelectItem key={role.id} value={role.id} className="capitalize">
                          {role.name}
                        </SelectItem>
                      ))}
                  </SelectContent>
                </Select>
              </div>
              <Button
                type="submit"
                disabled={
                  inviteMutation.isPending ||
                  !effectiveRoleId ||
                  (team ? team.seats_used >= team.seat_limit : false)
                }
              >
                {inviteMutation.isPending && (
                  <Loader2 className="size-3.5 animate-spin" />
                )}
                Send invite
              </Button>
            </form>

            {devInviteToken && (
              <div className="space-y-1.5 rounded-md border border-border bg-muted/40 p-3">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-medium text-foreground">
                    Dev invite token (use at /invite/accept)
                  </span>
                  <Badge variant="secondary" className="h-4 px-1.5 text-[10px] font-normal">
                    dev only
                  </Badge>
                </div>
                <div className="flex items-center gap-1.5">
                  <code className="flex-1 truncate rounded border border-border bg-background px-2 py-1 font-mono text-[11px]">
                    {devInviteToken}
                  </code>
                  <Button
                    type="button"
                    variant="outline"
                    size="icon-sm"
                    onClick={copyToken}
                    aria-label="Copy invite token"
                  >
                    {copied ? (
                      <Check className="size-3.5 text-emerald-500" />
                    ) : (
                      <Copy className="size-3.5" />
                    )}
                  </Button>
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {teamQuery.isLoading ? (
        <div className="flex items-center justify-center rounded-lg border border-border py-12 text-sm text-muted-foreground">
          <Loader2 className="mr-2 size-4 animate-spin" />
          Loading team…
        </div>
      ) : teamQuery.isError ? (
        <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-4 text-xs text-destructive">
          Failed to load team: {teamQuery.error.message}
        </div>
      ) : (
        <div className="space-y-5">
          {/* Active members */}
          <section className="space-y-2">
            <h3 className="text-xs font-semibold text-foreground">
              Members ({team?.members.length ?? 0})
            </h3>
            <div className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
              {team?.members.map((member) => {
                const isSelf = member.user_id === me?.user.id;
                const currentRoleId =
                  team.roles.find((r) => r.name === member.role_name)?.id ?? "";
                return (
                  <div
                    key={member.user_id}
                    className="flex flex-col justify-between gap-3 px-4 py-3 sm:flex-row sm:items-center"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-xs font-medium text-foreground">
                        {member.full_name}
                        {isSelf && (
                          <span className="ml-1.5 text-[10px] text-muted-foreground">
                            (you)
                          </span>
                        )}
                      </p>
                      <p className="truncate text-[11px] text-muted-foreground">
                        {member.email}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      {canManage && !isSelf && member.status === "active" ? (
                        <Select
                          value={currentRoleId}
                          onValueChange={(v) => {
                            if (v) {
                              roleMutation.mutate({
                                userId: member.user_id,
                                roleId: v,
                              });
                            }
                          }}
                        >
                          <SelectTrigger
                            aria-label={`Change role for ${member.full_name}`}
                            className="h-7 w-28 text-xs capitalize"
                          >
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {team.roles
                              .filter(
                                (r) =>
                                  me?.role.name === "owner" || r.name !== "owner"
                              )
                              .map((r) => (
                                <SelectItem key={r.id} value={r.id} className="capitalize">
                                  {r.name}
                                </SelectItem>
                              ))}
                          </SelectContent>
                        </Select>
                      ) : (
                        <Badge
                          variant="outline"
                          className="text-[10px] font-normal capitalize"
                        >
                          {member.role_name}
                        </Badge>
                      )}
                      {member.status !== "active" && (
                        <Badge
                          variant="secondary"
                          className="text-[10px] font-normal capitalize"
                        >
                          {member.status}
                        </Badge>
                      )}
                      {canManage && !isSelf && member.status === "active" && (
                        <Button
                          variant="ghost"
                          size="icon-xs"
                          onClick={() =>
                            revokeMemberMutation.mutate(member.user_id)
                          }
                          aria-label={`Revoke ${member.full_name}`}
                          className="text-muted-foreground hover:text-destructive"
                        >
                          <UserMinus className="size-3.5" />
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Pending invitations */}
          <section className="space-y-2">
            <h3 className="text-xs font-semibold text-foreground">
              Pending invitations ({team?.invitations.length ?? 0})
            </h3>
            {(team?.invitations.length ?? 0) === 0 ? (
              <p className="rounded-lg border border-dashed border-border px-4 py-6 text-center text-xs text-muted-foreground">
                No pending invitations.
              </p>
            ) : (
              <div className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
                {team?.invitations.map((inv) => (
                  <div
                    key={inv.id}
                    className="flex items-center justify-between gap-3 px-4 py-3"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-xs font-medium text-foreground">
                        {inv.email}
                      </p>
                      <p className="font-mono text-[10px] text-muted-foreground">
                        Expires {new Date(inv.expires_at).toLocaleDateString()}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge
                        variant="secondary"
                        className="text-[10px] font-normal capitalize"
                      >
                        {inv.role_name}
                      </Badge>
                      {canInvite && (
                        <Button
                          variant="ghost"
                          size="icon-xs"
                          onClick={() => revokeInviteMutation.mutate(inv.id)}
                          aria-label={`Revoke invite for ${inv.email}`}
                          className="text-muted-foreground hover:text-destructive"
                        >
                          <Trash2 className="size-3.5" />
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Roles & custom roles */}
          <section className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Shield className="size-3.5 text-muted-foreground" />
                <h3 className="text-xs font-semibold text-foreground">
                  Roles ({team?.roles.length ?? 0})
                </h3>
              </div>
              {canManageRoles && (
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  onClick={() => setShowRoleForm((v) => !v)}
                >
                  <Plus className="size-3" />
                  {showRoleForm ? "Cancel" : "New role"}
                </Button>
              )}
            </div>

            {showRoleForm && canManageRoles && (
              <Card>
                <CardHeader className="pb-3">
                  <CardTitle className="text-sm font-medium">
                    Create custom role
                  </CardTitle>
                  <CardDescription className="text-xs">
                    Choose a role name and the access level it should include.
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      setNotice(null);
                      if (!newRoleName.trim()) return;
                      createRoleMutation.mutate({
                        name: newRoleName.trim(),
                        permission_codes: newRolePerms,
                        auto_create_screen: autoCreateScreen,
                      });
                    }}
                    className="space-y-4"
                  >
                    <div className="max-w-sm space-y-1.5">
                      <Label htmlFor="custom-role-name" className="text-xs">
                        Role name
                      </Label>
                      <Input
                        id="custom-role-name"
                        placeholder="e.g., Coordinator, Account Manager"
                        value={newRoleName}
                        onChange={(e) => setNewRoleName(e.target.value)}
                        minLength={2}
                        maxLength={48}
                        required
                      />
                    </div>

                    <div className="space-y-2">
                      <Label className="text-xs">Access included</Label>
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                        {(team?.assignable_permissions ?? [])
                          .filter((code) => me?.permissions.includes(code))
                          .map((code) => {
                            const checked = newRolePerms.includes(code);
                            return (
                              <button
                                key={code}
                                type="button"
                                onClick={() => toggleNewRolePerm(code)}
                                className={`flex items-center gap-2 rounded-md border px-2.5 py-2 text-left text-xs transition-colors ${
                                  checked
                                    ? "border-foreground/50 bg-muted/60 font-medium text-foreground"
                                    : "border-border/80 bg-transparent text-muted-foreground hover:border-foreground/25 hover:text-foreground"
                                }`}
                              >
                                <span
                                  className={`flex size-3.5 shrink-0 items-center justify-center rounded border ${
                                    checked
                                      ? "border-foreground bg-foreground text-background"
                                      : "border-border"
                                  }`}
                                >
                                  {checked && (
                                    <Check className="size-2.5 stroke-[2.5]" />
                                  )}
                                </span>
                                <span className="truncate">
                                  {labelForPermission(code)}
                                </span>
                              </button>
                            );
                          })}
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => setAutoCreateScreen((v) => !v)}
                      className={`flex w-full items-start gap-2.5 rounded-lg border px-3 py-2.5 text-left text-xs transition-colors ${
                        autoCreateScreen
                          ? "border-foreground/50 bg-muted/50 text-foreground"
                          : "border-border/80 bg-transparent text-muted-foreground hover:border-foreground/25"
                      }`}
                    >
                      <span
                        className={`mt-0.5 flex size-3.5 shrink-0 items-center justify-center rounded border ${
                          autoCreateScreen
                            ? "border-foreground bg-foreground text-background"
                            : "border-border"
                        }`}
                      >
                        {autoCreateScreen && (
                          <Check className="size-2.5 stroke-[2.5]" />
                        )}
                      </span>
                      <div className="space-y-0.5">
                        <p className="font-medium text-foreground">
                          Create a dedicated workspace screen for this role
                        </p>
                        <p className="text-[11px] text-muted-foreground">
                          Provisions a private queue, status board, and fields
                          tailored to the role name inside your sidebar.
                        </p>
                      </div>
                    </button>

                    <div className="flex items-center justify-end gap-2">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => setShowRoleForm(false)}
                      >
                        Cancel
                      </Button>
                      <Button
                        type="submit"
                        size="sm"
                        disabled={
                          createRoleMutation.isPending ||
                          newRoleName.trim().length < 2
                        }
                      >
                        {createRoleMutation.isPending && (
                          <Loader2 className="size-3.5 animate-spin" />
                        )}
                        Create role
                      </Button>
                    </div>
                  </form>
                </CardContent>
              </Card>
            )}

            <div className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
              {team?.roles.map((role) => (
                <div
                  key={role.id}
                  className="flex flex-col justify-between gap-2 px-4 py-3 sm:flex-row sm:items-center"
                >
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-medium capitalize text-foreground">
                      {role.name}
                    </span>
                    <Badge
                      variant="outline"
                      className="h-4 px-1.5 text-[10px] font-normal"
                    >
                      {role.is_system_role ? "System" : "Custom"}
                    </Badge>
                  </div>
                  <p className="text-[11px] text-muted-foreground tabular-nums">
                    {role.name === "owner"
                      ? "Full workspace access"
                      : `${role.permission_codes.length} permissions`}
                  </p>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
