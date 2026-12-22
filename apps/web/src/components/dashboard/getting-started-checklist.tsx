"use client";

import * as React from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Check, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  fetchTeam,
  getUserView,
  listConnectors,
  listMcpTokens,
  putUserView,
  type MeResponse,
} from "@/lib/api-client";
import type { SectorManifest } from "@/lib/sector-blueprints";
import { cn } from "@/lib/utils";

interface GettingStartedChecklistProps {
  me: MeResponse | undefined;
  manifest: SectorManifest;
  leadsCount: number;
  tasksCount: number;
}

const ROLE_LABELS: Record<string, string> = {
  owner: "Founder / Owner",
  sales: "Sales Lead",
  operations: "Operations",
  admin: "Admin",
};

export function GettingStartedChecklist({
  me,
  manifest,
  leadsCount,
  tasksCount,
}: GettingStartedChecklistProps) {
  const queryClient = useQueryClient();

  const canReadTeam = Boolean(me?.permissions.includes("members:read"));
  const canManageConnectors = Boolean(
    me?.permissions.includes("connectors:manage")
  );
  const canConnectMcp = Boolean(me?.permissions.includes("mcp:connect"));

  const profileQuery = useQuery({
    queryKey: ["user-view", "onboarding_profile"],
    queryFn: () => getUserView("onboarding_profile"),
  });

  const teamQuery = useQuery({
    queryKey: ["team"],
    queryFn: fetchTeam,
    enabled: canReadTeam,
  });

  const connectorsQuery = useQuery({
    queryKey: ["connectors"],
    queryFn: listConnectors,
    enabled: canManageConnectors,
  });

  const tokensQuery = useQuery({
    queryKey: ["mcp-tokens"],
    queryFn: listMcpTokens,
    enabled: canConnectMcp,
  });

  const dismissMutation = useMutation({
    mutationFn: () => {
      const current = profileQuery.data?.layout_json ?? {};
      return putUserView("onboarding_profile", {
        ...current,
        checklist_dismissed: true,
      });
    },
    onMutate: async () => {
      await queryClient.cancelQueries({
        queryKey: ["user-view", "onboarding_profile"],
      });
      const prev = queryClient.getQueryData(["user-view", "onboarding_profile"]);
      const current = profileQuery.data?.layout_json ?? {};
      queryClient.setQueryData(["user-view", "onboarding_profile"], {
        view_key: "onboarding_profile",
        layout_json: { ...current, checklist_dismissed: true },
        updated_at: new Date().toISOString(),
      });
      return { prev };
    },
    onError: (_err, _vars, ctx) => {
      if (ctx?.prev) {
        queryClient.setQueryData(
          ["user-view", "onboarding_profile"],
          ctx.prev
        );
      }
    },
  });

  if (profileQuery.isLoading) return null;

  const layout = profileQuery.data?.layout_json ?? {};
  if (layout.checklist_dismissed === true) return null;

  const teamCount =
    (teamQuery.data?.members?.length ?? 0) +
    (teamQuery.data?.invitations?.length ?? 0);
  const connectedCount =
    (connectorsQuery.data?.length ?? 0) +
    (tokensQuery.data?.filter((t) => !t.revoked_at).length ?? 0);

  const items = [
    {
      id: "first_record",
      title: `Add your first ${manifest.record_label_singular.toLowerCase()}`,
      href: "/leads",
      done: leadsCount > 0,
      cta: "Open pipeline",
    },
    {
      id: "first_task",
      title: "Create a follow-up task",
      href: "/tasks",
      done: tasksCount > 0,
      cta: "Open tasks",
    },
    {
      id: "invite_team",
      title: "Invite a teammate",
      href: "/settings/team",
      done: teamCount > 1,
      cta: "Invite",
    },
    {
      id: "connect_app",
      title: "Connect an app or agent",
      href: "/settings/mcp",
      done: connectedCount > 0,
      cta: "Connect",
    },
  ];

  const completed = items.filter((item) => item.done).length;
  const pct = Math.round((completed / items.length) * 100);

  const roleText =
    typeof layout.role === "string" ? ROLE_LABELS[layout.role] ?? layout.role : null;
  const teamSizeText =
    typeof layout.team_size === "string" ? `${layout.team_size} people` : null;
  const dataSourceText =
    layout.data_source === "spreadsheet"
      ? "Preparing spreadsheet import"
      : layout.data_source === "crm"
      ? "Migrating from another CRM"
      : null;

  const metaParts = [roleText, teamSizeText, dataSourceText].filter(
    Boolean
  ) as string[];

  return (
    <section
      aria-label="Getting started"
      className="rounded-xl border border-border bg-card"
    >
      <div className="flex flex-wrap items-start justify-between gap-3 px-5 pt-4 pb-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <h3 className="text-sm font-medium text-foreground">
              Getting started
            </h3>
            <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
              {completed} of {items.length} done
            </span>
          </div>
          {metaParts.length > 0 && (
            <p className="text-[11px] text-muted-foreground">
              {metaParts.join(" · ")}
            </p>
          )}
        </div>

        <Button
          type="button"
          variant="ghost"
          size="xs"
          onClick={() => dismissMutation.mutate()}
          disabled={dismissMutation.isPending}
          className="text-muted-foreground hover:text-foreground"
        >
          Dismiss
          <X className="size-3" />
        </Button>
      </div>

      {/* Thin monochrome progress bar */}
      <div className="px-5 pb-3">
        <div className="h-1 w-full overflow-hidden rounded-full bg-muted">
          <div
            className="h-full rounded-full bg-foreground transition-[width] duration-300"
            style={{ width: `${pct}%` }}
          />
        </div>
      </div>

      <div className="grid grid-cols-1 divide-y divide-border/60 border-t border-border/60 sm:grid-cols-2 sm:divide-y-0 lg:grid-cols-4">
        {items.map((item, idx) => (
          <Link
            key={item.id}
            href={item.href}
            className={cn(
              "group flex items-center justify-between gap-2 px-5 py-3 text-xs transition-colors hover:bg-muted/40",
              idx > 0 && "lg:border-l lg:border-border/60",
              idx % 2 === 1 && "sm:border-l sm:border-border/60"
            )}
          >
            <div className="flex min-w-0 items-center gap-2.5">
              <span
                className={cn(
                  "flex size-4 shrink-0 items-center justify-center rounded-full border transition-colors",
                  item.done
                    ? "border-foreground bg-foreground text-background"
                    : "border-border group-hover:border-foreground/50"
                )}
              >
                {item.done && <Check className="size-2.5 stroke-[2.5]" />}
              </span>
              <span
                className={cn(
                  "truncate",
                  item.done
                    ? "text-muted-foreground line-through"
                    : "text-foreground"
                )}
              >
                {item.title}
              </span>
            </div>
            {!item.done && (
              <ArrowRight className="size-3 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-foreground" />
            )}
          </Link>
        ))}
      </div>
    </section>
  );
}
