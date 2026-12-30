"use client";

import * as React from "react";
import Link from "next/link";
import {
  ArrowRight,
  Minus,
  TrendingDown,
  TrendingUp,
} from "lucide-react";
import {
  Bar,
  BarChart,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { cn } from "@/lib/utils";

export interface ShibaSalesReport {
  periodLabel: string;
  currency: string;
  thisWeekSales: number;
  lastWeekSales: number;
  deltaAmount: number;
  deltaPct: number | null;
  paidQuotesCount: number;
  newLeadsThisWeek: number;
  newLeadsLastWeek: number;
  openPipelineValue: number;
  dailySeries: Array<{ label: string; value: number }>;
}

function fmtMoney(currency: string, val: number): string {
  return `${currency} ${val.toLocaleString("en-US", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  })}`;
}

export function ShibaSalesCard({
  report,
  onNavigate,
}: {
  report: ShibaSalesReport;
  onNavigate?: () => void;
}) {
  const isUp = report.deltaAmount > 0;
  const isDown = report.deltaAmount < 0;
  const leadsDelta = report.newLeadsThisWeek - report.newLeadsLastWeek;

  const accentColor = isUp ? "#10b981" : isDown ? "#f43f5e" : "#64748b";
  const mutedBarColor = "#475569";

  const compareData = [
    { name: "Last week", amount: report.lastWeekSales },
    { name: "This week", amount: report.thisWeekSales },
  ];

  return (
    <div
      className={cn(
        "overflow-hidden rounded-2xl border bg-card p-4 transition-colors",
        isUp
          ? "border-emerald-500/35"
          : isDown
            ? "border-rose-500/35"
            : "border-border"
      )}
    >
      {/* Top KPI + Direction Delta */}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="text-[11px] font-medium text-muted-foreground">
            {report.periodLabel}
          </div>
          <div className="mt-1 text-2xl font-semibold tracking-tight text-foreground tabular-nums">
            {fmtMoney(report.currency, report.thisWeekSales)}
          </div>
        </div>

        <span
          className={cn(
            "inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-medium tabular-nums",
            isUp
              ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
              : isDown
                ? "border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300"
                : "border-border bg-muted/50 text-muted-foreground"
          )}
        >
          {isUp ? (
            <TrendingUp className="size-3.5" />
          ) : isDown ? (
            <TrendingDown className="size-3.5" />
          ) : (
            <Minus className="size-3.5" />
          )}
          {isUp ? "+" : isDown ? "-" : ""}
          {fmtMoney(report.currency, Math.abs(report.deltaAmount))}
          {report.deltaPct !== null && (
            <span className="opacity-85">
              ({isUp ? "+" : ""}
              {report.deltaPct.toFixed(1)}%)
            </span>
          )}
        </span>
      </div>

      <p className="mt-1 text-[11px] text-muted-foreground tabular-nums">
        {isUp
          ? `Up vs last week (${fmtMoney(report.currency, report.lastWeekSales)})`
          : isDown
            ? `Down vs last week (${fmtMoney(report.currency, report.lastWeekSales)})`
            : `No change vs last week (${fmtMoney(report.currency, report.lastWeekSales)})`}
      </p>

      {/* Recharts Comparison Chart */}
      <div className="mt-4 h-36 w-full">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart
            data={compareData}
            margin={{ top: 6, right: 6, left: -12, bottom: 0 }}
            barSize={44}
          >
            <XAxis
              dataKey="name"
              tick={{ fill: "#94a3b8", fontSize: 11 }}
              axisLine={false}
              tickLine={false}
            />
            <YAxis
              tick={{ fill: "#94a3b8", fontSize: 10 }}
              axisLine={false}
              tickLine={false}
              tickFormatter={(v: number) =>
                v >= 1000
                  ? new Intl.NumberFormat("en-US", {
                      notation: "compact",
                      maximumFractionDigits: 1,
                    }).format(v)
                  : String(v)
              }
            />
            <Tooltip
              cursor={{ fill: "rgba(148, 163, 184, 0.08)" }}
              contentStyle={{
                borderRadius: "10px",
                fontSize: "12px",
                border: "1px solid rgba(148,163,184,0.25)",
                background: "#0f172a",
                color: "#f8fafc",
              }}
              formatter={(value) => [
                fmtMoney(report.currency, Number(value ?? 0)),
                "Sales",
              ]}
            />
            <Bar dataKey="amount" radius={[8, 8, 2, 2]}>
              {compareData.map((entry, idx) => (
                <Cell
                  key={entry.name}
                  fill={idx === 1 ? accentColor : mutedBarColor}
                />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>

      {/* Inline Breakdown Strip */}
      <div className="mt-3 grid grid-cols-3 divide-x divide-border border-t border-border pt-3 text-xs">
        <div className="pr-2.5">
          <div className="text-[11px] text-muted-foreground">Paid quotes</div>
          <div className="mt-0.5 font-semibold text-foreground tabular-nums">
            {report.paidQuotesCount}
          </div>
        </div>
        <div className="px-2.5">
          <div className="text-[11px] text-muted-foreground">New leads</div>
          <div className="mt-0.5 flex items-center gap-1 font-semibold tabular-nums">
            <span className="text-foreground">{report.newLeadsThisWeek}</span>
            {leadsDelta !== 0 && (
              <span
                className={cn(
                  "text-[11px] font-medium",
                  leadsDelta > 0
                    ? "text-emerald-600 dark:text-emerald-400"
                    : "text-rose-600 dark:text-rose-400"
                )}
              >
                {leadsDelta > 0 ? `+${leadsDelta}` : leadsDelta}
              </span>
            )}
          </div>
        </div>
        <div className="pl-2.5">
          <div className="text-[11px] text-muted-foreground">Open pipeline</div>
          <div className="mt-0.5 truncate font-semibold text-foreground tabular-nums">
            {fmtMoney(report.currency, report.openPipelineValue)}
          </div>
        </div>
      </div>

      {/* Direct Action Links */}
      <div className="mt-3 flex flex-wrap gap-2 border-t border-border pt-3">
        <Link
          href="/quotes"
          onClick={onNavigate}
          className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-background px-2.5 py-1.5 text-[11px] font-medium text-foreground transition-colors hover:bg-muted"
        >
          View quotations
          <ArrowRight className="size-3" />
        </Link>
        <Link
          href="/leads"
          onClick={onNavigate}
          className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-background px-2.5 py-1.5 text-[11px] font-medium text-foreground transition-colors hover:bg-muted"
        >
          Open pipeline
          <ArrowRight className="size-3" />
        </Link>
      </div>
    </div>
  );
}
