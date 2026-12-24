"use client";

import * as React from "react";
import { CheckSquare, Kanban, Layers, ShieldAlert, Wrench } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

interface ToolDoc {
  title: string;
  widget: "Pipeline" | "Tasks" | "Custom Screens";
  mode: "Read" | "Create" | "Update" | "Needs Approval";
  description: string;
}

const TOOLS_CATALOG: ToolDoc[] = [
  {
    title: "List records",
    widget: "Pipeline",
    mode: "Read",
    description:
      "Search and view active leads, patients, deals, or shipments in your workspace.",
  },
  {
    title: "View single record",
    widget: "Pipeline",
    mode: "Read",
    description: "Open full contact details and custom fields for a record.",
  },
  {
    title: "Create record",
    widget: "Pipeline",
    mode: "Create",
    description: "Add a new lead or inquiry directly into your pipeline.",
  },
  {
    title: "Edit record",
    widget: "Pipeline",
    mode: "Update",
    description:
      "Update contact fields, source, notes, or deal value on an active lead. Requires the latest updated_at; stale writes are rejected.",
  },
  {
    title: "Move stage",
    widget: "Pipeline",
    mode: "Update",
    description:
      "Move an active lead to another pipeline stage and log the change. Requires the latest updated_at; stale writes are rejected.",
  },
  {
    title: "Archive record request",
    widget: "Pipeline",
    mode: "Needs Approval",
    description:
      "Submits an archive request that an owner or admin must approve first.",
  },
  {
    title: "List tasks",
    widget: "Tasks",
    mode: "Read",
    description: "View open, in-progress, and completed follow-up tasks.",
  },
  {
    title: "Create task",
    widget: "Tasks",
    mode: "Create",
    description: "Schedule a new follow-up linked to a contact or deal.",
  },
  {
    title: "Complete task",
    widget: "Tasks",
    mode: "Update",
    description:
      "Mark a follow-up task as done. Requires the latest updated_at; stale writes are rejected.",
  },
  {
    title: "List custom screens",
    widget: "Custom Screens",
    mode: "Read",
    description: "See active add-on screens enabled in your workspace.",
  },
  {
    title: "Read custom entries",
    widget: "Custom Screens",
    mode: "Read",
    description: "Read active entries inside any enabled custom screen.",
  },
  {
    title: "Create custom screen",
    widget: "Custom Screens",
    mode: "Create",
    description:
      "Ask Claude or Antigravity to add a new private screen directly inside your CRM sidebar.",
  },
  {
    title: "Add custom entry",
    widget: "Custom Screens",
    mode: "Create",
    description: "Add new records into any custom screen in your workspace.",
  },
  {
    title: "Describe workspace screens",
    widget: "Custom Screens",
    mode: "Read",
    description:
      "See active screens, fields, statuses, KPIs, drafts, and saved versions before building.",
  },
  {
    title: "Edit screen draft",
    widget: "Custom Screens",
    mode: "Update",
    description:
      "Save changes to fields, statuses, and KPI widgets as a draft without changing the live screen. Stale drafts are rejected.",
  },
  {
    title: "Publish or roll back screen",
    widget: "Custom Screens",
    mode: "Update",
    description:
      "Publish the saved draft as the next screen version, or restore an earlier version.",
  },
];

const WIDGET_FILTERS = ["All", "Pipeline", "Tasks", "Custom Screens"] as const;

export default function McpToolsPage() {
  const [filter, setFilter] =
    React.useState<(typeof WIDGET_FILTERS)[number]>("All");

  const visible = TOOLS_CATALOG.filter(
    (t) => filter === "All" || t.widget === filter
  );

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <div className="flex items-center gap-2">
          <Wrench className="size-5 text-primary" />
          <h2 className="text-xl font-semibold tracking-tight">Permissions</h2>
        </div>
        <p className="text-xs text-muted-foreground">
          Actions connected agents are allowed to perform inside your workspace.
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {WIDGET_FILTERS.map((wf) => (
          <button
            key={wf}
            type="button"
            onClick={() => setFilter(wf)}
            className={`h-8 rounded-md border px-3 text-xs font-medium transition-colors ${
              filter === wf
                ? "border-primary bg-primary text-primary-foreground"
                : "border-border bg-background text-muted-foreground hover:text-foreground"
            }`}
          >
            {wf}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {visible.map((tool) => {
          const WidgetIcon =
            tool.widget === "Pipeline"
              ? Kanban
              : tool.widget === "Tasks"
                ? CheckSquare
                : Layers;
          return (
            <Card key={tool.title}>
              <CardHeader className="pb-2">
                <div className="flex items-start justify-between gap-2">
                  <CardTitle className="text-sm font-medium">
                    {tool.title}
                  </CardTitle>
                  <Badge
                    variant={
                      tool.mode === "Needs Approval"
                        ? "destructive"
                        : tool.mode === "Create" || tool.mode === "Update"
                          ? "default"
                          : "secondary"
                    }
                    className="shrink-0 text-[10px] font-normal"
                  >
                    {tool.mode}
                  </Badge>
                </div>
                <CardDescription className="flex items-center gap-1.5 pt-0.5 text-[11px]">
                  <WidgetIcon className="size-3" />
                  {tool.widget}
                </CardDescription>
              </CardHeader>
              <CardContent className="text-xs text-muted-foreground">
                <p className="leading-relaxed">{tool.description}</p>
              </CardContent>
            </Card>
          );
        })}
      </div>

      <div className="flex items-start gap-2.5 rounded-lg border border-border bg-muted/30 p-3.5 text-xs text-muted-foreground">
        <ShieldAlert className="mt-0.5 size-4 shrink-0 text-foreground" />
        <p className="leading-relaxed">
          Permanent deletions, team role changes, and new organization creation are never allowed through external agents.
        </p>
        <p className="leading-relaxed">
          Edit, move stage, and complete task require the record&apos;s latest updated_at. If a person changed the record first, the agent gets a conflict error and must read it again.
        </p>
        <p className="leading-relaxed">
          Screen edits start as drafts. A draft does not change the live screen until publish. Publish and roll back keep earlier versions, so a bad change can be undone.
        </p>
      </div>
    </div>
  );
}
