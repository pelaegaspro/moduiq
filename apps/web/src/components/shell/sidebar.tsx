"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, PanelLeftClose, PanelLeftOpen } from "lucide-react";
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

const GROUP_MAP: Record<string, string> = {
  "/dashboard": "Core CRM",
  "/leads": "Core CRM",
  "/companies": "Core CRM",
  "/inbox": "Core CRM",
  "/tasks": "Core CRM",
  "/tickets": "Core CRM",
  "/segments": "Growth",
  "/emails": "Growth",
  "/ads": "Growth",
  "/seo": "Growth",
  "/quotes": "Operations",
  "/payments": "Operations",
  "/stockroom": "Operations",
  "/fleet": "Operations",
  "/documents": "Operations",
  "/knowledge": "AI & Automation",
  "/migrate": "AI & Automation",
  "/sequences": "AI & Automation",
  "/workflows": "AI & Automation",
  "/templates": "AI & Automation",
  "/meetings": "AI & Automation",
  "/studio": "AI & Automation",
  "/marketplace": "AI & Automation",
};

const GROUP_ORDER = ["Core CRM", "Growth", "Operations", "AI & Automation"];

export function Sidebar({
  collapsed,
  onToggleCollapse,
  apiStatus,
  me,
  onNavigate,
}: SidebarProps) {
  const pathname = usePathname();
  const manifest = resolveSectorManifest(me);
  const [closedGroups, setClosedGroups] = React.useState<Record<string, boolean>>({});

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

  const groupedSections = React.useMemo(() => {
    const map = new Map<string, NavItem[]>();
    for (const item of workspaceItems) {
      const grp = GROUP_MAP[item.href] ?? "Core CRM";
      const list = map.get(grp) ?? [];
      list.push(item);
      map.set(grp, list);
    }
    return GROUP_ORDER.filter((g) => (map.get(g)?.length ?? 0) > 0).map((g) => ({
      label: g,
      items: map.get(g) ?? [],
    }));
  }, [workspaceItems]);

  const toggleGroup = (label: string) => {
    setClosedGroups((prev) => ({ ...prev, [label]: !prev[label] }));
  };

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
        collapsed ? "w-14" : "w-60"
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
              <span className="truncate text-sm font-semibold tracking-tight text-sidebar-accent-foreground">
                {workspaceName}
              </span>
              <span className="mt-0.5 truncate text-[11px] text-sidebar-foreground/60">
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
            className="hidden text-sidebar-foreground/60 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground lg:inline-flex"
          >
            <PanelLeftClose className="size-3.5" />
          </Button>
        )}
      </div>

      {/* Collapsible grouped navigation */}
      <nav
        className="flex-1 space-y-3 overflow-y-auto px-2 py-3"
        aria-label="Sidebar navigation"
      >
        {groupedSections.map((group) => (
          <SidebarSection
            key={group.label}
            label={group.label}
            items={group.items}
            pathname={pathname}
            collapsed={collapsed}
            isOpen={!closedGroups[group.label]}
            onToggleGroup={() => toggleGroup(group.label)}
            onNavigate={onNavigate}
          />
        ))}
        {customModuleItems.length > 0 && (
          <SidebarSection
            label="Custom Modules"
            items={customModuleItems}
            pathname={pathname}
            collapsed={collapsed}
            isOpen={!closedGroups["Custom Modules"]}
            onToggleGroup={() => toggleGroup("Custom Modules")}
            onNavigate={onNavigate}
          />
        )}
        {settingsItems.length > 0 && (
          <SidebarSection
            label="Settings"
            items={settingsItems}
            pathname={pathname}
            collapsed={collapsed}
            isOpen={!closedGroups["Settings"]}
            onToggleGroup={() => toggleGroup("Settings")}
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
              className="hidden text-sidebar-foreground/60 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground lg:inline-flex"
            >
              <PanelLeftOpen className="size-3.5" />
            </Button>
          </div>
        ) : (
          <div className="flex items-center justify-between gap-2 rounded-md bg-sidebar-accent/40 px-2 py-1.5 text-xs text-sidebar-foreground/75">
            <span className="flex min-w-0 items-center gap-2">
              <span
                className={cn("size-1.5 shrink-0 rounded-full", statusMeta.dot)}
              />
              <span className="truncate">{statusMeta.label}</span>
            </span>
            {me && (
              <Badge
                variant="secondary"
                className="h-5 shrink-0 px-2 text-[11px] font-medium capitalize"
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
  isOpen,
  onToggleGroup,
  onNavigate,
}: {
  label: string;
  items: NavItem[];
  pathname: string;
  collapsed: boolean;
  isOpen: boolean;
  onToggleGroup: () => void;
  onNavigate?: () => void;
}) {
  const hasActive = items.some((item) =>
    item.href === "/settings/team"
      ? pathname.startsWith("/settings")
      : pathname === item.href || pathname.startsWith(`${item.href}/`)
  );
  const expanded = isOpen || hasActive || collapsed;

  return (
    <div className="space-y-0.5">
      {!collapsed && (
        <button
          type="button"
          onClick={onToggleGroup}
          className="flex w-full items-center justify-between rounded px-2 py-1 text-[11px] font-medium text-sidebar-foreground/50 transition-colors hover:text-sidebar-foreground/85"
        >
          <span>{label}</span>
          <ChevronDown
            className={cn(
              "size-3 transition-transform duration-150",
              !expanded && "-rotate-90"
            )}
          />
        </button>
      )}
      {expanded &&
        items.map((item) => {
          const Icon = item.icon;
          const active =
            item.href === "/settings/team"
              ? pathname.startsWith("/settings")
              : pathname === item.href || pathname.startsWith(`${item.href}/`);

          const content = (
            <div
              className={cn(
                "group relative flex h-8 items-center gap-2.5 rounded-lg px-2.5 text-[13px] font-medium transition-all",
                collapsed && "justify-center px-0",
                active
                  ? "bg-primary/10 text-primary ring-1 ring-primary/25 dark:bg-primary/15 dark:text-white dark:ring-primary/30"
                  : item.ready
                    ? "text-sidebar-foreground/80 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
                    : "cursor-default text-sidebar-foreground/40"
              )}
            >
              {active && !collapsed && (
                <span className="absolute bottom-1.5 left-0 top-1.5 w-0.5 rounded-r-full bg-primary" />
              )}
              <Icon
                className={cn(
                  "size-4 shrink-0",
                  active
                    ? "text-primary dark:text-[#c4baff]"
                    : "text-sidebar-foreground/65 group-hover:text-primary dark:group-hover:text-[#c4baff]"
                )}
              />
              {!collapsed && (
                <>
                  <span className="truncate">{item.title}</span>
                  {!item.ready && (
                    <Badge
                      variant="secondary"
                      className="ml-auto h-4 bg-sidebar-accent px-1.5 text-[11px] font-normal text-sidebar-foreground/65"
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
                  {!item.ready ? " (Coming soon)" : ""}
                </TooltipContent>
              </Tooltip>
            );
          }

          return <div key={item.href}>{interactive}</div>;
        })}
    </div>
  );
}
