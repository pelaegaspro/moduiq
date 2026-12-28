"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Activity,
  ArrowLeft,
  CreditCard,
  Database,
  KeyRound,
  Link2,
  PhoneCall,
  Plug,
  ShieldCheck,
  Users,
  Wrench,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { useMe } from "@/hooks/use-me";
import { cn } from "@/lib/utils";

interface SettingsNavItem {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  permission?: string;
  exact?: boolean;
}

const WORKSPACE_GROUP: SettingsNavItem[] = [
  { href: "/settings/team", label: "Team & Roles", icon: Users, permission: "members:read" },
  { href: "/settings/briefing", label: "Voice Briefing", icon: PhoneCall, permission: "leads:read" },
  { href: "/settings/database", label: "Database & SQL", icon: Database, permission: "tenant:read" },
  { href: "/settings/billing", label: "Billing & Audit", icon: CreditCard, permission: "audit:read" },
];

const INTEGRATIONS_GROUP: SettingsNavItem[] = [
  { href: "/settings/mcp", label: "MCP Overview", icon: Plug, permission: "mcp:manage", exact: true },
  { href: "/settings/mcp/tokens", label: "Access Tokens", icon: KeyRound, permission: "mcp:manage" },
  { href: "/settings/mcp/tools", label: "Permissions", icon: Wrench, permission: "mcp:manage" },
  { href: "/settings/connectors", label: "Connected Apps", icon: Link2, permission: "connectors:manage" },
  { href: "/settings/monitoring", label: "Monitoring & Events", icon: Activity, permission: "audit:read" },
];

/**
 * Claude-style dedicated Settings shell: single clean left-side settings menu
 * paired with a focused content pane on the right.
 */
export default function SettingsLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const { data: me } = useMe();
  const permSet = new Set(me?.permissions ?? []);

  const visibleWorkspace = WORKSPACE_GROUP.filter(
    (item) => !item.permission || !me || permSet.has(item.permission)
  );
  const visibleIntegrations = INTEGRATIONS_GROUP.filter(
    (item) => !item.permission || !me || permSet.has(item.permission)
  );

  function renderItem(item: SettingsNavItem) {
    const Icon = item.icon;
    const active = item.exact
      ? pathname === item.href
      : pathname === item.href || pathname.startsWith(`${item.href}/`);
    return (
      <Link
        key={item.href}
        href={item.href}
        className={cn(
          "flex h-8 items-center gap-2.5 rounded-md px-2.5 text-[13px] font-medium transition-colors",
          active
            ? "bg-muted text-foreground"
            : "text-muted-foreground hover:bg-muted/50 hover:text-foreground"
        )}
      >
        <Icon className="size-4 shrink-0" />
        <span className="truncate">{item.label}</span>
      </Link>
    );
  }

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 md:flex-row md:gap-8">
      {/* Left Settings Navigation (Claude / Linear style) */}
      <aside className="w-full shrink-0 space-y-5 md:w-52">
        <div className="space-y-3">
          <Link
            href="/dashboard"
            className="inline-flex items-center gap-1.5 text-xs text-muted-foreground transition-colors hover:text-foreground"
          >
            <ArrowLeft className="size-3.5" />
            Back to workspace
          </Link>
          <h2 className="px-1 text-lg font-semibold tracking-tight text-foreground">
            Settings
          </h2>
        </div>

        <nav className="space-y-5" aria-label="Settings menu">
          {visibleWorkspace.length > 0 && (
            <div className="space-y-1">
              <div className="px-2.5 pb-0.5 text-[11px] font-medium text-muted-foreground/80">
                Workspace
              </div>
              {visibleWorkspace.map(renderItem)}
            </div>
          )}

          {visibleIntegrations.length > 0 && (
            <div className="space-y-1">
              <div className="px-2.5 pb-0.5 text-[11px] font-medium text-muted-foreground/80">
                MCP &amp; Apps
              </div>
              {visibleIntegrations.map(renderItem)}
            </div>
          )}
        </nav>

        {visibleIntegrations.length > 0 && (
          <div className="pt-1">
            <Button
              size="sm"
              className="w-full"
              nativeButton={false}
              render={<Link href="/mcp/authorize" />}
            >
              <ShieldCheck className="size-3.5" />
              Connect Agent
            </Button>
          </div>
        )}
      </aside>

      {/* Right Content Pane */}
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}
