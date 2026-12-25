"use client";

import * as React from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  ArrowLeft,
  Check,
  Copy,
  KeyRound,
  Loader2,
  Mail,
  ShieldCheck,
} from "lucide-react";
import { BrandMark } from "@/components/brand-mark";
import { ThemeToggle } from "@/components/theme-toggle";
import { Badge } from "@/components/ui/badge";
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
import {
  ApiError,
  requestPasswordReset,
  resetPassword,
} from "@/lib/api-client";

type ResetMode = "request" | "reset";

function ResetPasswordContent() {
  const searchParams = useSearchParams();
  const initialToken = searchParams.get("token") ?? "";

  const [mode, setMode] = React.useState<ResetMode>(
    initialToken ? "reset" : "request"
  );
  const [email, setEmail] = React.useState("");
  const [token, setToken] = React.useState(initialToken);
  const [newPassword, setNewPassword] = React.useState("");
  const [confirmPassword, setConfirmPassword] = React.useState("");
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [success, setSuccess] = React.useState<string | null>(null);
  const [devResetToken, setDevResetToken] = React.useState<string | null>(null);
  const [copiedToken, setCopiedToken] = React.useState(false);
  const [done, setDone] = React.useState(false);

  function switchMode(next: ResetMode) {
    setMode(next);
    setError(null);
    setSuccess(null);
    setDone(false);
  }

  async function handleRequest(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setSuccess(null);
    setDevResetToken(null);
    setSubmitting(true);
    try {
      const res = await requestPasswordReset(email.trim());
      setSuccess(
        "If an account exists for that email, a password reset link has been sent."
      );
      if (res.dev_reset_token) {
        setDevResetToken(res.dev_reset_token);
      }
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Unable to request a password reset. Please try again."
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function handleReset(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setSuccess(null);
    if (newPassword.length < 12) {
      setError("Password must be at least 12 characters long.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("Passwords do not match.");
      return;
    }
    setSubmitting(true);
    try {
      await resetPassword({ token: token.trim(), new_password: newPassword });
      setDone(true);
      setSuccess("Password updated. You can now sign in.");
      setNewPassword("");
      setConfirmPassword("");
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Unable to reset your password. Please try again."
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function copyDevToken() {
    if (!devResetToken) return;
    try {
      await navigator.clipboard.writeText(devResetToken);
      setCopiedToken(true);
      setTimeout(() => setCopiedToken(false), 1800);
    } catch {
      // Clipboard unavailable in restricted contexts.
    }
  }

  return (
    <div className="relative flex min-h-dvh flex-col items-center justify-center bg-background px-4 py-12 text-foreground">
      <div className="absolute top-4 right-4 left-4 flex items-center justify-between">
        <Link
          href="/login"
          className={buttonVariants({ variant: "ghost", size: "sm" })}
        >
          <ArrowLeft className="size-3.5" />
          Back to sign in
        </Link>
        <ThemeToggle />
      </div>

      <div className="w-full max-w-sm space-y-6">
        <div className="flex flex-col items-center space-y-2 text-center">
          <BrandMark className="size-8 rounded-lg" />
          <div className="space-y-1">
            <h1 className="text-lg font-semibold tracking-tight">
              Reset your password
            </h1>
            <p className="text-xs text-muted-foreground">
              Request a reset link or enter a reset token.
            </p>
          </div>
        </div>

        <Card className="border-border/80 shadow-xs">
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-sm font-medium">
              {mode === "request" ? (
                <Mail className="size-4 text-muted-foreground" />
              ) : (
                <KeyRound className="size-4 text-muted-foreground" />
              )}
              {mode === "request" ? "Send reset link" : "Choose a new password"}
            </CardTitle>
            <CardDescription className="text-xs">
              {mode === "request"
                ? "We will email a reset link if the account exists."
                : "Use the link from your email or paste the reset token."}
            </CardDescription>
          </CardHeader>

          <CardContent className="space-y-4">
            {error && (
              <div
                role="alert"
                className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs leading-relaxed text-destructive"
              >
                {error}
              </div>
            )}

            {success && (
              <div className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs leading-relaxed text-emerald-700 dark:text-emerald-300">
                {success}
              </div>
            )}

            {done ? (
              <Link
                href="/login"
                className={buttonVariants({ className: "w-full" })}
              >
                Sign in with your new password
              </Link>
            ) : mode === "request" ? (
              <>
                <form onSubmit={handleRequest} className="space-y-3.5">
                  <div className="space-y-1.5">
                    <Label htmlFor="reset-email" className="text-xs">
                      Work email
                    </Label>
                    <Input
                      id="reset-email"
                      type="email"
                      placeholder="name@company.ae"
                      autoComplete="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      required
                    />
                  </div>
                  <Button
                    type="submit"
                    className="w-full"
                    disabled={submitting}
                  >
                    {submitting && (
                      <Loader2 className="size-3.5 animate-spin" />
                    )}
                    Send reset link
                  </Button>
                </form>

                {devResetToken && (
                  <div className="space-y-2 rounded-md border border-border bg-muted/40 p-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-medium text-foreground">
                        Dev reset token
                      </span>
                      <Badge
                        variant="secondary"
                        className="h-4 px-1.5 text-[10px] font-normal"
                      >
                        dev only
                      </Badge>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <code className="flex-1 truncate rounded border border-border bg-background px-2 py-1 font-mono text-[11px] text-foreground">
                        {devResetToken}
                      </code>
                      <Button
                        type="button"
                        variant="outline"
                        size="icon-sm"
                        onClick={copyDevToken}
                        aria-label="Copy reset token"
                      >
                        {copiedToken ? (
                          <Check className="size-3.5 text-emerald-500" />
                        ) : (
                          <Copy className="size-3.5" />
                        )}
                      </Button>
                    </div>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      className="w-full"
                      onClick={() => {
                        setToken(devResetToken);
                        setSuccess(null);
                        setMode("reset");
                      }}
                    >
                      Use this token
                    </Button>
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => switchMode("reset")}
                  className="w-full text-center text-[11px] text-muted-foreground underline-offset-4 transition-colors hover:text-foreground hover:underline"
                >
                  Already have a reset token?
                </button>
              </>
            ) : (
              <>
                <form onSubmit={handleReset} className="space-y-3.5">
                  <div className="space-y-1.5">
                    <Label htmlFor="reset-token" className="text-xs">
                      Reset token
                    </Label>
                    <Input
                      id="reset-token"
                      type="text"
                      placeholder="Paste reset token"
                      value={token}
                      onChange={(e) => setToken(e.target.value)}
                      required
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="reset-new-password" className="text-xs">
                      New password
                    </Label>
                    <Input
                      id="reset-new-password"
                      type="password"
                      placeholder="At least 12 characters"
                      autoComplete="new-password"
                      minLength={12}
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      required
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="reset-confirm-password" className="text-xs">
                      Confirm new password
                    </Label>
                    <Input
                      id="reset-confirm-password"
                      type="password"
                      placeholder="Repeat new password"
                      autoComplete="new-password"
                      minLength={12}
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      required
                    />
                  </div>
                  <Button
                    type="submit"
                    className="w-full"
                    disabled={submitting}
                  >
                    {submitting && (
                      <Loader2 className="size-3.5 animate-spin" />
                    )}
                    Update password
                  </Button>
                </form>

                <button
                  type="button"
                  onClick={() => switchMode("request")}
                  className="w-full text-center text-[11px] text-muted-foreground underline-offset-4 transition-colors hover:text-foreground hover:underline"
                >
                  Request a new reset link
                </button>
              </>
            )}
          </CardContent>

          <CardFooter className="flex items-center justify-between gap-3 py-3 text-[11px] text-muted-foreground">
            <span className="flex items-center gap-1.5">
              <ShieldCheck className="size-3.5 shrink-0" />
              Secure reset via ModuIQ API
            </span>
            <Link
              href="/login"
              className="shrink-0 text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
            >
              Sign in
            </Link>
          </CardFooter>
        </Card>
      </div>
    </div>
  );
}

export default function ResetPasswordPage() {
  return (
    <React.Suspense
      fallback={
        <div className="flex min-h-dvh items-center justify-center bg-background text-sm text-muted-foreground">
          Loading password reset…
        </div>
      }
    >
      <ResetPasswordContent />
    </React.Suspense>
  );
}
