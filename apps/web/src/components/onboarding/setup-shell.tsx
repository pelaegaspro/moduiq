"use client";

import * as React from "react";
import Link from "next/link";
import { Check, Lock, ShieldCheck, SlidersHorizontal } from "lucide-react";
import { BrandMark } from "@/components/brand-mark";
import { ThemeToggle } from "@/components/theme-toggle";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

interface StepItem {
  id: 1 | 2 | 3 | 4;
  label: string;
  desc: string;
  href: string;
}

const STEPS: StepItem[] = [
  { id: 1, label: "Website & AI Chat", desc: "Analyze business services", href: "/onboarding/ai" },
  { id: 2, label: "Connect GitHub", desc: "Pick your app repository", href: "/onboarding/github" },
  { id: 3, label: "App API Key", desc: "Inspect live schema", href: "/onboarding/app-key" },
  { id: 4, label: "Workspace Setup", desc: "Finalize CRM & launch", href: "/onboarding" },
];

export function SetupShell({
  currentStep,
  children,
}: {
  currentStep: 1 | 2 | 3 | 4;
  children: React.ReactNode;
}) {
  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      {/* Crisp Minimal Header */}
      <header className="sticky top-0 z-20 flex h-14 items-center justify-between border-b border-border bg-card/90 px-4 backdrop-blur-md sm:px-6">
        <Link href="/dashboard" className="flex items-center gap-2.5">
          <BrandMark />
          <div className="leading-tight">
            <div className="text-sm font-semibold tracking-tight">ModuIQ</div>
            <div className="text-[11px] text-muted-foreground">Workspace Setup</div>
          </div>
        </Link>
        <div className="flex items-center gap-2">
          <Link
            href="/migrate"
            className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "hidden h-8 rounded-lg text-xs sm:inline-flex")}
          >
            Migrate existing CRM
          </Link>
          <Link
            href="/onboarding"
            className={cn(buttonVariants({ variant: "outline", size: "sm" }), "h-8 gap-1.5 rounded-lg text-xs")}
          >
            <SlidersHorizontal className="size-3.5" /> Manual setup
          </Link>
          <ThemeToggle />
        </div>
      </header>

      {/* Enterprise Two-Column Wizard */}
      <div className="mx-auto grid w-full max-w-6xl flex-1 grid-cols-1 gap-8 px-4 py-8 sm:px-6 lg:grid-cols-12 lg:py-10">
        {/* Left Step Rail */}
        <aside className="lg:col-span-4">
          <div className="sticky top-22 space-y-7">
            <div className="space-y-1.5">
              <div className="text-xs font-medium text-primary">
                Step {currentStep} of 4
              </div>
              <h1 className="text-xl font-semibold tracking-tight">
                Configure your workspace
              </h1>
              <p className="text-xs leading-relaxed text-muted-foreground">
                Connect your site, repository, or API so ModuIQ enables only the screens and metrics your team uses.
              </p>
            </div>

            <ol className="relative space-y-5">
              {STEPS.map((s, idx) => {
                const done = s.id < currentStep;
                const active = s.id === currentStep;
                const isLast = idx === STEPS.length - 1;
                return (
                  <li key={s.id} className="relative flex items-start gap-3.5">
                    {!isLast && (
                      <span
                        className={cn(
                          "absolute left-[13px] top-7 h-7 w-px",
                          done ? "bg-emerald-500" : "bg-border"
                        )}
                      />
                    )}
                    <Link
                      href={s.href}
                      className={cn(
                        "relative z-10 flex size-7 shrink-0 items-center justify-center rounded-full border text-xs font-medium transition-colors",
                        done
                          ? "border-emerald-500 bg-emerald-500 text-white"
                          : active
                            ? "border-primary bg-primary text-primary-foreground ring-4 ring-primary/20"
                            : "border-border bg-card text-muted-foreground"
                      )}
                    >
                      {done ? <Check className="size-3.5" /> : s.id}
                    </Link>
                    <Link href={s.href} className="group pt-0.5">
                      <div
                        className={cn(
                          "text-xs font-semibold leading-tight transition-colors",
                          active
                            ? "text-foreground"
                            : done
                              ? "text-foreground/90 group-hover:text-primary"
                              : "text-muted-foreground group-hover:text-foreground"
                        )}
                      >
                        {s.label}
                      </div>
                      <div className="mt-0.5 text-xs text-muted-foreground">
                        {s.desc}
                      </div>
                    </Link>
                  </li>
                );
              })}
            </ol>

            <div className="space-y-2.5 rounded-xl border border-border bg-card/70 p-4 text-xs text-muted-foreground">
              <div className="flex items-center gap-2 font-medium text-foreground">
                <ShieldCheck className="size-4 text-emerald-500 dark:text-emerald-400" /> Security defaults
              </div>
              <div className="flex items-start gap-2">
                <Lock className="mt-0.5 size-3.5 shrink-0 text-primary" />
                <span>Read-only schema inspection only. Tokens are never saved.</span>
              </div>
              <div className="flex items-start gap-2">
                <Check className="mt-0.5 size-3.5 shrink-0 text-emerald-500 dark:text-emerald-400" />
                <span>Isolated workspaces with PostgreSQL Row Level Security.</span>
              </div>
            </div>
          </div>
        </aside>

        {/* Right Primary Content */}
        <main className="lg:col-span-8">{children}</main>
      </div>
    </div>
  );
}
