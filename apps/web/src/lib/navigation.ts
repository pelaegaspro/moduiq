import {
  BookOpen,
  Boxes,
  Building2,
  Calendar,
  CheckSquare,
  CreditCard,
  Database,
  FileText,
  Filter,
  FolderOpen,
  Kanban,
  LayoutDashboard,
  LayoutGrid,
  LifeBuoy,
  Mail,
  Megaphone,
  MessageCircle,
  Puzzle,
  Receipt,
  SearchCheck,
  Settings,
  Truck,
  Workflow,
  Zap,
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
  /** Optional industry blueprint slug(s) that show this item automatically. */
  sectors?: string[];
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
    title: "Companies",
    href: "/companies",
    icon: Building2,
    section: "workspace",
    permission: "leads:read",
    ready: true,
  },
  {
    title: "Segments",
    href: "/segments",
    icon: Filter,
    section: "workspace",
    permission: "leads:read",
    ready: true,
  },
  {
    title: "Email Campaigns",
    href: "/emails",
    icon: Mail,
    section: "workspace",
    permission: "leads:read",
    ready: true,
  },
  {
    title: "WhatsApp Inbox",
    href: "/inbox",
    icon: MessageCircle,
    section: "workspace",
    permission: "leads:read",
    ready: true,
  },
  {
    title: "Tickets",
    href: "/tickets",
    icon: LifeBuoy,
    section: "workspace",
    permission: "leads:read",
    ready: true,
  },
  {
    title: "Ads & ROI",
    href: "/ads",
    icon: Megaphone,
    section: "workspace",
    permission: "leads:read",
    ready: true,
  },
  {
    title: "SEO Audit",
    href: "/seo",
    icon: SearchCheck,
    section: "workspace",
    permission: "leads:read",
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
    title: "Payments",
    href: "/payments",
    icon: CreditCard,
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
    title: "Workflows",
    href: "/workflows",
    icon: Zap,
    section: "workspace",
    permission: "leads:read",
    ready: true,
  },
  {
    title: "Templates",
    href: "/templates",
    icon: FileText,
    section: "workspace",
    permission: "leads:read",
    ready: true,
  },
  {
    title: "Meetings",
    href: "/meetings",
    icon: Calendar,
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
    sectors: ["ecommerce", "logistics", "fleet", "oil_gas", "auto_field_services"],
    ready: true,
  },
  {
    title: "Fleet Dispatch",
    href: "/fleet",
    icon: Truck,
    section: "workspace",
    permission: "leads:read",
    sectors: ["logistics", "fleet", "ecommerce", "oil_gas", "auto_field_services"],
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
    title: "Knowledge Base",
    href: "/knowledge",
    icon: BookOpen,
    section: "workspace",
    permission: "leads:read",
    ready: true,
  },
  {
    title: "Migrate CRM",
    href: "/migrate",
    icon: Database,
    section: "workspace",
    permission: "leads:write",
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
  const sectorSlug = me.blueprint?.slug?.toLowerCase() ?? "";

  return items.filter((item) => {
    if (item.permission && !permSet.has(item.permission)) {
      return false;
    }
    if (item.sectors && sectorSlug && !item.sectors.includes(sectorSlug)) {
      return false;
    }
    if (item.anyModule && !item.anyModule.some((slug) => modSet.has(slug))) {
      return false;
    }
    return true;
  });
}

export function getRouteTitle(pathname: string): string {
  if (pathname === "/payments") return "Payments & Revenue Hub";
  if (pathname === "/companies") return "Companies";
  if (pathname === "/segments") return "CRM Segments";
  if (pathname === "/emails") return "Marketing Email Campaigns";
  if (pathname === "/tickets") return "Support Tickets";
  if (pathname === "/ads") return "Ads & ROI Attribution";
  if (pathname === "/seo") return "SEO & On-Page Audit";
  if (pathname === "/settings/monitoring") return "Monitoring & App Events";
  if (pathname === "/stockroom") return "Stockroom & Fulfillment";
  if (pathname === "/fleet") return "Fleet Dispatch";
  if (pathname === "/workflows") return "Workflows & Automation";
  if (pathname === "/templates") return "Templates & Snippets";
  if (pathname === "/meetings") return "Meeting Scheduler";
  if (pathname === "/sequences") return "Sequences & Automation";
  if (pathname.startsWith("/leads/")) return "Contact 360° Record";
  if (pathname === "/inbox") return "WhatsApp Inbox";
  if (pathname === "/knowledge") return "Knowledge Base";
  if (pathname === "/migrate") return "Migrate CRM";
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
