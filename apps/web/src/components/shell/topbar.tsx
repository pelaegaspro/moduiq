"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Bot,
  Boxes,
  Building2,
  CheckSquare,
  Kanban,
  LogOut,
  Menu,
  Plus,
  Receipt,
  Search,
  UserPlus,
  Workflow,
} from "lucide-react";
import { AiAssistantDrawer } from "@/components/shell/ai-assistant-drawer";
import { ThemeToggle } from "@/components/theme-toggle";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { MeResponse } from "@/lib/api-client";
import { getRouteTitle } from "@/lib/navigation";
import { resolveSectorManifest } from "@/lib/sector-blueprints";

interface TopbarProps {
  me: MeResponse | undefined;
  onOpenCommand: () => void;
  onOpenMobileMenu: () => void;
  onSignOut: () => void;
}

function initialsOf(name: string | undefined): string {
  if (!name) return "MQ";
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function Topbar({
  me,
  onOpenCommand,
  onOpenMobileMenu,
  onSignOut,
}: TopbarProps) {
  const pathname = usePathname();
  const [aiOpen, setAiOpen] = React.useState(false);
  const manifest = resolveSectorManifest(me);
  const moduleSlug = pathname.startsWith("/modules/")
    ? pathname.slice("/modules/".length).split("/")[0]
    : null;
  const activeModuleTitle = moduleSlug
    ? me?.active_modules.find((m) => m.slug === moduleSlug)?.display_name
    : undefined;
  const title =
    pathname === "/leads"
      ? manifest.pipeline_label
      : pathname === "/tasks"
        ? manifest.tasks_label
        : activeModuleTitle ?? getRouteTitle(pathname);

  return (
    <>
      <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center justify-between gap-3 border-b border-border bg-card/90 px-4 backdrop-blur-md">
      <div className="flex min-w-0 items-center gap-2.5">
        <Button
          variant="ghost"
          size="icon-sm"
          onClick={onOpenMobileMenu}
          aria-label="Open navigation menu"
          className="lg:hidden"
        >
          <Menu className="size-4" />
        </Button>
        <div className="flex min-w-0 items-center gap-2 text-sm">
          <span className="hidden truncate text-muted-foreground sm:inline">
            {me?.tenant.name ?? "ModuIQ"}
          </span>
          <span className="hidden text-muted-foreground/50 sm:inline">/</span>
          <h1 className="truncate font-medium tracking-tight text-foreground">
            {title}
          </h1>
        </div>
      </div>

      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={onOpenCommand}
          className="flex h-8 w-44 items-center justify-between gap-2 rounded-lg border border-border bg-muted/40 px-2.5 text-xs text-muted-foreground transition-colors outline-none hover:bg-muted hover:text-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40 sm:w-60"
        >
          <span className="flex items-center gap-2 truncate">
            <Search className="size-3.5 shrink-0" />
            <span className="truncate">Search or jump to…</span>
          </span>
          <kbd className="hidden shrink-0 rounded border border-border bg-background px-1.5 py-0.5 font-mono text-[10px] font-medium text-muted-foreground sm:inline">
            Ctrl K
          </kbd>
        </button>

        <Button
          variant="outline"
          size="sm"
          className="h-8 gap-1.5 rounded-lg px-2.5 text-xs font-medium"
          onClick={() => setAiOpen(true)}
          aria-label="Open Shiba"
        >
          <Bot className="size-3.5 text-primary" />
          <span className="hidden sm:inline">Shiba</span>
        </Button>

        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                variant="outline"
                size="sm"
                className="h-8 gap-1 rounded-lg px-2.5 text-xs font-medium"
                aria-label="Quick create"
              />
            }
          >
            <Plus className="size-3.5" />
            <span className="hidden sm:inline">Create</span>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-48">
            <DropdownMenuGroup>
              <DropdownMenuLabel className="text-[11px] font-medium text-muted-foreground">
                Quick create
              </DropdownMenuLabel>
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
            <DropdownMenuItem render={<Link href="/leads?new=1" />}>
              <Kanban className="size-3.5" />
              <span>New {manifest.record_label_singular}</span>
            </DropdownMenuItem>
            <DropdownMenuItem render={<Link href="/tasks" />}>
              <CheckSquare className="size-3.5" />
              <span>New Task</span>
            </DropdownMenuItem>
            <DropdownMenuItem render={<Link href="/quotes" />}>
              <Receipt className="size-3.5" />
              <span>New Quote</span>
            </DropdownMenuItem>
            <DropdownMenuItem render={<Link href="/sequences" />}>
              <Workflow className="size-3.5" />
              <span>New Sequence</span>
            </DropdownMenuItem>
            {["ecommerce", "logistics", "fleet", "oil_gas", "auto_field_services"].includes(
              me?.blueprint?.slug?.toLowerCase() ?? ""
            ) && (
              <DropdownMenuItem render={<Link href="/stockroom" />}>
                <Boxes className="size-3.5" />
                <span>New Order</span>
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>

        <ThemeToggle />

        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                variant="ghost"
                size="icon-sm"
                className="rounded-full"
                aria-label="Account menu"
              />
            }
          >
            <Avatar className="size-6">
              <AvatarFallback className="bg-muted text-[11px] font-medium text-foreground">
                {initialsOf(me?.user.full_name)}
              </AvatarFallback>
            </Avatar>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-60">
            <DropdownMenuGroup>
              <DropdownMenuLabel className="font-normal">
                <div className="flex flex-col space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-xs font-medium text-foreground">
                      {me?.user.full_name ?? "Signed in"}
                    </span>
                    {me && (
                      <Badge
                        variant="secondary"
                        className="h-4 px-1.5 text-[11px] font-normal capitalize"
                      >
                        {me.role.name}
                      </Badge>
                    )}
                  </div>
                  <span className="truncate text-[11px] text-muted-foreground">
                    {me?.user.email}
                  </span>
                </div>
              </DropdownMenuLabel>
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
            <DropdownMenuItem render={<Link href="/onboarding" />}>
              <Building2 className="size-4" />
              <span>Create workspace</span>
            </DropdownMenuItem>
            <DropdownMenuItem render={<Link href="/invite/accept" />}>
              <UserPlus className="size-4" />
              <span>Accept team invite</span>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={onSignOut}>
              <LogOut className="size-4" />
              <span>Sign out</span>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      </header>
      <AiAssistantDrawer open={aiOpen} onClose={() => setAiOpen(false)} me={me} />
    </>
  );
}
