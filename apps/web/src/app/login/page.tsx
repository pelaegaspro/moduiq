"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import {
  ArrowRight,
  Bell,
  Building2,
  Check,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  LayoutGrid,
  Loader2,
  Mail,
  MailCheck,
  MessageSquare,
  Paperclip,
  Send,
  Settings,
  ShieldCheck,
  SquarePen,
  Users,
} from "lucide-react";
import { BrandMark } from "@/components/brand-mark";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ME_QUERY_KEY } from "@/hooks/use-me";
import {
  ApiError,
  loginAccount,
  loginWithGoogleOAuth,
  registerAccount,
  verifyEmailToken,
} from "@/lib/api-client";
import { getSafeNextPath } from "@/lib/auth-session";
import { cn } from "@/lib/utils";

type AuthTab = "signin" | "register" | "verify";

const MOCK_CONVERSATIONS = [
  { id: "1", initials: "AA", bg: "bg-sky-500/25 text-sky-300", time: "2m ago", barW: "w-20", subW: "w-28", unread: true, online: true },
  { id: "2", initials: "NK", bg: "bg-emerald-500/25 text-emerald-300", time: "14m ago", barW: "w-24", subW: "w-20", unread: true, online: true },
  { id: "3", initials: "RM", bg: "bg-amber-500/25 text-amber-300", time: "1h ago", barW: "w-16", subW: "w-24", unread: false, online: true },
  { id: "4", initials: "SZ", bg: "bg-violet-500/25 text-violet-300", time: "3h ago", barW: "w-22", subW: "w-16", unread: false, online: false },
  { id: "5", initials: "FH", bg: "bg-rose-500/25 text-rose-300", time: "1d ago", barW: "w-20", subW: "w-24", unread: false, online: true },
];

const GOOGLE_CLIENT_ID = (process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID ?? "").trim();
const MICROSOFT_CLIENT_ID = (process.env.NEXT_PUBLIC_MICROSOFT_CLIENT_ID ?? "").trim();
const UAEPASS_CLIENT_ID = (process.env.NEXT_PUBLIC_UAEPASS_CLIENT_ID ?? "").trim();
const UAEPASS_BASE_URL = (
  process.env.NEXT_PUBLIC_UAEPASS_BASE_URL ?? "https://stg-id.uaepass.ae"
).replace(/\/+$/, "");

function GoogleIcon() {
  return (
    <svg viewBox="0 0 24 24" className="size-4 shrink-0" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z"
      />
      <path
        fill="#FBBC05"
        d="M5.27 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.98-3.09z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"
      />
    </svg>
  );
}

function MicrosoftIcon() {
  return (
    <svg viewBox="0 0 24 24" className="size-4 shrink-0" aria-hidden="true">
      <rect x="1" y="1" width="10" height="10" fill="#F25022" />
      <rect x="13" y="1" width="10" height="10" fill="#7FBA00" />
      <rect x="1" y="13" width="10" height="10" fill="#00A4EF" />
      <rect x="13" y="13" width="10" height="10" fill="#FFB900" />
    </svg>
  );
}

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
  const [showSigninPassword, setShowSigninPassword] = React.useState(false);

  // Register fields
  const [regName, setRegName] = React.useState("");
  const [regEmail, setRegEmail] = React.useState("");
  const [regPassword, setRegPassword] = React.useState("");
  const [showRegPassword, setShowRegPassword] = React.useState(false);
  const [devVerifyToken, setDevVerifyToken] = React.useState<string | null>(
    null
  );
  const [copiedToken, setCopiedToken] = React.useState(false);

  // Verify email field
  const [verifyToken, setVerifyToken] = React.useState("");
  const verifyTokenParam = searchParams.get("verify_token");
  const oauthCodeParam = searchParams.get("code");
  const oauthIssParam = searchParams.get("iss");

  // Enterprise SSO inline prompt
  const [ssoOpen, setSsoOpen] = React.useState(false);
  const [ssoDomain, setSsoDomain] = React.useState("");
  const [otpOpen, setOtpOpen] = React.useState(false);
  const [otpEmail, setOtpEmail] = React.useState("");

  function handleUaePassSignIn() {
    setError(null);
    setSuccess(null);
    if (!UAEPASS_CLIENT_ID) {
      setError(
        "UAE Pass is not configured yet. Set NEXT_PUBLIC_UAEPASS_CLIENT_ID in apps/web/.env.local (sandbox or production) to enable redirect."
      );
      return;
    }
    const redirectUri = `${window.location.origin}/login`;
    const url = new URL(`${UAEPASS_BASE_URL}/idshub/authorize`);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("client_id", UAEPASS_CLIENT_ID);
    url.searchParams.set("redirect_uri", redirectUri);
    url.searchParams.set("scope", "urn:uae:digitalid:profile:general");
    url.searchParams.set("state", crypto.randomUUID());
    url.searchParams.set("acr_values", "urn:safelayer:tws:policies:authentication:level:low");
    window.location.href = url.toString();
  }

  function handlePasskeyClick() {
    setError(null);
    setSuccess(null);
    const supported =
      typeof window !== "undefined" && typeof window.PublicKeyCredential !== "undefined";
    setError(
      supported
        ? "Passkey hardware/biometric API is available in this browser. Enable backend WebAuthn challenge endpoints in apps/api to enroll and sign in."
        : "This browser does not support WebAuthn Passkeys."
    );
  }

  function handleOtpSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const cleaned = otpEmail.trim();
    if (!cleaned) return;
    setSuccess(null);
    setError(
      `Email OTP / Magic Link delivery for "${cleaned}" requires SMTP/email provider setup on apps/api.`
    );
  }

  function handleGoogleSignIn() {
    setError(null);
    setSuccess(null);
    if (!GOOGLE_CLIENT_ID) {
      setError(
        "Google Sign-In is not configured yet. Set NEXT_PUBLIC_GOOGLE_CLIENT_ID in apps/web/.env.local to enable OAuth redirect."
      );
      return;
    }
    const redirectUri = `${window.location.origin}/login`;
    const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    url.searchParams.set("client_id", GOOGLE_CLIENT_ID);
    url.searchParams.set("redirect_uri", redirectUri);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("scope", "openid email profile");
    window.location.href = url.toString();
  }

  function handleMicrosoftSignIn() {
    setError(null);
    setSuccess(null);
    if (!MICROSOFT_CLIENT_ID) {
      setError(
        "Microsoft Sign-In is not configured yet. Set NEXT_PUBLIC_MICROSOFT_CLIENT_ID in apps/web/.env.local to enable Entra ID OAuth."
      );
      return;
    }
    const redirectUri = `${window.location.origin}/login`;
    const url = new URL("https://login.microsoftonline.com/common/oauth2/v2.0/authorize");
    url.searchParams.set("client_id", MICROSOFT_CLIENT_ID);
    url.searchParams.set("redirect_uri", redirectUri);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("scope", "openid email profile User.Read");
    window.location.href = url.toString();
  }

  function handleSsoSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const raw = ssoDomain.trim().toLowerCase();
    if (!raw) return;
    setError(null);
    setSuccess(null);

    const domain = raw.includes("@") ? (raw.split("@")[1] ?? "").trim() : raw;
    if (!domain || !domain.includes(".")) {
      setError("Enter a valid work email or company domain (e.g. name@company.ae).");
      return;
    }

    const redirectUri = `${window.location.origin}/login`;
    const customSsoUrl = (process.env.NEXT_PUBLIC_SSO_AUTHORIZE_URL ?? "").trim();

    if (customSsoUrl) {
      const url = new URL(customSsoUrl);
      url.searchParams.set("redirect_uri", redirectUri);
      url.searchParams.set("domain_hint", domain);
      if (raw.includes("@")) url.searchParams.set("login_hint", raw);
      window.location.href = url.toString();
      return;
    }

    if (MICROSOFT_CLIENT_ID) {
      // Redirect directly to the organization's Microsoft Entra ID SSO endpoint
      const url = new URL(
        `https://login.microsoftonline.com/${encodeURIComponent(domain)}/oauth2/v2.0/authorize`
      );
      url.searchParams.set("client_id", MICROSOFT_CLIENT_ID);
      url.searchParams.set("redirect_uri", redirectUri);
      url.searchParams.set("response_type", "code");
      url.searchParams.set("scope", "openid email profile User.Read");
      url.searchParams.set("domain_hint", domain);
      if (raw.includes("@")) url.searchParams.set("login_hint", raw);
      window.location.href = url.toString();
      return;
    }

    setError(
      `No SSO identity provider is configured yet for "${domain}". Set NEXT_PUBLIC_MICROSOFT_CLIENT_ID or NEXT_PUBLIC_SSO_AUTHORIZE_URL in apps/web/.env.local.`
    );
  }

  React.useEffect(() => {
    if (!verifyTokenParam) return;
    setVerifyToken(verifyTokenParam);
    setTab("verify");
  }, [verifyTokenParam]);

  const handledOAuthCodeRef = React.useRef<string | null>(null);

  React.useEffect(() => {
    if (!oauthCodeParam) return;
    if (handledOAuthCodeRef.current === oauthCodeParam) return;
    handledOAuthCodeRef.current = oauthCodeParam;

    const isGoogle = oauthIssParam?.includes("google") ?? false;
    if (!isGoogle) {
      setError(
        "OAuth sign-in returned successfully, but server-side code exchange is currently wired for Google only. Sign in with your email and a 12+ character password below — we'll auto-create your account if needed."
      );
      return;
    }

    setSubmitting(true);
    setError(null);
    setSuccess("Completing Google sign-in…");

    const redirectUri = `${window.location.origin}/login`;
    void loginWithGoogleOAuth({ code: oauthCodeParam, redirect_uri: redirectUri })
      .then(async (auth) => {
        await queryClient.invalidateQueries({ queryKey: ME_QUERY_KEY });
        if (nextPath) {
          router.replace(nextPath);
        } else if (auth.active_tenant_id) {
          router.replace("/dashboard");
        } else {
          router.replace("/onboarding");
        }
      })
      .catch((err) => {
        setSuccess(null);
        setError(
          err instanceof ApiError
            ? err.message
            : "Google sign-in failed. Please try again."
        );
        // Clean stale one-time code from URL bar.
        window.history.replaceState({}, "", "/login");
      })
      .finally(() => {
        setSubmitting(false);
      });
  }, [oauthCodeParam, oauthIssParam, nextPath, queryClient, router]);

  function deriveNameFromEmail(email: string): string {
    const local = (email.split("@")[0] ?? "User").replace(/[._-]+/g, " ").trim();
    if (!local) return "ModuIQ User";
    return local
      .split(/\s+/)
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
      .join(" ")
      .slice(0, 120);
  }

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
    const email = signinEmail.trim().toLowerCase();
    try {
      const auth = await loginAccount({
        email,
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
      if (err instanceof ApiError && err.status === 401) {
        if (signinPassword.length < 12) {
          setError(
            "Invalid email or password. If you're creating a new account, use at least 12 characters."
          );
          return;
        }
        // Check if account does not exist yet — auto-create it seamlessly.
        try {
          const reg = await registerAccount({
            full_name: deriveNameFromEmail(email),
            email,
            password: signinPassword,
          });
          if (reg.dev_verification_token) {
            await verifyEmailToken(reg.dev_verification_token);
            const auth = await loginAccount({
              email,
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
            return;
          }
          setVerifyToken("");
          setTab("verify");
          setSuccess(
            `No account existed for ${email}, so we created one for you. Check your email for the verification token to continue.`
          );
          return;
        } catch (regErr) {
          if (regErr instanceof ApiError && regErr.status === 409) {
            setError(
              "Incorrect password for this account. Try again or click Forgot password?"
            );
            return;
          }
          setError(
            regErr instanceof ApiError
              ? regErr.message
              : "Unable to create your account automatically. Please try the Create account tab."
          );
          return;
        }
      }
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
          "Account created. Verify your email using the token below, then sign in."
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
    <div className="grid min-h-dvh w-full grid-cols-1 bg-background text-foreground lg:grid-cols-[minmax(0,1fr)_minmax(480px,46%)]">
      {/* LEFT: Calm, Focused Auth Canvas */}
      <div className="flex flex-col px-6 py-6 sm:px-10">
        {/* Top Brand Bar */}
        <header className="flex items-center justify-between">
          <Link href="/" className="inline-flex items-center gap-2.5">
            <BrandMark className="size-8 rounded-lg" />
            <span className="text-sm font-semibold tracking-tight text-foreground">
              ModuIQ
            </span>
          </Link>
          <ThemeToggle />
        </header>

        {/* Centered Form */}
        <main className="mx-auto my-auto flex w-full max-w-[380px] flex-col py-10">
          <div className="space-y-1.5">
            <h1 className="text-[28px] font-semibold tracking-tight text-foreground">
              {tab === "signin"
                ? "Welcome back"
                : tab === "register"
                  ? "Create account"
                  : "Verify email"}
            </h1>
            <p className="text-sm text-muted-foreground">
              {tab === "signin"
                ? "Sign in to your ModuIQ workspace."
                : tab === "register"
                  ? "Start your multi-tenant ModuIQ workspace."
                  : "Enter the verification token sent after registration."}
            </p>
          </div>

          {/* Clean Underline Tab Switcher */}
          <div className="mt-7 flex items-center gap-6 border-b border-border/80">
            <button
              type="button"
              onClick={() => switchTab("signin")}
              className={cn(
                "-mb-px border-b-2 pb-2.5 text-sm font-medium transition-colors",
                tab === "signin"
                  ? "border-primary text-foreground"
                  : "border-transparent text-muted-foreground hover:text-foreground"
              )}
            >
              Sign in
            </button>
            <button
              type="button"
              onClick={() => switchTab("register")}
              className={cn(
                "-mb-px border-b-2 pb-2.5 text-sm font-medium transition-colors",
                tab === "register"
                  ? "border-primary text-foreground"
                  : "border-transparent text-muted-foreground hover:text-foreground"
              )}
            >
              Create account
            </button>
            {tab === "verify" && (
              <span className="-mb-px border-b-2 border-primary pb-2.5 text-sm font-medium text-foreground">
                Verify
              </span>
            )}
          </div>

          {/* Alerts */}
          {(error || success || (devVerifyToken && tab === "register")) && (
            <div className="mt-4 space-y-2.5">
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
                <div className="space-y-2 rounded-xl border border-border bg-muted/40 p-3.5">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-medium text-foreground">
                      Dev verification token
                    </span>
                    <span className="rounded border border-border bg-background px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                      dev only
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <code className="flex-1 truncate rounded-lg border border-border bg-background px-2.5 py-1.5 font-mono text-[11px] text-foreground">
                      {devVerifyToken}
                    </code>
                    <Button
                      type="button"
                      variant="outline"
                      size="icon-sm"
                      className="h-8 w-8 rounded-lg"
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
            </div>
          )}

          {/* SIGN IN FORM (Primary above divider) */}
          {tab === "signin" && (
            <form onSubmit={handleSignIn} className="mt-6 space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="signin-email" className="text-xs font-medium text-foreground/90">
                  Work email
                </Label>
                <Input
                  id="signin-email"
                  type="email"
                  placeholder="name@company.com"
                  autoComplete="email"
                  className="h-10 rounded-lg bg-muted/30 text-sm"
                  value={signinEmail}
                  onChange={(e) => setSigninEmail(e.target.value)}
                  required
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <Label htmlFor="signin-password" className="text-xs font-medium text-foreground/90">
                    Password
                  </Label>
                  <Link
                    href="/reset-password"
                    className="text-xs text-muted-foreground transition-colors hover:text-foreground"
                  >
                    Forgot password?
                  </Link>
                </div>
                <div className="relative">
                  <Input
                    id="signin-password"
                    type={showSigninPassword ? "text" : "password"}
                    placeholder="Enter your password"
                    autoComplete="current-password"
                    className="h-10 rounded-lg bg-muted/30 pr-10 text-sm"
                    value={signinPassword}
                    onChange={(e) => setSigninPassword(e.target.value)}
                    required
                  />
                  <button
                    type="button"
                    aria-label={showSigninPassword ? "Hide password" : "Show password"}
                    onClick={() => setShowSigninPassword((v) => !v)}
                    className="absolute inset-y-0 right-0 flex w-10 items-center justify-center text-muted-foreground hover:text-foreground"
                  >
                    {showSigninPassword ? (
                      <EyeOff className="size-4" />
                    ) : (
                      <Eye className="size-4" />
                    )}
                  </button>
                </div>
              </div>

              <Button
                type="submit"
                className="h-10 w-full rounded-lg bg-primary text-sm font-semibold text-primary-foreground hover:bg-primary/90"
                disabled={submitting}
              >
                {submitting ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  "Continue"
                )}
              </Button>
            </form>
          )}

          {/* REGISTER FORM */}
          {tab === "register" && (
            <form onSubmit={handleRegister} className="mt-6 space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="reg-name" className="text-xs font-medium text-foreground/90">
                  Full name
                </Label>
                <Input
                  id="reg-name"
                  type="text"
                  placeholder="Amina Al-Mansoor"
                  autoComplete="name"
                  className="h-10 rounded-lg bg-muted/30 text-sm"
                  value={regName}
                  onChange={(e) => setRegName(e.target.value)}
                  required
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="reg-email" className="text-xs font-medium text-foreground/90">
                  Work email
                </Label>
                <Input
                  id="reg-email"
                  type="email"
                  placeholder="name@company.com"
                  autoComplete="email"
                  className="h-10 rounded-lg bg-muted/30 text-sm"
                  value={regEmail}
                  onChange={(e) => setRegEmail(e.target.value)}
                  required
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="reg-password" className="text-xs font-medium text-foreground/90">
                  Password
                </Label>
                <div className="relative">
                  <Input
                    id="reg-password"
                    type={showRegPassword ? "text" : "password"}
                    placeholder="At least 12 characters"
                    autoComplete="new-password"
                    minLength={12}
                    className="h-10 rounded-lg bg-muted/30 pr-10 text-sm"
                    value={regPassword}
                    onChange={(e) => setRegPassword(e.target.value)}
                    required
                  />
                  <button
                    type="button"
                    aria-label={showRegPassword ? "Hide password" : "Show password"}
                    onClick={() => setShowRegPassword((v) => !v)}
                    className="absolute inset-y-0 right-0 flex w-10 items-center justify-center text-muted-foreground hover:text-foreground"
                  >
                    {showRegPassword ? (
                      <EyeOff className="size-4" />
                    ) : (
                      <Eye className="size-4" />
                    )}
                  </button>
                </div>
              </div>

              <Button
                type="submit"
                className="h-10 w-full gap-2 rounded-lg bg-primary text-sm font-semibold text-primary-foreground hover:bg-primary/90"
                disabled={submitting}
              >
                {submitting ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <>
                    Continue
                    <ArrowRight className="size-4" />
                  </>
                )}
              </Button>
            </form>
          )}

          {/* VERIFY FORM */}
          {tab === "verify" && (
            <form onSubmit={handleVerify} className="mt-6 space-y-4">
              <div className="flex items-start gap-2.5 rounded-xl border border-border bg-muted/30 p-3.5 text-xs text-muted-foreground">
                <MailCheck className="mt-0.5 size-4 shrink-0 text-primary" />
                <p className="leading-relaxed">
                  Paste the verification token issued after registration to
                  activate your account and continue to onboarding.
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
                  className="h-10 rounded-lg bg-muted/30 font-mono text-xs"
                  value={verifyToken}
                  onChange={(e) => setVerifyToken(e.target.value)}
                  required
                />
              </div>
              <Button
                type="submit"
                className="h-10 w-full rounded-lg bg-primary text-sm font-semibold text-primary-foreground hover:bg-primary/90"
                disabled={submitting}
              >
                {submitting && <Loader2 className="mr-1.5 size-4 animate-spin" />}
                Verify email
              </Button>
            </form>
          )}

          {/* OR Divider + Social & Enterprise Providers */}
          {tab !== "verify" && (
            <div className="mt-5 space-y-2.5">
              <div className="relative py-1">
                <div className="absolute inset-0 flex items-center">
                  <span className="w-full border-t border-border/80" />
                </div>
                <div className="relative flex justify-center text-[10px] font-medium uppercase tracking-widest">
                  <span className="bg-background px-3 text-muted-foreground">
                    OR
                  </span>
                </div>
              </div>

              <Button
                type="button"
                variant="outline"
                onClick={handleGoogleSignIn}
                className="h-10 w-full gap-2.5 rounded-lg border-border/80 bg-transparent text-sm font-medium transition-colors hover:bg-muted/50"
              >
                <GoogleIcon />
                Continue with Google
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={handleMicrosoftSignIn}
                className="h-10 w-full gap-2.5 rounded-lg border-border/80 bg-transparent text-sm font-medium transition-colors hover:bg-muted/50"
              >
                <MicrosoftIcon />
                Continue with Microsoft
              </Button>

              <div className="grid grid-cols-3 gap-2 pt-0.5">
                <Button
                  type="button"
                  variant="outline"
                  onClick={handleUaePassSignIn}
                  title="Sign in with UAE Pass"
                  className="h-9 gap-1.5 rounded-lg border-border/80 bg-transparent px-2 text-xs font-medium text-foreground/85 hover:bg-muted/50 hover:text-foreground"
                >
                  <ShieldCheck className="size-3.5 shrink-0 text-amber-400" />
                  <span className="truncate">UAE Pass</span>
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setSsoOpen((v) => !v);
                    setOtpOpen(false);
                    setError(null);
                    setSuccess(null);
                  }}
                  title="Enterprise SSO"
                  className={cn(
                    "h-9 gap-1.5 rounded-lg border-border/80 bg-transparent px-2 text-xs font-medium",
                    ssoOpen
                      ? "border-foreground/40 bg-muted/60 text-foreground"
                      : "text-foreground/85 hover:bg-muted/50 hover:text-foreground"
                  )}
                >
                  <Building2 className="size-3.5 shrink-0" />
                  <span className="truncate">SSO</span>
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={handlePasskeyClick}
                  title="Sign in with Passkey"
                  className="h-9 gap-1.5 rounded-lg border-border/80 bg-transparent px-2 text-xs font-medium text-foreground/85 hover:bg-muted/50 hover:text-foreground"
                >
                  <KeyRound className="size-3.5 shrink-0" />
                  <span className="truncate">Passkey</span>
                </Button>
              </div>

              {ssoOpen && (
                <form
                  onSubmit={handleSsoSubmit}
                  className="flex items-center gap-2 rounded-lg border border-border bg-muted/30 p-2"
                >
                  <Input
                    type="text"
                    value={ssoDomain}
                    onChange={(e) => setSsoDomain(e.target.value)}
                    placeholder="name@company.ae or company.ae"
                    className="h-8 flex-1 rounded-md bg-background text-xs"
                    required
                  />
                  <Button type="submit" size="sm" className="h-8 px-3 text-xs">
                    Go
                  </Button>
                </form>
              )}

              {otpOpen && (
                <form
                  onSubmit={handleOtpSubmit}
                  className="flex items-center gap-2 rounded-lg border border-border bg-muted/30 p-2"
                >
                  <Input
                    type="email"
                    value={otpEmail}
                    onChange={(e) => setOtpEmail(e.target.value)}
                    placeholder="Email for 6-digit code / magic link"
                    className="h-8 flex-1 rounded-md bg-background text-xs"
                    required
                  />
                  <Button type="submit" size="sm" className="h-8 px-3 text-xs">
                    Send
                  </Button>
                </form>
              )}
            </div>
          )}

          {/* Subtle Bottom Links */}
          <div className="mt-6 flex items-center justify-between text-xs text-muted-foreground">
            {tab === "verify" ? (
              <button
                type="button"
                onClick={() => switchTab("signin")}
                className="transition-colors hover:text-foreground hover:underline underline-offset-4"
              >
                Back to sign in
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setOtpOpen((v) => !v);
                  setSsoOpen(false);
                  setError(null);
                  setSuccess(null);
                }}
                className="inline-flex items-center gap-1.5 transition-colors hover:text-foreground hover:underline underline-offset-4"
              >
                <Mail className="size-3.5" />
                Email OTP
              </button>
            )}
            <Link
              href="/invite/accept"
              className="transition-colors hover:text-foreground hover:underline underline-offset-4"
            >
              Accept invite
            </Link>
          </div>
        </main>
      </div>

      {/* RIGHT: Dark Architectural Product Showcase with Inbox Mockup */}
      <aside className="relative hidden flex-col justify-between overflow-hidden border-l border-border/80 bg-[#090c12] p-12 text-slate-100 lg:flex xl:px-16 xl:py-14">
        {/* Subtle Architectural Grid */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-[linear-gradient(to_right,rgba(255,255,255,0.03)_1px,transparent_1px),linear-gradient(to_bottom,rgba(255,255,255,0.03)_1px,transparent_1px)] bg-[size:48px_48px]"
        />

        {/* Top Pill Badge */}
        <div className="relative z-10">
          <div className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.03] px-3.5 py-1.5 text-xs font-medium text-slate-300 backdrop-blur-sm">
            <ShieldCheck className="size-3.5 text-emerald-400" />
            Multi-tenant AI-First Operations CRM
          </div>
        </div>

        {/* Hero Copy */}
        <div className="relative z-10 my-auto pt-6 pb-8">
          <div className="space-y-4">
            <h2 className="max-w-lg text-[36px] font-semibold leading-[1.1] tracking-tight text-white xl:text-[42px]">
              Every lead, conversation, and workflow in one workspace.
            </h2>
            <p className="max-w-md text-sm text-slate-400">
              Built for fast-moving sales and operations teams.
            </p>
          </div>

          {/* WhatsApp Business Workspace Preview Mockup */}
          <div className="relative mt-10 overflow-hidden rounded-2xl border border-white/10 bg-[#0f131b] shadow-2xl shadow-black/60">
            <div className="grid h-[330px] grid-cols-[44px_190px_minmax(0,1fr)]">
              {/* Mini Icon Rail */}
              <div className="flex flex-col items-center justify-between border-r border-white/[0.06] bg-[#0b0e14] py-3">
                <div className="flex flex-col items-center gap-3">
                  <div className="flex size-7 items-center justify-center rounded-md text-xs font-bold text-white">
                    M
                  </div>
                  <div className="flex size-7 items-center justify-center rounded-md border border-white/10 bg-white/[0.06] text-slate-200">
                    <MessageSquare className="size-3.5" />
                  </div>
                  <Users className="size-3.5 text-slate-500" />
                  <LayoutGrid className="size-3.5 text-slate-500" />
                  <Bell className="size-3.5 text-slate-500" />
                </div>
                <div className="flex flex-col items-center gap-3">
                  <Settings className="size-3.5 text-slate-500" />
                  <div className="size-6 rounded-full bg-gradient-to-br from-emerald-400/60 to-sky-500/60 ring-1 ring-white/15" />
                </div>
              </div>

              {/* Conversation List */}
              <div className="flex flex-col border-r border-white/[0.06] bg-[#10141d]">
                <div className="flex items-center justify-between border-b border-white/[0.06] px-3 py-2.5">
                  <span className="text-[11px] font-medium text-slate-200">
                    WhatsApp Business
                  </span>
                  <SquarePen className="size-3 text-slate-500" />
                </div>
                <div className="px-3 pt-2.5 pb-1.5 text-[10px] font-medium text-slate-500">
                  Messages
                </div>
                <div className="flex-1 space-y-1 px-2">
                  {MOCK_CONVERSATIONS.map((c, idx) => (
                    <div
                      key={c.id}
                      className={cn(
                        "flex items-center gap-2 rounded-lg px-1.5 py-2",
                        idx === 0 && "bg-white/[0.05]"
                      )}
                    >
                      <div className="relative shrink-0">
                        <div
                          className={cn(
                            "flex size-7 items-center justify-center rounded-full text-[9px] font-semibold",
                            c.bg
                          )}
                        >
                          {c.initials}
                        </div>
                        {c.online && (
                          <span className="absolute -right-0.5 -bottom-0.5 size-2 rounded-full bg-emerald-400 ring-2 ring-[#10141d]" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex items-center justify-between gap-1">
                          <div className={cn("h-1.5 rounded-full bg-white/25", c.barW)} />
                          <span className="shrink-0 text-[8px] text-slate-500">
                            {c.time}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-1">
                          <div className={cn("h-1.5 rounded-full bg-white/10", c.subW)} />
                          {c.unread && (
                            <span className="size-1.5 shrink-0 rounded-full bg-white/80" />
                          )}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Active Thread */}
              <div className="flex flex-col bg-[#0e1219]">
                <div className="flex-1 space-y-3.5 overflow-hidden p-4">
                  {/* Incoming bubble */}
                  <div className="flex items-start gap-2">
                    <div className="flex size-5 shrink-0 items-center justify-center rounded-full bg-sky-500/25 text-[8px] font-semibold text-sky-300">
                      AA
                    </div>
                    <div className="space-y-1">
                      <div className="w-44 space-y-1.5 rounded-xl rounded-tl-sm border border-white/[0.06] bg-white/[0.05] px-3 py-2.5">
                        <div className="h-1.5 w-32 rounded-full bg-white/25" />
                        <div className="h-1.5 w-24 rounded-full bg-white/15" />
                      </div>
                      <div className="text-[8px] text-slate-600">10:02 AM</div>
                    </div>
                  </div>

                  {/* Outgoing bubble */}
                  <div className="flex flex-col items-end space-y-1">
                    <div className="w-40 space-y-1.5 rounded-xl rounded-tr-sm border border-white/[0.08] bg-white/[0.08] px-3 py-2.5">
                      <div className="h-1.5 w-28 rounded-full bg-white/30" />
                      <div className="h-1.5 w-20 rounded-full bg-white/15" />
                    </div>
                    <div className="text-[8px] text-slate-600">10:04 AM</div>
                  </div>

                  {/* Incoming bubble 2 */}
                  <div className="flex items-start gap-2">
                    <div className="flex size-5 shrink-0 items-center justify-center rounded-full bg-sky-500/25 text-[8px] font-semibold text-sky-300">
                      AA
                    </div>
                    <div className="space-y-1">
                      <div className="w-36 rounded-xl rounded-tl-sm border border-white/[0.06] bg-white/[0.05] px-3 py-2.5">
                        <div className="h-1.5 w-24 rounded-full bg-white/25" />
                      </div>
                      <div className="text-[8px] text-slate-600">10:07 AM</div>
                    </div>
                  </div>

                  {/* Subtle CRM Quote/Task Card */}
                  <div className="ml-7 space-y-2 rounded-xl border border-white/[0.06] bg-white/[0.02] p-3">
                    <div className="flex items-center gap-2">
                      <div className="size-3 rounded bg-white/10" />
                      <div className="h-1.5 w-20 rounded-full bg-white/20" />
                    </div>
                    <div className="h-1.5 w-32 rounded-full bg-white/10" />
                    <div className="h-1.5 w-16 rounded-full bg-white/10" />
                  </div>
                </div>

                {/* Composer */}
                <div className="border-t border-white/[0.06] bg-[#0c1016] px-3 py-2.5">
                  <div className="flex items-center gap-2 rounded-lg border border-white/[0.07] bg-white/[0.03] px-2.5 py-1.5 text-[10px] text-slate-500">
                    <Paperclip className="size-3 shrink-0" />
                    <span className="flex-1">Write a message</span>
                    <Send className="size-3 shrink-0 text-slate-400" />
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Bottom ambient sparkle */}
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          className="pointer-events-none absolute right-8 bottom-8 size-10 fill-white/25"
        >
          <path d="M12 1.5c.4 5.2 2.4 8.2 7.5 10.5-5.1 2.3-7.1 5.3-7.5 10.5-.4-5.2-2.4-8.2-7.5-10.5C9.6 9.7 11.6 6.7 12 1.5Z" />
        </svg>
      </aside>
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
