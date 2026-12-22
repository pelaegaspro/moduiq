"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { KeyRound, LayoutGrid, Link2, ShieldCheck, Wrench } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const MCP_TABS = [
  { href: "/settings/mcp", label: "Overview", icon: LayoutGrid, exact: true },
  { href: "/settings/mcp/tokens", label: "Tokens", icon: KeyRound, exact: false },
  { href: "/settings/mcp/tools", label: "Permissions", icon: Wrench, exact: false },
  { href: "/settings/connectors", label: "Apps", icon: Link2, exact: false },
];

export function McpSubNav() {
  const pathname = usePathname();

  return (
    <nav
      aria-label="MCP navigation"
      className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2"
    >
      <div className="flex flex-wrap items-center gap-1">
        {MCP_TABS.map((tab) => {
          const Icon = tab.icon;
          const active = tab.exact
            ? pathname === tab.href
            : pathname === tab.href || pathname.startsWith(`${tab.href}/`);
          return (
            <Link
              key={tab.href}
              href={tab.href}
              className={cn(
                "inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-xs font-medium transition-colors",
                active
                  ? "bg-muted text-foreground"
                  : "text-muted-foreground hover:bg-muted/50 hover:text-foreground"
              )}
            >
              <Icon className="size-3.5" />
              {tab.label}
            </Link>
          );
        })}
      </div>
      <Button
        size="sm"
        nativeButton={false}
        render={<Link href="/mcp/authorize" />}
      >
        <ShieldCheck className="size-3.5" />
        Connect Agent
      </Button>
    </nav>
  );
}
