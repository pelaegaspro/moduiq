import {
  Activity,
  Briefcase,
  Building2,
  ClipboardCheck,
  FileText,
  Layers,
  Package,
  ShieldAlert,
  Sparkles,
  type LucideIcon,
} from "lucide-react";

export type DynamicFieldType =
  | "text"
  | "number"
  | "date"
  | "select"
  | "currency_aed"
  | "boolean";

export type DynamicWidgetType =
  | "kpi_card"
  | "data_table"
  | "kanban_board"
  | "chart_bar"
  | "status_summary";

export interface DynamicStatusDef {
  key: string;
  label: string;
}

export interface DynamicFieldDef {
  key: string;
  label: string;
  type: DynamicFieldType;
  required?: boolean;
  options?: string[];
}

export interface DynamicWidgetDef {
  id: string;
  type: DynamicWidgetType;
  title: string;
  metric?: "count" | "field_equals" | "sum_currency" | string;
  field?: string;
  value?: string;
  group_by?: string;
}

export interface DynamicManifestV2 {
  schema_version: "2.0";
  module_slug: string;
  title: string;
  description?: string;
  icon?: string;
  statuses: DynamicStatusDef[];
  fields: DynamicFieldDef[];
  widgets: DynamicWidgetDef[];
}

export const MODULE_ICON_MAP: Record<string, LucideIcon> = {
  shield_alert: ShieldAlert,
  layers: Layers,
  clipboard_check: ClipboardCheck,
  file_text: FileText,
  activity: Activity,
  briefcase: Briefcase,
  package: Package,
  building: Building2,
  sparkles: Sparkles,
};

export function resolveModuleIcon(iconName?: string): LucideIcon {
  if (!iconName) return Layers;
  return MODULE_ICON_MAP[iconName] ?? Layers;
}

export interface StudioTemplate {
  id: string;
  name: string;
  description: string;
  manifest: DynamicManifestV2;
}

export const STUDIO_TEMPLATES: StudioTemplate[] = [
  {
    id: "risk_register_custom",
    name: "Risk & Mitigation Matrix",
    description: "Custom risk scoring screen with AED financial exposure and status chart.",
    manifest: {
      schema_version: "2.0",
      module_slug: "custom_risk_matrix",
      title: "Custom Risk Matrix",
      description: "Track operational, regulatory, and vendor risks privately inside this workspace.",
      icon: "shield_alert",
      statuses: [
        { key: "identified", label: "Identified" },
        { key: "mitigating", label: "Mitigating" },
        { key: "monitored", label: "Monitored" },
        { key: "closed", label: "Closed" },
      ],
      fields: [
        {
          key: "risk_domain",
          label: "Domain",
          type: "select",
          options: ["Operations", "UAE VAT / Tax", "Data Privacy", "Vendor SLA"],
          required: true,
        },
        {
          key: "severity",
          label: "Severity",
          type: "select",
          options: ["low", "medium", "high", "critical"],
          required: true,
        },
        { key: "exposure_aed", label: "Exposure (AED)", type: "currency_aed", required: false },
        { key: "owner_name", label: "Risk Owner", type: "text", required: true },
        { key: "target_date", label: "Target Date", type: "date", required: false },
      ],
      widgets: [
        { id: "kpi_total", type: "kpi_card", title: "Total Risks", metric: "count" },
        {
          id: "kpi_critical",
          type: "kpi_card",
          title: "Critical Items",
          metric: "field_equals",
          field: "severity",
          value: "critical",
        },
        {
          id: "kpi_exposure",
          type: "kpi_card",
          title: "Total Exposure",
          metric: "sum_currency",
          field: "exposure_aed",
        },
        { id: "chart_status", type: "chart_bar", title: "Risks by Status", group_by: "status" },
        { id: "table_main", type: "data_table", title: "Risk Entries" },
        { id: "board_main", type: "kanban_board", title: "Mitigation Board" },
      ],
    },
  },
  {
    id: "vendor_sla_audit",
    name: "Vendor SLA & Compliance Audit",
    description: "Score suppliers, track contract renewal dates, and flag overdue audits.",
    manifest: {
      schema_version: "2.0",
      module_slug: "vendor_sla_audit",
      title: "Vendor SLA Audit",
      description: "Private supplier scorecard and renewal compliance tracker.",
      icon: "clipboard_check",
      statuses: [
        { key: "scheduled", label: "Scheduled" },
        { key: "in_review", label: "In Review" },
        { key: "passed", label: "Passed" },
        { key: "flagged", label: "Flagged" },
      ],
      fields: [
        { key: "vendor_name", label: "Vendor Name", type: "text", required: true },
        { key: "sla_score", label: "SLA Score (%)", type: "number", required: false },
        { key: "contract_value_aed", label: "Contract (AED)", type: "currency_aed", required: false },
        { key: "renewal_date", label: "Renewal Date", type: "date", required: false },
        {
          key: "compliance_tier",
          label: "Compliance Tier",
          type: "select",
          options: ["Standard", "ISO Certified", "Critical Vendor"],
          required: true,
        },
      ],
      widgets: [
        { id: "kpi_vendors", type: "kpi_card", title: "Audited Vendors", metric: "count" },
        {
          id: "kpi_value",
          type: "kpi_card",
          title: "Contract Value",
          metric: "sum_currency",
          field: "contract_value_aed",
        },
        { id: "chart_main", type: "chart_bar", title: "Audits by Status", group_by: "status" },
        { id: "table_main", type: "data_table", title: "Supplier Audits" },
      ],
    },
  },
];
