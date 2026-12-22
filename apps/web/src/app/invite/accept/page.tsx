"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Loader2, LogIn, UserPlus } from "lucide-react";
import { BrandMark } from "@/components/brand-mark";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import { ME_QUERY_KEY } from "@/hooks/use-me";
import { acceptTeamInvite, ApiError } from "@/lib/api-client";
import {
  getHasSessionServerSnapshot,
  getHasSessionSnapshot,
  subscribeSession,
  updateSessionAccessToken,
} from "@/lib/auth-session";

function AcceptInviteContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();

  const initialToken = searchParams.get("token") ?? "";
  const [token, setToken] = React.useState(initialToken);
  const hasSession = React.useSyncExternalStore(
    subscribeSession,
    getHasSessionSnapshot,
    getHasSessionServerSnapshot
  );
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function handleAccept(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const result = await acceptTeamInvite(token.trim());
      updateSessionAccessToken(result.access_token, result.tenant_id);
      await queryClient.invalidateQueries({ queryKey: ME_QUERY_KEY });
      router.replace("/dashboard");
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        const nextUrl = token.trim()
          ? `/invite/accept?token=${encodeURIComponent(token.trim())}`
          : "/invite/accept";
        router.replace(`/login?next=${encodeURIComponent(nextUrl)}`);
        return;
      }
      setError(
        err instanceof ApiError
          ? err.message
          : "Unable to accept invitation. Ensure your email matches the invite."
      );
    } finally {
      setSubmitting(false);
    }
  }

  const loginReturnUrl = token.trim()
    ? `/login?next=${encodeURIComponent(`/invite/accept?token=${encodeURIComponent(token.trim())}`)}`
    : "/login?next=/invite/accept";

  return (
    <div className="relative flex min-h-dvh flex-col items-center justify-center bg-background px-4 py-12 text-foreground">
      <div className="absolute top-4 right-4 left-4 flex items-center justify-between">
        <Link
          href="/dashboard"
          className={buttonVariants({ variant: "ghost", size: "sm" })}
        >
          <ArrowLeft className="size-3.5" />
          App Shell
        </Link>
        <ThemeToggle />
      </div>

      <div className="w-full max-w-sm space-y-6">
        <div className="flex flex-col items-center space-y-2 text-center">
          <BrandMark className="size-8 rounded-lg" />
          <div className="space-y-1">
            <h1 className="text-lg font-semibold tracking-tight">
              Accept team invite
            </h1>
            <p className="text-xs text-muted-foreground">
              Join an existing ModuIQ workspace using your invitation token.
            </p>
          </div>
        </div>

        <Card className="border-border/80 shadow-xs">
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-sm font-medium">
              <UserPlus className="size-4 text-muted-foreground" />
              Invitation token
            </CardTitle>
            <CardDescription className="text-xs">
              Your signed-in email must match the email address that received
              this invitation.
            </CardDescription>
          </CardHeader>

          {hasSession === false ? (
            <CardContent className="space-y-4">
              <div className="rounded-md border border-border bg-muted/40 p-3 text-xs leading-relaxed text-muted-foreground">
                Sign in (or register and verify your email) first, then you will
                be brought straight back here to accept the invitation.
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="invite-token-preview" className="text-xs">
                  Token (preserved after sign-in)
                </Label>
                <Input
                  id="invite-token-preview"
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                  placeholder="Paste invitation token"
                />
              </div>
              <Link
                href={loginReturnUrl}
                className={buttonVariants({ className: "w-full" })}
              >
                <LogIn className="size-3.5" />
                Sign in to accept invite
              </Link>
            </CardContent>
          ) : (
            <form onSubmit={handleAccept}>
              <CardContent className="space-y-4">
                {error && (
                  <div
                    role="alert"
                    className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs leading-relaxed text-destructive"
                  >
                    {error}
                  </div>
                )}

                <div className="space-y-1.5">
                  <Label htmlFor="invite-token" className="text-xs">
                    Token
                  </Label>
                  <Input
                    id="invite-token"
                    type="text"
                    placeholder="Paste invitation token"
                    value={token}
                    onChange={(e) => setToken(e.target.value)}
                    required
                  />
                </div>
                <Button
                  type="submit"
                  className="w-full"
                  disabled={submitting || hasSession === null}
                >
                  {submitting && <Loader2 className="size-3.5 animate-spin" />}
                  Join workspace
                </Button>
              </CardContent>
            </form>
          )}

          <Separator />
          <CardFooter className="flex items-center justify-between py-3 text-[11px] text-muted-foreground">
            <span>Routed via `POST /invitations/accept`</span>
            <Link
              href="/onboarding"
              className="underline-offset-4 hover:text-foreground hover:underline"
            >
              Create new workspace
            </Link>
          </CardFooter>
        </Card>
      </div>
    </div>
  );
}

export default function AcceptInvitePage() {
  return (
    <React.Suspense
      fallback={
        <div className="flex min-h-dvh items-center justify-center bg-background text-sm text-muted-foreground">
          Loading invitation…
        </div>
      }
    >
      <AcceptInviteContent />
    </React.Suspense>
  );
}
