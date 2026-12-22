"use client";

import * as React from "react";
import {
  DndContext,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  horizontalListSortingStrategy,
  useSortable,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { flexRender } from "@tanstack/react-table";
import {
  getCoreRowModel,
  getSortedRowModel,
  useLegacyTable,
  type LegacyColumnDef,
} from "@tanstack/react-table/legacy";
import { ArrowUpDown, GripVertical } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import type { LeadDto } from "@/lib/api-client";
import {
  formatAed,
  SOURCE_LABELS,
  STAGE_META,
  type LeadSource,
  type LeadStage,
} from "@/lib/crm-constants";
import { getStageLabel, type SectorManifest } from "@/lib/sector-blueprints";
import { cn } from "@/lib/utils";

interface LeadsTableProps {
  leads: LeadDto[];
  manifest: SectorManifest;
  columnOrder: string[];
  onColumnOrderChange: (nextOrder: string[]) => void;
  onSelectLead: (lead: LeadDto) => void;
}

export function LeadsTable({
  leads,
  manifest,
  columnOrder,
  onColumnOrderChange,
  onSelectLead,
}: LeadsTableProps) {
  const [sorting, setSorting] = React.useState<{ id: string; desc: boolean }[]>(
    []
  );

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } })
  );

  const columns = React.useMemo<LegacyColumnDef<LeadDto>[]>(
    () => [
      {
        id: "full_name",
        accessorKey: "full_name",
        header: manifest.record_label_singular,
        cell: (info) => (
          <span className="font-medium text-foreground">
            {String(info.getValue() ?? "")}
          </span>
        ),
      },
      {
        id: "company_name",
        accessorKey: "company_name",
        header: "Company",
        cell: (info) => (
          <span className="text-muted-foreground">
            {String(info.getValue() ?? "—")}
          </span>
        ),
      },
      {
        id: "stage",
        accessorKey: "stage",
        header: "Stage",
        cell: (info) => {
          const val = String(info.getValue() ?? "new") as LeadStage;
          const styleMeta = STAGE_META[val] ?? STAGE_META.new;
          const sectorMeta = getStageLabel(manifest, val);
          return (
            <Badge
              variant="outline"
              className={cn("h-5 px-2 text-[10px] font-medium", styleMeta.badgeClass)}
            >
              {sectorMeta.label}
            </Badge>
          );
        },
      },
      {
        id: "source",
        accessorKey: "source",
        header: "Source",
        cell: (info) => {
          const val = String(info.getValue() ?? "whatsapp") as LeadSource;
          return (
            <span className="text-xs text-muted-foreground">
              {SOURCE_LABELS[val] ?? val}
            </span>
          );
        },
      },
      {
        id: "estimated_value_aed",
        accessorKey: "estimated_value_aed",
        header: "Value (AED)",
        cell: (info) => (
          <span className="font-mono text-xs tabular-nums">
            {formatAed(Number(info.getValue() ?? 0))}
          </span>
        ),
      },
      {
        id: "ai_score",
        accessorKey: "ai_score",
        header: "Score",
        cell: (info) => {
          const score = info.getValue() as number | null;
          if (score === null || score === undefined) {
            return <span className="text-xs text-muted-foreground">—</span>;
          }
          return (
            <span className="font-mono text-xs tabular-nums">{score}</span>
          );
        },
      },
      {
        id: "updated_at",
        accessorKey: "updated_at",
        header: "Updated",
        cell: (info) => (
          <span className="font-mono text-[11px] text-muted-foreground">
            {new Date(String(info.getValue())).toLocaleDateString()}
          </span>
        ),
      },
    ],
    [manifest]
  );

  const table = useLegacyTable({
    data: leads,
    columns,
    state: { sorting, columnOrder },
    onSortingChange: setSorting,
    onColumnOrderChange: (updater) => {
      const next =
        typeof updater === "function" ? updater(columnOrder) : updater;
      onColumnOrderChange(next);
    },
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  });

  function handleDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const oldIdx = columnOrder.indexOf(String(active.id));
    const newIdx = columnOrder.indexOf(String(over.id));
    if (oldIdx !== -1 && newIdx !== -1) {
      onColumnOrderChange(arrayMove(columnOrder, oldIdx, newIdx));
    }
  }

  return (
    <div className="overflow-hidden rounded-lg border border-border bg-card">
      <div className="overflow-x-auto">
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragEnd={handleDragEnd}
        >
          <table className="w-full border-collapse text-left text-xs">
            <thead className="border-b border-border bg-muted/40">
              {table.getHeaderGroups().map((headerGroup) => (
                <tr key={headerGroup.id}>
                  <SortableContext
                    items={columnOrder}
                    strategy={horizontalListSortingStrategy}
                  >
                    {headerGroup.headers.map((header) => (
                      <DraggableTableHeader
                        key={header.id}
                        id={header.column.id}
                        onSort={header.column.getToggleSortingHandler()}
                      >
                        {flexRender(
                          header.column.columnDef.header,
                          header.getContext()
                        )}
                      </DraggableTableHeader>
                    ))}
                  </SortableContext>
                </tr>
              ))}
            </thead>
            <tbody className="divide-y divide-border/70">
              {table.getRowModel().rows.length === 0 ? (
                <tr>
                  <td
                    colSpan={columnOrder.length}
                    className="px-4 py-10 text-center text-xs text-muted-foreground"
                  >
                    No leads match your current filter.
                  </td>
                </tr>
              ) : (
                table.getRowModel().rows.map((row) => (
                  <tr
                    key={row.id}
                    onClick={() => onSelectLead(row.original)}
                    className="cursor-pointer transition-colors hover:bg-muted/40"
                  >
                    {row.getVisibleCells().map((cell) => (
                      <td key={cell.id} className="whitespace-nowrap px-3 py-2.5">
                        {flexRender(
                          cell.column.columnDef.cell,
                          cell.getContext()
                        )}
                      </td>
                    ))}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </DndContext>
      </div>
    </div>
  );
}

function DraggableTableHeader({
  id,
  onSort,
  children,
}: {
  id: string;
  onSort: ((event: unknown) => void) | undefined;
  children: React.ReactNode;
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id });

  return (
    <th
      ref={setNodeRef}
      style={{
        transform: CSS.Translate.toString(transform),
        transition,
      }}
      className={cn(
        "whitespace-nowrap px-3 py-2.5 text-[11px] font-medium text-muted-foreground select-none",
        isDragging && "bg-muted opacity-80"
      )}
    >
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          {...attributes}
          {...listeners}
          aria-label={`Reorder ${id} column`}
          className="cursor-grab text-muted-foreground/50 hover:text-foreground active:cursor-grabbing"
        >
          <GripVertical className="size-3" />
        </button>
        <button
          type="button"
          onClick={onSort}
          className="inline-flex items-center gap-1 hover:text-foreground"
        >
          {children}
          <ArrowUpDown className="size-3 opacity-50" />
        </button>
      </div>
    </th>
  );
}
