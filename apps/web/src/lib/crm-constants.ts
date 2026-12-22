export type LeadStage =
  | "new"
  | "qualified"
  | "proposal"
  | "negotiation"
  | "won"
  | "lost";

export type LeadSource =
  | "whatsapp"
  | "meta_ads"
  | "website"
  | "manual"
  | "referral";

export type TaskStatus = "open" | "in_progress" | "done";
export type TaskPriority = "low" | "medium" | "high" | "urgent";

export const DEFAULT_STAGE_ORDER: LeadStage[] = [
  "new",
  "qualified",
  "proposal",
  "negotiation",
  "won",
  "lost",
];

export const STAGE_META: Record<
  LeadStage,
  { label: string; dot: string; badgeClass: string }
> = {
  new: {
    label: "New",
    dot: "bg-sky-500",
    badgeClass: "border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300",
  },
  qualified: {
    label: "Qualified",
    dot: "bg-indigo-500",
    badgeClass:
      "border-indigo-500/30 bg-indigo-500/10 text-indigo-700 dark:text-indigo-300",
  },
  proposal: {
    label: "Proposal",
    dot: "bg-amber-500",
    badgeClass:
      "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300",
  },
  negotiation: {
    label: "Negotiation",
    dot: "bg-orange-500",
    badgeClass:
      "border-orange-500/30 bg-orange-500/10 text-orange-700 dark:text-orange-300",
  },
  won: {
    label: "Won",
    dot: "bg-emerald-500",
    badgeClass:
      "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  },
  lost: {
    label: "Lost",
    dot: "bg-zinc-400",
    badgeClass: "border-border bg-muted text-muted-foreground",
  },
};

export const SOURCE_LABELS: Record<LeadSource, string> = {
  whatsapp: "WhatsApp",
  meta_ads: "Meta Ads",
  website: "Website",
  manual: "Manual",
  referral: "Referral",
};

export const PRIORITY_META: Record<
  TaskPriority,
  { label: string; className: string }
> = {
  low: { label: "Low", className: "text-muted-foreground border-border" },
  medium: {
    label: "Medium",
    className: "border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300",
  },
  high: {
    label: "High",
    className:
      "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300",
  },
  urgent: {
    label: "Urgent",
    className:
      "border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300",
  },
};

export const DEFAULT_TABLE_COLUMN_ORDER = [
  "full_name",
  "company_name",
  "stage",
  "source",
  "estimated_value_aed",
  "ai_score",
  "updated_at",
];

export function formatAed(amount: number): string {
  return new Intl.NumberFormat("en-AE", {
    style: "currency",
    currency: "AED",
    maximumFractionDigits: amount % 1 === 0 ? 0 : 2,
  }).format(amount);
}

export function normalizeStageOrder(raw: unknown): LeadStage[] {
  if (!Array.isArray(raw)) return DEFAULT_STAGE_ORDER;
  const validSet = new Set<LeadStage>(DEFAULT_STAGE_ORDER);
  const picked: LeadStage[] = [];
  for (const item of raw) {
    if (typeof item === "string" && validSet.has(item as LeadStage)) {
      const stage = item as LeadStage;
      if (!picked.includes(stage)) picked.push(stage);
    }
  }
  for (const stage of DEFAULT_STAGE_ORDER) {
    if (!picked.includes(stage)) picked.push(stage);
  }
  return picked;
}

export function normalizeColumnOrder(raw: unknown): string[] {
  if (!Array.isArray(raw)) return DEFAULT_TABLE_COLUMN_ORDER;
  const validSet = new Set(DEFAULT_TABLE_COLUMN_ORDER);
  const picked: string[] = [];
  for (const item of raw) {
    if (typeof item === "string" && validSet.has(item) && !picked.includes(item)) {
      picked.push(item);
    }
  }
  for (const col of DEFAULT_TABLE_COLUMN_ORDER) {
    if (!picked.includes(col)) picked.push(col);
  }
  return picked;
}
