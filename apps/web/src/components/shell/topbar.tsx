"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Building2, LogOut, Menu, Search, UserPlus } from "lucide-react";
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
    <header className="sticky top-0 z-30 flex h-12 shrink-0 items-center justify-between gap-3 border-b border-border bg-background/80 px-4 backdrop-blur-sm">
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
          className="flex h-8 w-44 items-center justify-between gap-2 rounded-md border border-border bg-muted/40 px-2.5 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground sm:w-60"
        >
          <span className="flex items-center gap-2 truncate">
            <Search className="size-3.5 shrink-0" />
            <span className="truncate">Search or jump to…</span>
          </span>
          <kbd className="hidden shrink-0 rounded border border-border bg-background px-1.5 py-0.5 font-mono text-[10px] font-medium text-muted-foreground sm:inline">
            Ctrl K
          </kbd>
        </button>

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
                        className="h-4 px-1.5 text-[10px] font-normal capitalize"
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
  );
}
