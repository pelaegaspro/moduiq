"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { BrandMark } from "@/components/brand-mark";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { fetchActiveManifests, type MeResponse } from "@/lib/api-client";
import { resolveModuleIcon } from "@/lib/dynamic-manifest";
import { filterNavForMe, NAV_ITEMS, type NavItem } from "@/lib/navigation";
import { resolveSectorManifest } from "@/lib/sector-blueprints";
import { cn } from "@/lib/utils";

interface SidebarProps {
  collapsed: boolean;
  onToggleCollapse: () => void;
  apiStatus: "ok" | "degraded" | "offline" | "loading";
  me: MeResponse | undefined;
  onNavigate?: () => void;
}

export function Sidebar({
  collapsed,
  onToggleCollapse,
  apiStatus,
  me,
  onNavigate,
}: SidebarProps) {
  const pathname = usePathname();
  const manifest = resolveSectorManifest(me);
  const visibleItems = filterNavForMe(NAV_ITEMS, me).map((item) => {
    if (item.href === "/leads") return { ...item, title: manifest.record_label_plural };
    if (item.href === "/tasks") return { ...item, title: manifest.tasks_label };
    return item;
  });
  const workspaceItems = visibleItems.filter((i) => i.section === "workspace");
  const settingsItems = visibleItems.filter((i) => i.section === "settings");

  const activeManifestsQuery = useQuery({
    queryKey: ["active-manifests"],
    queryFn: fetchActiveManifests,
    enabled: Boolean(me),
  });
  const customModuleItems: NavItem[] = (activeManifestsQuery.data ?? []).map(
    (m) => ({
      title: m.manifest.title || m.display_name,
      href: `/modules/${m.slug}`,
      icon: resolveModuleIcon(m.manifest.icon),
      section: "workspace",
      ready: true,
    })
  );

  const statusMeta = {
    ok: { label: "API connected", dot: "bg-emerald-500" },
    degraded: { label: "API degraded", dot: "bg-amber-500" },
    offline: { label: "API offline", dot: "bg-rose-500" },
    loading: {
      label: "Checking API…",
      dot: "bg-muted-foreground/50 animate-pulse",
    },
  }[apiStatus];

  const workspaceName = me?.tenant.name ?? "ModuIQ";
  const workspaceMeta = me
    ? `${manifest.sector_label} · ${me.tenant.default_currency}`
    : "AED · Asia/Dubai";

  return (
    <aside
      className={cn(
        "flex h-full shrink-0 flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground transition-[width] duration-200",
        collapsed ? "w-14" : "w-58"
      )}
    >
      {/* Workspace header */}
      <div
        className={cn(
          "flex h-12 items-center border-b border-sidebar-border px-3",
          collapsed ? "justify-center" : "justify-between"
        )}
      >
        <Link
          href="/dashboard"
          onClick={onNavigate}
          className="flex min-w-0 items-center gap-2.5"
        >
          <BrandMark />
          {!collapsed && (
            <div className="flex min-w-0 flex-col leading-none">
              <span className="truncate text-sm font-semibold tracking-tight">
                {workspaceName}
              </span>
              <span className="mt-0.5 truncate text-[11px] text-muted-foreground">
                {workspaceMeta}
              </span>
            </div>
          )}
        </Link>
        {!collapsed && (
          <Button
            variant="ghost"
            size="icon-xs"
            onClick={onToggleCollapse}
            aria-label="Collapse sidebar"
            className="hidden text-muted-foreground hover:text-foreground lg:inline-flex"
          >
            <PanelLeftClose className="size-3.5" />
          </Button>
        )}
      </div>

      {/* Dynamic role/permission/module navigation */}
      <nav
        className="flex-1 space-y-5 overflow-y-auto px-2 py-3"
        aria-label="Sidebar navigation"
      >
        {workspaceItems.length > 0 && (
          <SidebarSection
            label="Workspace"
            items={workspaceItems}
            pathname={pathname}
            collapsed={collapsed}
            onNavigate={onNavigate}
          />
        )}
        {customModuleItems.length > 0 && (
          <SidebarSection
            label="Custom Modules"
            items={customModuleItems}
            pathname={pathname}
            collapsed={collapsed}
            onNavigate={onNavigate}
          />
        )}
        {settingsItems.length > 0 && (
          <SidebarSection
            label="Settings"
            items={settingsItems}
            pathname={pathname}
            collapsed={collapsed}
            onNavigate={onNavigate}
          />
        )}
      </nav>

      {/* Footer: API status + active role + expand toggle */}
      <div className="border-t border-sidebar-border p-2">
        {collapsed ? (
          <div className="flex flex-col items-center gap-2">
            <Tooltip>
              <TooltipTrigger
                render={
                  <span
                    className="inline-flex size-8 items-center justify-center rounded-md"
                    aria-label={statusMeta.label}
                  />
                }
              >
                <span className={cn("size-2 rounded-full", statusMeta.dot)} />
              </TooltipTrigger>
              <TooltipContent side="right">
                {statusMeta.label}
                {me ? ` · ${me.role.name}` : ""}
              </TooltipContent>
            </Tooltip>
            <Button
              variant="ghost"
              size="icon-xs"
              onClick={onToggleCollapse}
              aria-label="Expand sidebar"
              className="hidden text-muted-foreground hover:text-foreground lg:inline-flex"
            >
              <PanelLeftOpen className="size-3.5" />
            </Button>
          </div>
        ) : (
          <div className="flex items-center justify-between gap-2 rounded-md px-2 py-1.5 text-xs text-muted-foreground">
            <span className="flex min-w-0 items-center gap-2">
              <span
                className={cn("size-1.5 shrink-0 rounded-full", statusMeta.dot)}
              />
              <span className="truncate">{statusMeta.label}</span>
            </span>
            {me && (
              <Badge
                variant="outline"
                className="h-4 shrink-0 px-1.5 text-[10px] font-normal capitalize"
              >
                {me.role.name}
              </Badge>
            )}
          </div>
        )}
      </div>
    </aside>
  );
}

function SidebarSection({
  label,
  items,
  pathname,
  collapsed,
  onNavigate,
}: {
  label: string;
  items: NavItem[];
  pathname: string;
  collapsed: boolean;
  onNavigate?: () => void;
}) {
  return (
    <div className="space-y-0.5">
      {!collapsed && (
        <div className="px-2 pb-1 text-[11px] font-medium text-muted-foreground/80">
          {label}
        </div>
      )}
      {items.map((item) => {
        const Icon = item.icon;
        const active =
          item.href === "/settings/team"
            ? pathname.startsWith("/settings")
            : pathname === item.href || pathname.startsWith(`${item.href}/`);

        const content = (
          <div
            className={cn(
              "group flex h-8 items-center gap-2.5 rounded-md px-2 text-[13px] font-medium transition-colors",
              collapsed && "justify-center px-0",
              active
                ? "bg-sidebar-accent text-sidebar-accent-foreground"
                : item.ready
                  ? "text-muted-foreground hover:bg-sidebar-accent/60 hover:text-sidebar-foreground"
                  : "cursor-default text-muted-foreground/55"
            )}
          >
            <Icon className="size-4 shrink-0" />
            {!collapsed && (
              <>
                <span className="truncate">{item.title}</span>
                {!item.ready && (
                  <Badge
                    variant="secondary"
                    className="ml-auto h-4 px-1.5 text-[10px] font-normal text-muted-foreground"
                  >
                    Soon
                  </Badge>
                )}
              </>
            )}
          </div>
        );

        const interactive = item.ready ? (
          <Link href={item.href} onClick={onNavigate}>
            {content}
          </Link>
        ) : (
          <div aria-disabled="true">{content}</div>
        );

        if (collapsed) {
          return (
            <Tooltip key={item.href}>
              <TooltipTrigger render={<div />}>{interactive}</TooltipTrigger>
              <TooltipContent side="right">
                {item.title}
                {!item.ready ? " (Step 7+)" : ""}
              </TooltipContent>
            </Tooltip>
          );
        }

        return <div key={item.href}>{interactive}</div>;
      })}
    </div>
  );
}
