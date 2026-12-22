"use client";

import * as React from "react";
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  closestCorners,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  horizontalListSortingStrategy,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { GripVertical, MessageSquare } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import type { LeadDto } from "@/lib/api-client";
import {
  formatAed,
  SOURCE_LABELS,
  type LeadSource,
  type LeadStage,
} from "@/lib/crm-constants";
import { getStageLabel, type SectorManifest } from "@/lib/sector-blueprints";
import { cn } from "@/lib/utils";

interface LeadsKanbanProps {
  leads: LeadDto[];
  manifest: SectorManifest;
  stageOrder: LeadStage[];
  onStageOrderChange: (nextOrder: LeadStage[]) => void;
  onMoveLead: (leadId: string, targetStage: LeadStage) => void;
  onSelectLead: (lead: LeadDto) => void;
}

export function LeadsKanban({
  leads,
  manifest,
  stageOrder,
  onStageOrderChange,
  onMoveLead,
  onSelectLead,
}: LeadsKanbanProps) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } })
  );
  const [activeLead, setActiveLead] = React.useState<LeadDto | null>(null);
  const [activeColumn, setActiveColumn] = React.useState<LeadStage | null>(null);

  const grouped = React.useMemo(() => {
    const map: Record<LeadStage, LeadDto[]> = {
      new: [],
      qualified: [],
      proposal: [],
      negotiation: [],
      won: [],
      lost: [],
    };
    for (const lead of leads) {
      const s = (lead.stage as LeadStage) in map ? (lead.stage as LeadStage) : "new";
      map[s].push(lead);
    }
    return map;
  }, [leads]);

  function handleDragStart(event: DragStartEvent) {
    const data = event.active.data.current;
    if (data?.type === "column") {
      setActiveColumn(data.stage as LeadStage);
      setActiveLead(null);
    } else if (data?.type === "lead") {
      setActiveLead(data.lead as LeadDto);
      setActiveColumn(null);
    }
  }

  function handleDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    setActiveLead(null);
    setActiveColumn(null);
    if (!over) return;

    const activeData = active.data.current;
    const overData = over.data.current;

    // 1. Reorder Kanban stage columns (persisted to JSONB user_views).
    if (activeData?.type === "column") {
      const fromStage = activeData.stage as LeadStage;
      const toStage =
        overData?.type === "column"
          ? (overData.stage as LeadStage)
          : overData?.type === "lead"
            ? ((overData.lead as LeadDto).stage as LeadStage)
            : null;
      if (!toStage || fromStage === toStage) return;
      const oldIdx = stageOrder.indexOf(fromStage);
      const newIdx = stageOrder.indexOf(toStage);
      if (oldIdx !== -1 && newIdx !== -1) {
        onStageOrderChange(arrayMove(stageOrder, oldIdx, newIdx));
      }
      return;
    }

    // 2. Move lead card across stages (Optimistic UI update via TanStack Query).
    if (activeData?.type === "lead") {
      const lead = activeData.lead as LeadDto;
      const targetStage: LeadStage | null =
        overData?.type === "column"
          ? (overData.stage as LeadStage)
          : overData?.type === "lead"
            ? ((overData.lead as LeadDto).stage as LeadStage)
            : typeof over.id === "string" && over.id.startsWith("col:")
              ? (over.id.slice(4) as LeadStage)
              : null;
      if (targetStage && targetStage !== lead.stage) {
        onMoveLead(lead.id, targetStage);
      }
    }
  }

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCorners}
      onDragStart={handleDragStart}
      onDragEnd={handleDragEnd}
    >
      <SortableContext
        items={stageOrder.map((s) => `col:${s}`)}
        strategy={horizontalListSortingStrategy}
      >
        <div className="flex gap-3 overflow-x-auto pb-4">
          {stageOrder.map((stage) => (
            <KanbanColumn
              key={stage}
              stage={stage}
              manifest={manifest}
              leads={grouped[stage]}
              onSelectLead={onSelectLead}
            />
          ))}
        </div>
      </SortableContext>

      <DragOverlay>
        {activeLead ? (
          <div className="w-64 rotate-1 rounded-lg border border-primary/40 bg-popover p-3 shadow-lg">
            <LeadCardContent lead={activeLead} />
          </div>
        ) : activeColumn ? (
          <div className="flex h-10 w-64 items-center gap-2 rounded-lg border border-primary/40 bg-popover px-3 text-xs font-medium shadow-lg">
            <span
              className={cn(
                "size-2 rounded-full",
                getStageLabel(manifest, activeColumn).dot
              )}
            />
            {getStageLabel(manifest, activeColumn).label}
          </div>
        ) : null}
      </DragOverlay>
    </DndContext>
  );
}

function KanbanColumn({
  stage,
  manifest,
  leads,
  onSelectLead,
}: {
  stage: LeadStage;
  manifest: SectorManifest;
  leads: LeadDto[];
  onSelectLead: (lead: LeadDto) => void;
}) {
  const {
    attributes,
    listeners,
    setNodeRef: setSortRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: `col:${stage}`,
    data: { type: "column", stage },
  });

  const { setNodeRef: setDropRef, isOver } = useDroppable({
    id: `drop:${stage}`,
    data: { type: "column", stage },
  });

  const totalValue = leads.reduce((sum, l) => sum + (l.estimated_value_aed ?? 0), 0);
  const meta = getStageLabel(manifest, stage);

  return (
    <div
      ref={setSortRef}
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
      }}
      className={cn(
        "flex w-68 shrink-0 flex-col rounded-lg border border-border bg-muted/25",
        isDragging && "opacity-60",
        isOver && "border-primary/50 bg-muted/45"
      )}
    >
      {/* Draggable column header */}
      <div className="flex items-center justify-between border-b border-border/70 px-3 py-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <button
            type="button"
            {...attributes}
            {...listeners}
            aria-label={`Reorder ${meta.label} column`}
            className="cursor-grab text-muted-foreground/60 hover:text-foreground active:cursor-grabbing"
          >
            <GripVertical className="size-3.5" />
          </button>
          <span className={cn("size-2 shrink-0 rounded-full", meta.dot)} />
          <span className="truncate text-xs font-medium text-foreground">
            {meta.label}
          </span>
          <Badge variant="secondary" className="h-4 px-1.5 text-[10px] font-normal">
            {leads.length}
          </Badge>
        </div>
        <span className="font-mono text-[10px] text-muted-foreground tabular-nums">
          {formatAed(totalValue)}
        </span>
      </div>

      {/* Cards container */}
      <div
        ref={setDropRef}
        className="flex min-h-40 flex-1 flex-col gap-2 p-2"
      >
        <SortableContext
          items={leads.map((l) => `lead:${l.id}`)}
          strategy={verticalListSortingStrategy}
        >
          {leads.map((lead) => (
            <SortableLeadCard
              key={lead.id}
              lead={lead}
              onSelect={() => onSelectLead(lead)}
            />
          ))}
        </SortableContext>
        {leads.length === 0 && (
          <div className="flex flex-1 items-center justify-center rounded-md border border-dashed border-border/70 px-3 py-6 text-[11px] text-muted-foreground/70">
            Drop lead here
          </div>
        )}
      </div>
    </div>
  );
}

function SortableLeadCard({
  lead,
  onSelect,
}: {
  lead: LeadDto;
  onSelect: () => void;
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: `lead:${lead.id}`,
    data: { type: "lead", lead },
  });

  return (
    <div
      ref={setNodeRef}
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
      }}
      {...attributes}
      {...listeners}
      onClick={onSelect}
      className={cn(
        "cursor-pointer rounded-md border border-border bg-card p-3 text-left shadow-xs transition-colors hover:border-foreground/25",
        isDragging && "opacity-40"
      )}
    >
      <LeadCardContent lead={lead} />
    </div>
  );
}

function LeadCardContent({ lead }: { lead: LeadDto }) {
  const sourceLabel = SOURCE_LABELS[lead.source as LeadSource] ?? lead.source;
  return (
    <div className="space-y-2">
      <div className="space-y-0.5">
        <p className="truncate text-xs font-medium text-foreground">
          {lead.full_name}
        </p>
        {lead.company_name && (
          <p className="truncate text-[11px] text-muted-foreground">
            {lead.company_name}
          </p>
        )}
      </div>
      <div className="flex items-center justify-between gap-2 pt-0.5">
        <span className="font-mono text-[11px] font-medium text-foreground tabular-nums">
          {formatAed(lead.estimated_value_aed)}
        </span>
        <div className="flex items-center gap-1.5">
          {lead.ai_score !== null && (
            <span className="inline-flex items-center rounded border border-border bg-muted/40 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground tabular-nums">
              {lead.ai_score}
            </span>
          )}
          <span className="inline-flex items-center gap-1 rounded bg-muted/60 px-1.5 py-0.5 text-[10px] text-muted-foreground">
            {lead.source === "whatsapp" && <MessageSquare className="size-2.5" />}
            {sourceLabel}
          </span>
        </div>
      </div>
    </div>
  );
}
