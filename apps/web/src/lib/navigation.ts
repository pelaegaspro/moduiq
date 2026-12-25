import {
  Boxes,
  CheckSquare,
  FolderOpen,
  Kanban,
  LayoutDashboard,
  LayoutGrid,
  Puzzle,
  Receipt,
  Settings,
  Truck,
  Workflow,
  type LucideIcon,
} from "lucide-react";
import type { MeResponse } from "@/lib/api-client";

export interface NavItem {
  title: string;
  href: string;
  icon: LucideIcon;
  section: "workspace" | "settings";
  /** Permission code checked against GET /me `permissions`. */
  permission?: string;
  /** Optional module slug(s) checked against GET /me `active_modules`. */
  anyModule?: string[];
  /** Whether the screen route is implemented in the current step. */
  ready?: boolean;
}

export const NAV_ITEMS: NavItem[] = [
  {
    title: "Dashboard",
    href: "/dashboard",
    icon: LayoutDashboard,
    section: "workspace",
    permission: "tenant:read",
    ready: true,
  },
  {
    title: "Leads & Pipeline",
    href: "/leads",
    icon: Kanban,
    section: "workspace",
    permission: "tenant:read",
    ready: true,
  },
  {
    title: "Tasks & Follow-ups",
    href: "/tasks",
    icon: CheckSquare,
    section: "workspace",
    permission: "tenant:read",
    ready: true,
  },
  {
    title: "Quotations",
    href: "/quotes",
    icon: Receipt,
    section: "workspace",
    permission: "leads:read",
    ready: true,
  },
  {
    title: "Sequences",
    href: "/sequences",
    icon: Workflow,
    section: "workspace",
    permission: "leads:read",
    ready: true,
  },
  {
    title: "Stockroom",
    href: "/stockroom",
    icon: Boxes,
    section: "workspace",
    permission: "leads:read",
    ready: true,
  },
  {
    title: "Fleet Dispatch",
    href: "/fleet",
    icon: Truck,
    section: "workspace",
    permission: "leads:read",
    ready: true,
  },
  {
    title: "Documents",
    href: "/documents",
    icon: FolderOpen,
    section: "workspace",
    permission: "leads:read",
    ready: true,
  },
  {
    title: "Marketplace",
    href: "/marketplace",
    icon: Puzzle,
    section: "workspace",
    permission: "modules:manage",
    ready: true,
  },
  {
    title: "Screen Studio",
    href: "/studio",
    icon: LayoutGrid,
    section: "workspace",
    permission: "modules:manage",
    ready: true,
  },
  {
    title: "Settings",
    href: "/settings/team",
    icon: Settings,
    section: "settings",
    permission: "tenant:read",
    ready: true,
  },
];

/**
 * Filter sidebar/command-bar items strictly from GET /me role, permissions, and active modules.
 * Owners always hold all non-reserved permissions, so `me.permissions` already reflects that.
 */
export function filterNavForMe(
  items: NavItem[],
  me: MeResponse | undefined
): NavItem[] {
  if (!me) return [];
  const permSet = new Set(me.permissions);
  const modSet = new Set(me.active_modules.map((m) => m.slug.toLowerCase()));

  return items.filter((item) => {
    if (item.permission && !permSet.has(item.permission)) {
      return false;
    }
    if (item.anyModule && !item.anyModule.some((slug) => modSet.has(slug))) {
      return false;
    }
    return true;
  });
}

export function getRouteTitle(pathname: string): string {
  if (pathname === "/stockroom") return "Stockroom & Fulfillment";
  if (pathname === "/fleet") return "Fleet Dispatch";
  if (pathname === "/sequences") return "Sequences & Automation";
  if (pathname.startsWith("/leads/")) return "Contact 360° Record";
  if (pathname === "/settings/team") return "Team & Roles";
  if (pathname === "/settings/database") return "Database & SQL";
  if (pathname === "/settings/billing") return "Billing & Audit";
  if (pathname === "/settings/mcp") return "MCP Overview";
  if (pathname === "/settings/mcp/tokens") return "Access Tokens";
  if (pathname === "/settings/mcp/tools") return "Permissions";
  if (pathname === "/settings/connectors") return "Connected Apps";
  if (pathname.startsWith("/settings")) return "Settings";
  const match = NAV_ITEMS.find(
    (item) => pathname === item.href || pathname.startsWith(`${item.href}/`)
  );
  if (match) return match.title;
  if (pathname.startsWith("/modules/")) {
    const slug = pathname.replace("/modules/", "").split("/")[0];
    return slug
      .split("_")
      .map((p) => (p ? p[0].toUpperCase() + p.slice(1) : ""))
      .join(" ");
  }
  return "ModuIQ";
}
