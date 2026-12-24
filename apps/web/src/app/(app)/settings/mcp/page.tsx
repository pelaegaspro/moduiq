"use client";

import * as React from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowRight,
  Check,
  Copy,
  KeyRound,
  Link2,
  Plug,
  Wrench,
} from "lucide-react";
import { BrandLogo } from "@/components/brand-logo";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { API_BASE_URL, listConnectors, listMcpTokens } from "@/lib/api-client";

export default function McpOverviewPage() {
  const [copied, setCopied] = React.useState(false);
  const mcpUrl = `${API_BASE_URL}/mcp`;

  const tokensQuery = useQuery({
    queryKey: ["mcp-tokens"],
    queryFn: listMcpTokens,
  });
  const connectorsQuery = useQuery({
    queryKey: ["connectors"],
    queryFn: listConnectors,
    retry: false,
  });

  const activeTokensCount = (tokensQuery.data ?? []).filter(
    (t) => !t.revoked_at
  ).length;
  const connectorsCount = (connectorsQuery.data ?? []).length;

  async function copyUrl() {
    try {
      await navigator.clipboard.writeText(mcpUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard may be unavailable outside HTTPS / localhost.
    }
  }

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <div className="flex items-center gap-2">
          <Plug className="size-5 text-primary" />
          <h2 className="text-xl font-semibold tracking-tight">MCP</h2>
        </div>
        <p className="text-xs text-muted-foreground">
          Connect AI agents and external apps to your workspace.
        </p>
        <p className="text-xs text-muted-foreground">
          Claude or Cursor can use the connection URL below directly. They will
          open a browser sign-in (OAuth) the first time, so no token copy is
          needed.
        </p>
      </div>

      {/* Clean quick-connect agent cards */}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
        <Link
          href="/mcp/authorize?client=antigravity"
          className="group space-y-1.5 rounded-lg border border-border bg-card p-4 text-xs transition-colors hover:border-primary/50"
        >
          <div className="flex items-center justify-between font-medium text-foreground">
            <span className="flex items-center gap-2">
              <BrandLogo name="google" />
              Antigravity
            </span>
            <ArrowRight className="size-3.5 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
          </div>
          <p className="text-[11px] leading-relaxed text-muted-foreground">
            Review access and connect Antigravity in one step.
          </p>
        </Link>

        <Link
          href="/mcp/authorize?client=claude_code"
          className="group space-y-1.5 rounded-lg border border-border bg-card p-4 text-xs transition-colors hover:border-primary/50"
        >
          <div className="flex items-center justify-between font-medium text-foreground">
            <span className="flex items-center gap-2">
              <BrandLogo name="claude_code" />
              Claude Code
            </span>
            <ArrowRight className="size-3.5 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
          </div>
          <p className="text-[11px] leading-relaxed text-muted-foreground">
            Authorize Claude and copy the ready-to-run setup command.
          </p>
        </Link>

        <Link
          href="/mcp/authorize?client=google_gemini"
          className="group space-y-1.5 rounded-lg border border-border bg-card p-4 text-xs transition-colors hover:border-primary/50"
        >
          <div className="flex items-center justify-between font-medium text-foreground">
            <span className="flex items-center gap-2">
              <BrandLogo name="google_gemini" />
              Google Gemini / Custom
            </span>
            <ArrowRight className="size-3.5 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
          </div>
          <p className="text-[11px] leading-relaxed text-muted-foreground">
            Connect any compatible cloud agent with custom permissions.
          </p>
        </Link>
      </div>

      {/* Focused section cards */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <Card className="flex flex-col">
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center gap-1.5 text-xs">
              <KeyRound className="size-3.5" />
              Active Tokens
            </CardDescription>
            <CardTitle className="font-mono text-2xl tabular-nums">
              {activeTokensCount}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">
            Create or revoke access tokens anytime.
          </CardContent>
          <CardFooter className="mt-auto pt-3">
            <Button
              size="sm"
              variant="outline"
              className="w-full justify-between"
              nativeButton={false}
              render={<Link href="/settings/mcp/tokens" />}
            >
              Manage tokens
              <ArrowRight className="size-3.5" />
            </Button>
          </CardFooter>
        </Card>

        <Card className="flex flex-col">
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center gap-1.5 text-xs">
              <Wrench className="size-3.5" />
              Permissions
            </CardDescription>
            <CardTitle className="font-mono text-2xl tabular-nums">10</CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">
            See what connected agents can view or create.
          </CardContent>
          <CardFooter className="mt-auto pt-3">
            <Button
              size="sm"
              variant="outline"
              className="w-full justify-between"
              nativeButton={false}
              render={<Link href="/settings/mcp/tools" />}
            >
              View permissions
              <ArrowRight className="size-3.5" />
            </Button>
          </CardFooter>
        </Card>

        <Card className="flex flex-col">
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center gap-1.5 text-xs">
              <Link2 className="size-3.5" />
              Connected Apps
            </CardDescription>
            <CardTitle className="font-mono text-2xl tabular-nums">
              {connectorsCount}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">
            Manage external apps linked to your workspace.
          </CardContent>
          <CardFooter className="mt-auto pt-3">
            <Button
              size="sm"
              variant="outline"
              className="w-full justify-between"
              nativeButton={false}
              render={<Link href="/settings/connectors" />}
            >
              Manage apps
              <ArrowRight className="size-3.5" />
            </Button>
          </CardFooter>
        </Card>
      </div>

      {/* Minimal endpoint URL */}
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm font-medium">Connection URL</CardTitle>
          <CardDescription className="text-xs">
            Use this address when adding ModuIQ to an external agent.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="flex items-center gap-2">
            <Input value={mcpUrl} readOnly className="font-mono text-xs" />
            <Button size="sm" variant="outline" onClick={() => void copyUrl()}>
              {copied ? (
                <Check className="size-3.5" />
              ) : (
                <Copy className="size-3.5" />
              )}
              {copied ? "Copied" : "Copy"}
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
