"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  Check,
  Copy,
  Loader2,
  MailCheck,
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
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ME_QUERY_KEY } from "@/hooks/use-me";
import {
  ApiError,
  loginAccount,
  registerAccount,
  verifyEmailToken,
} from "@/lib/api-client";
import { getSafeNextPath } from "@/lib/auth-session";

type AuthTab = "signin" | "register" | "verify";

function LoginContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();

  const nextPath = getSafeNextPath(searchParams.get("next"));

  const [tab, setTab] = React.useState<AuthTab>("signin");
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [success, setSuccess] = React.useState<string | null>(null);

  // Sign in fields
  const [signinEmail, setSigninEmail] = React.useState("");
  const [signinPassword, setSigninPassword] = React.useState("");

  // Register fields
  const [regName, setRegName] = React.useState("");
  const [regEmail, setRegEmail] = React.useState("");
  const [regPassword, setRegPassword] = React.useState("");
  const [devVerifyToken, setDevVerifyToken] = React.useState<string | null>(
    null
  );
  const [copiedToken, setCopiedToken] = React.useState(false);

  // Verify email field
  const [verifyToken, setVerifyToken] = React.useState("");
  const verifyTokenParam = searchParams.get("verify_token");

  React.useEffect(() => {
    if (!verifyTokenParam) return;
    setVerifyToken(verifyTokenParam);
    setTab("verify");
  }, [verifyTokenParam]);

  function switchTab(next: AuthTab) {
    setTab(next);
    setError(null);
    setSuccess(null);
  }

  async function handleSignIn(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setSuccess(null);
    setSubmitting(true);
    try {
      const auth = await loginAccount({
        email: signinEmail.trim(),
        password: signinPassword,
      });
      await queryClient.invalidateQueries({ queryKey: ME_QUERY_KEY });

      if (nextPath) {
        router.replace(nextPath);
      } else if (auth.active_tenant_id) {
        router.replace("/dashboard");
      } else {
        router.replace("/onboarding");
      }
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Unable to sign in. Please check that apps/api is running."
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function handleRegister(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setSuccess(null);
    setDevVerifyToken(null);
    setSubmitting(true);
    try {
      const res = await registerAccount({
        full_name: regName.trim(),
        email: regEmail.trim(),
        password: regPassword,
      });
      setSigninEmail(regEmail.trim());
      if (res.dev_verification_token) {
        setDevVerifyToken(res.dev_verification_token);
        setVerifyToken(res.dev_verification_token);
        setSuccess(
          "Account created. Verify your email using the dev token below, then sign in."
        );
      } else {
        setSuccess(
          "Account created. Check your inbox for a verification token to continue."
        );
      }
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Unable to create account. Please try again."
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function handleVerify(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setSuccess(null);
    setSubmitting(true);
    try {
      await verifyEmailToken(verifyToken.trim());
      setDevVerifyToken(null);
      setTab("signin");
      setSuccess("Email verified successfully. You can now sign in.");
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Invalid or expired verification token."
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function copyDevToken() {
    if (!devVerifyToken) return;
    try {
      await navigator.clipboard.writeText(devVerifyToken);
      setCopiedToken(true);
      setTimeout(() => setCopiedToken(false), 1800);
    } catch {
      // Clipboard unavailable in restricted contexts.
    }
  }

  return (
    <div className="relative flex min-h-dvh flex-col items-center justify-center bg-background px-4 py-10 text-foreground">
      <div className="absolute top-4 right-4 left-4 flex items-center justify-between sm:right-6 sm:left-6">
        <Link
          href="/dashboard"
          className={`${buttonVariants({ variant: "ghost", size: "sm" })} h-8 rounded-lg text-xs`}
        >
          <ArrowLeft className="size-3.5" />
          App Shell
        </Link>
        <ThemeToggle />
      </div>

      <div className="w-full max-w-sm space-y-5">
        <div className="flex flex-col items-center space-y-2.5 text-center">
          <BrandMark className="size-9 rounded-lg" />
          <div className="space-y-1">
            <h1 className="text-xl font-semibold tracking-tight">
              Sign in to ModuIQ
            </h1>
            <p className="text-xs text-muted-foreground">
              One workspace sign-in for Owners, Admins, and Staff.
            </p>
          </div>
        </div>

        <Card className="overflow-hidden border-border shadow-sm">
          <Tabs
            value={tab}
            onValueChange={(value) => switchTab(value as AuthTab)}
          >
            <CardHeader className="space-y-2.5 border-b border-border/70 px-5 pt-5 pb-3.5">
              <TabsList className="grid h-9 w-full grid-cols-2 rounded-lg p-1">
                <TabsTrigger value="signin" className="h-7 rounded-md text-xs">
                  Login
                </TabsTrigger>
                <TabsTrigger value="register" className="h-7 rounded-md text-xs">
                  Sign up · Create Org
                </TabsTrigger>
              </TabsList>
              <div className="text-center">
                <button
                  type="button"
                  onClick={() => switchTab("verify")}
                  className="text-xs text-muted-foreground underline-offset-4 transition-colors hover:text-foreground hover:underline"
                >
                  Have a verification token? Verify email
                </button>
              </div>
            </CardHeader>

            <CardContent className="space-y-4 p-5">
              {error && (
                <div
                  role="alert"
                  className="rounded-lg border border-destructive/40 bg-destructive/10 px-3.5 py-2.5 text-xs leading-relaxed text-destructive"
                >
                  {error}
                </div>
              )}

              {success && (
                <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5 text-xs leading-relaxed text-emerald-700 dark:text-emerald-300">
                  {success}
                </div>
              )}

              {devVerifyToken && tab === "register" && (
                <div className="space-y-2 rounded-lg border border-border bg-muted/40 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-foreground">
                      Dev verification token
                    </span>
                    <Badge
                      variant="secondary"
                      className="h-5 px-1.5 text-[11px] font-normal"
                    >
                      dev only
                    </Badge>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <code className="flex-1 truncate rounded-md border border-border bg-background px-2 py-1 font-mono text-[11px] text-foreground">
                      {devVerifyToken}
                    </code>
                    <Button
                      type="button"
                      variant="outline"
                      size="icon-sm"
                      className="rounded-lg"
                      onClick={copyDevToken}
                      aria-label="Copy verification token"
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
                    className="h-8 w-full rounded-lg text-xs"
                    onClick={() => switchTab("verify")}
                  >
                    Verify email now →
                  </Button>
                </div>
              )}

              <TabsContent value="signin" className="mt-0 space-y-4">
                <form onSubmit={handleSignIn} className="space-y-3.5">
                  <div className="space-y-1.5">
                    <Label htmlFor="signin-email" className="text-xs font-medium">
                      Work email
                    </Label>
                    <Input
                      id="signin-email"
                      type="email"
                      placeholder="name@company.ae"
                      autoComplete="email"
                      className="h-9 rounded-lg"
                      value={signinEmail}
                      onChange={(e) => setSigninEmail(e.target.value)}
                      required
                    />
                  </div>
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <Label htmlFor="signin-password" className="text-xs font-medium">
                        Password
                      </Label>
                      <Link
                        href="/reset-password"
                        className="text-xs text-muted-foreground transition-colors hover:text-foreground"
                      >
                        Forgot password?
                      </Link>
                    </div>
                    <Input
                      id="signin-password"
                      type="password"
                      placeholder="••••••••••••"
                      autoComplete="current-password"
                      className="h-9 rounded-lg"
                      value={signinPassword}
                      onChange={(e) => setSigninPassword(e.target.value)}
                      required
                    />
                  </div>
                  <Button
                    type="submit"
                    className="h-9 w-full rounded-lg text-xs font-medium"
                    disabled={submitting}
                  >
                    {submitting && (
                      <Loader2 className="size-3.5 animate-spin" />
                    )}
                    Continue
                  </Button>
                </form>
              </TabsContent>

              <TabsContent value="register" className="mt-0 space-y-4">
                <form onSubmit={handleRegister} className="space-y-3.5">
                  <div className="space-y-1.5">
                    <Label htmlFor="reg-name" className="text-xs font-medium">
                      Full name
                    </Label>
                    <Input
                      id="reg-name"
                      type="text"
                      placeholder="Amina Al-Mansoor"
                      autoComplete="name"
                      className="h-9 rounded-lg"
                      value={regName}
                      onChange={(e) => setRegName(e.target.value)}
                      required
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="reg-email" className="text-xs font-medium">
                      Work email
                    </Label>
                    <Input
                      id="reg-email"
                      type="email"
                      placeholder="name@company.ae"
                      autoComplete="email"
                      className="h-9 rounded-lg"
                      value={regEmail}
                      onChange={(e) => setRegEmail(e.target.value)}
                      required
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="reg-password" className="text-xs font-medium">
                      Password
                    </Label>
                    <Input
                      id="reg-password"
                      type="password"
                      placeholder="At least 12 characters"
                      autoComplete="new-password"
                      minLength={12}
                      className="h-9 rounded-lg"
                      value={regPassword}
                      onChange={(e) => setRegPassword(e.target.value)}
                      required
                    />
                  </div>
                  <Button
                    type="submit"
                    className="h-9 w-full rounded-lg text-xs font-medium"
                    disabled={submitting}
                  >
                    {submitting && (
                      <Loader2 className="size-3.5 animate-spin" />
                    )}
                    Create account &amp; choose sector
                  </Button>
                </form>
              </TabsContent>

              <TabsContent value="verify" className="mt-0 space-y-4">
                <form onSubmit={handleVerify} className="space-y-3.5">
                  <div className="flex items-start gap-2.5 rounded-lg border border-border bg-muted/30 p-3 text-xs text-muted-foreground">
                    <MailCheck className="mt-0.5 size-4 shrink-0 text-foreground" />
                    <p className="leading-relaxed">
                      Enter the verification token issued after registration to
                      activate your account for workspace onboarding.
                    </p>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="verify-token" className="text-xs font-medium">
                      Verification token
                    </Label>
                    <Input
                      id="verify-token"
                      type="text"
                      placeholder="Paste verification token"
                      className="h-9 rounded-lg"
                      value={verifyToken}
                      onChange={(e) => setVerifyToken(e.target.value)}
                      required
                    />
                  </div>
                  <Button
                    type="submit"
                    className="h-9 w-full rounded-lg text-xs font-medium"
                    disabled={submitting}
                  >
                    {submitting && (
                      <Loader2 className="size-3.5 animate-spin" />
                    )}
                    Verify email
                  </Button>
                </form>
              </TabsContent>
            </CardContent>

            <CardFooter className="flex items-center justify-between gap-3 border-t border-border bg-muted/20 px-5 py-3 text-xs text-muted-foreground">
              <span className="flex items-center gap-1.5">
                <ShieldCheck className="size-3.5 shrink-0" />
                Connected to ModuIQ API
              </span>
              <Link
                href="/invite/accept"
                className="shrink-0 text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
              >
                Have an invite?
              </Link>
            </CardFooter>
          </Tabs>
        </Card>

        <CardDescription className="text-center text-xs">
          Secure session authentication with automatic token refresh.
        </CardDescription>
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <React.Suspense
      fallback={
        <div className="flex min-h-dvh items-center justify-center bg-background text-sm text-muted-foreground">
          Loading sign-in…
        </div>
      }
    >
      <LoginContent />
    </React.Suspense>
  );
}
