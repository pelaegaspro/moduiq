"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, X } from "lucide-react";
import { CommandBar } from "@/components/shell/command-bar";
import { Sidebar } from "@/components/shell/sidebar";
import { Topbar } from "@/components/shell/topbar";
import { Button } from "@/components/ui/button";
import { useMe } from "@/hooks/use-me";
import { fetchApiHealth } from "@/lib/api-client";
import {
  clearSession,
  getHasSessionServerSnapshot,
  getHasSessionSnapshot,
  subscribeSession,
} from "@/lib/auth-session";

export function AppShell({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const queryClient = useQueryClient();

  const hasSession = React.useSyncExternalStore(
    subscribeSession,
    getHasSessionSnapshot,
    getHasSessionServerSnapshot
  );
  const [sidebarCollapsed, setSidebarCollapsed] = React.useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = React.useState(false);
  const [commandOpen, setCommandOpen] = React.useState(false);

  React.useEffect(() => {
    if (hasSession === false) {
      router.replace("/login");
    }
  }, [hasSession, router]);

  const meQuery = useMe(hasSession === true);

  React.useEffect(() => {
    if (hasSession !== true) return;
    if (!meQuery.isError) return;

    const status = meQuery.error?.status;
    if (status === 401) {
      clearSession();
      queryClient.clear();
      router.replace("/login");
    } else if (status === 403) {
      router.replace("/onboarding");
    }
  }, [hasSession, meQuery.isError, meQuery.error, queryClient, router]);

  const healthQuery = useQuery({
    queryKey: ["api-health"],
    queryFn: fetchApiHealth,
    retry: 1,
    refetchInterval: 60_000,
    enabled: hasSession === true,
  });

  const apiStatus: "ok" | "degraded" | "offline" | "loading" =
    healthQuery.isLoading
      ? "loading"
      : healthQuery.isError
        ? "offline"
        : healthQuery.data?.status === "ok"
          ? "ok"
          : "degraded";

  const handleSignOut = React.useCallback(() => {
    clearSession();
    queryClient.clear();
    router.replace("/login");
  }, [queryClient, router]);

  if (hasSession !== true || meQuery.isLoading) {
    return (
      <div className="flex h-dvh w-full items-center justify-center bg-background text-sm text-muted-foreground">
        <Loader2 className="mr-2 size-4 animate-spin" />
        Loading workspace…
      </div>
    );
  }

  if (meQuery.isError) {
    const status = meQuery.error?.status;
    if (status === 401 || status === 403) {
      return (
        <div className="flex h-dvh w-full items-center justify-center bg-background text-sm text-muted-foreground">
          <Loader2 className="mr-2 size-4 animate-spin" />
          Redirecting…
        </div>
      );
    }

    return (
      <div className="flex h-dvh w-full flex-col items-center justify-center gap-3 bg-background px-4 text-center">
        <p className="text-sm font-medium text-foreground">
          Unable to load workspace context
        </p>
        <p className="max-w-sm text-xs text-muted-foreground">
          {meQuery.error.message}
        </p>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => void meQuery.refetch()}>
            Retry
          </Button>
          <Button variant="ghost" size="sm" onClick={handleSignOut}>
            Sign out
          </Button>
        </div>
      </div>
    );
  }

  const me = meQuery.data;

  return (
    <div className="flex h-dvh w-full overflow-hidden bg-background text-foreground">
      {/* Desktop rail */}
      <div className="hidden h-full lg:block">
        <Sidebar
          collapsed={sidebarCollapsed}
          onToggleCollapse={() => setSidebarCollapsed((v) => !v)}
          apiStatus={apiStatus}
          me={me}
        />
      </div>

      {/* Mobile drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-background/80 backdrop-blur-xs"
            onClick={() => setMobileMenuOpen(false)}
            aria-hidden="true"
          />
          <div className="relative z-10 flex h-full">
            <Sidebar
              collapsed={false}
              onToggleCollapse={() => {}}
              apiStatus={apiStatus}
              me={me}
              onNavigate={() => setMobileMenuOpen(false)}
            />
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={() => setMobileMenuOpen(false)}
              aria-label="Close navigation menu"
              className="mt-2 ml-2 bg-background/90"
            >
              <X className="size-4" />
            </Button>
          </div>
        </div>
      )}

      {/* Main viewport */}
      <div className="flex min-w-0 flex-1 flex-col">
        <Topbar
          me={me}
          onOpenCommand={() => setCommandOpen(true)}
          onOpenMobileMenu={() => setMobileMenuOpen(true)}
          onSignOut={handleSignOut}
        />
        <main className="flex-1 overflow-y-auto px-4 py-6 sm:px-6">
          <div className="mx-auto w-full max-w-6xl">{children}</div>
        </main>
      </div>

      <CommandBar
        open={commandOpen}
        onOpenChange={setCommandOpen}
        me={me}
        onSignOut={handleSignOut}
        onCheckHealth={() => {
          void healthQuery.refetch();
        }}
      />
    </div>
  );
}
