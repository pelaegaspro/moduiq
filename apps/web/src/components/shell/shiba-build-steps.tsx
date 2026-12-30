"use client";

import * as React from "react";
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Circle,
  Loader2,
  XCircle,
} from "lucide-react";
import { cn } from "@/lib/utils";

export type BuildStepStatus = "pending" | "running" | "done" | "error";

export interface BuildProcessStep {
  id: string;
  label: string;
  detail?: string;
  status: BuildStepStatus;
}

export function ShibaBuildSteps({
  steps,
  isActive,
  durationMs,
  title,
}: {
  steps: BuildProcessStep[];
  isActive: boolean;
  durationMs?: number;
  title?: string;
}) {
  const [expanded, setExpanded] = React.useState(isActive);

  React.useEffect(() => {
    if (isActive) {
      setExpanded(true);
    }
  }, [isActive]);

  const doneCount = steps.filter((s) => s.status === "done").length;
  const hasError = steps.some((s) => s.status === "error");
  const activeStep = steps.find((s) => s.status === "running");

  const headerText = isActive
    ? activeStep?.label ?? "Building screen…"
    : hasError
      ? "Screen build stopped"
      : `${title ?? "Screen build process"} · ${doneCount}/${steps.length} steps`;

  return (
    <div className="overflow-hidden rounded-2xl border border-border bg-card/70">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left transition-colors hover:bg-muted/40"
      >
        <div className="flex min-w-0 items-center gap-2">
          {isActive ? (
            <Loader2 className="size-3.5 shrink-0 animate-spin text-primary" />
          ) : hasError ? (
            <XCircle className="size-3.5 shrink-0 text-rose-500" />
          ) : (
            <CheckCircle2 className="size-3.5 shrink-0 text-emerald-500" />
          )}
          <span className="truncate text-xs font-medium text-foreground">
            {headerText}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1.5 text-[11px] text-muted-foreground tabular-nums">
          {!isActive && durationMs !== undefined && (
            <span>{(durationMs / 1000).toFixed(1)}s</span>
          )}
          {expanded ? (
            <ChevronDown className="size-3.5" />
          ) : (
            <ChevronRight className="size-3.5" />
          )}
        </div>
      </button>

      {expanded && (
        <div className="border-t border-border px-3.5 py-2.5">
          <ol className="space-y-2">
            {steps.map((step) => (
              <li key={step.id} className="flex items-start gap-2.5 text-xs">
                <span className="mt-0.5 shrink-0">
                  {step.status === "done" ? (
                    <CheckCircle2 className="size-3.5 text-emerald-500" />
                  ) : step.status === "running" ? (
                    <Loader2 className="size-3.5 animate-spin text-primary" />
                  ) : step.status === "error" ? (
                    <XCircle className="size-3.5 text-rose-500" />
                  ) : (
                    <Circle className="size-3.5 text-muted-foreground/40" />
                  )}
                </span>
                <div className="min-w-0 flex-1 leading-snug">
                  <div
                    className={cn(
                      "font-medium",
                      step.status === "pending"
                        ? "text-muted-foreground"
                        : step.status === "error"
                          ? "text-rose-600 dark:text-rose-400"
                          : "text-foreground"
                    )}
                  >
                    {step.label}
                  </div>
                  {step.detail && (
                    <div className="mt-0.5 text-[11px] text-muted-foreground">
                      {step.detail}
                    </div>
                  )}
                </div>
              </li>
            ))}
          </ol>
        </div>
      )}
    </div>
  );
}
