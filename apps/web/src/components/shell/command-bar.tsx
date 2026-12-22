"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { useTheme } from "next-themes";
import {
  Activity,
  Building2,
  LogOut,
  Moon,
  Sun,
  UserPlus,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
  CommandShortcut,
} from "@/components/ui/command";
import type { MeResponse } from "@/lib/api-client";
import { filterNavForMe, NAV_ITEMS } from "@/lib/navigation";
import { resolveSectorManifest } from "@/lib/sector-blueprints";

interface CommandBarProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  me: MeResponse | undefined;
  onSignOut: () => void;
  onCheckHealth?: () => void;
}

export function CommandBar({
  open,
  onOpenChange,
  me,
  onSignOut,
  onCheckHealth,
}: CommandBarProps) {
  const router = useRouter();
  const { resolvedTheme, setTheme } = useTheme();

  React.useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        if (event.repeat) return;
        event.preventDefault();
        onOpenChange(!open);
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, onOpenChange]);

  const runAction = React.useCallback(
    (action: () => void) => {
      onOpenChange(false);
      action();
    },
    [onOpenChange]
  );

  const manifest = resolveSectorManifest(me);
  const visibleItems = filterNavForMe(NAV_ITEMS, me).map((item) => {
    if (item.href === "/leads") return { ...item, title: manifest.pipeline_label };
    if (item.href === "/tasks") return { ...item, title: manifest.tasks_label };
    return item;
  });
  const workspaceItems = visibleItems.filter((i) => i.section === "workspace");
  const settingsItems = visibleItems.filter((i) => i.section === "settings");

  return (
    <CommandDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Command Bar"
      description="Jump to a screen or run a workspace action."
      className="max-w-lg"
    >
      <Command>
        <CommandInput placeholder="Type a command or jump to…" />
        <CommandList>
          <CommandEmpty>No matching commands.</CommandEmpty>

          {workspaceItems.length > 0 && (
            <CommandGroup heading="Workspace">
              {workspaceItems.map((item) => {
                const Icon = item.icon;
                return (
                  <CommandItem
                    key={item.href}
                    disabled={!item.ready}
                    onSelect={() => runAction(() => router.push(item.href))}
                  >
                    <Icon className="text-muted-foreground" />
                    <span>{item.title}</span>
                    {!item.ready && (
                      <Badge
                        variant="secondary"
                        className="ml-auto h-4 px-1.5 text-[10px] font-normal text-muted-foreground"
                      >
                        Soon
                      </Badge>
                    )}
                  </CommandItem>
                );
              })}
            </CommandGroup>
          )}

          {settingsItems.length > 0 && (
            <>
              <CommandSeparator />
              <CommandGroup heading="Settings">
                {settingsItems.map((item) => {
                  const Icon = item.icon;
                  return (
                    <CommandItem
                      key={item.href}
                      disabled={!item.ready}
                      onSelect={() => runAction(() => router.push(item.href))}
                    >
                      <Icon className="text-muted-foreground" />
                      <span>{item.title}</span>
                      {!item.ready && (
                        <Badge
                          variant="secondary"
                          className="ml-auto h-4 px-1.5 text-[10px] font-normal text-muted-foreground"
                        >
                          Soon
                        </Badge>
                      )}
                    </CommandItem>
                  );
                })}
              </CommandGroup>
            </>
          )}

          <CommandSeparator />

          <CommandGroup heading="Actions">
            <CommandItem
              onSelect={() => runAction(() => router.push("/onboarding"))}
            >
              <Building2 className="text-muted-foreground" />
              <span>Create workspace</span>
            </CommandItem>
            <CommandItem
              onSelect={() => runAction(() => router.push("/invite/accept"))}
            >
              <UserPlus className="text-muted-foreground" />
              <span>Accept team invite</span>
            </CommandItem>
            <CommandItem
              onSelect={() =>
                runAction(() =>
                  setTheme(resolvedTheme === "dark" ? "light" : "dark")
                )
              }
            >
              {resolvedTheme === "dark" ? (
                <Sun className="text-muted-foreground" />
              ) : (
                <Moon className="text-muted-foreground" />
              )}
              <span>
                Switch to {resolvedTheme === "dark" ? "Light" : "Dark"} mode
              </span>
              <CommandShortcut>T</CommandShortcut>
            </CommandItem>
            {onCheckHealth && (
              <CommandItem onSelect={() => runAction(onCheckHealth)}>
                <Activity className="text-muted-foreground" />
                <span>Refresh API health check</span>
              </CommandItem>
            )}
            <CommandItem onSelect={() => runAction(onSignOut)}>
              <LogOut className="text-muted-foreground" />
              <span>Sign out</span>
            </CommandItem>
          </CommandGroup>
        </CommandList>
      </Command>
    </CommandDialog>
  );
}
