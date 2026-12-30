import type {
  BoardCanvasContent,
  BoardColumn,
  BoardItem,
  BoardItemPriority,
  BoardRiskLevel,
  BoardViewMode,
  CanvasSelectionContext,
} from "./types.ts";

export const BOARD_VIEW_MODES = ["kanban", "table", "timeline"] as const;
export const BOARD_PRIORITIES = ["low", "medium", "high", "urgent"] as const;
export const BOARD_RISK_LEVELS = ["low", "medium", "high"] as const;

export type BoardPresetId =
  | "delivery-kanban"
  | "risk-register"
  | "stakeholder-register"
  | "wbs-milestones";

export type BoardStarterPreset = {
  readonly id: BoardPresetId;
  readonly label: string;
  readonly description: string;
};

export const BOARD_STARTER_PRESETS: readonly BoardStarterPreset[] = [
  {
    id: "delivery-kanban",
    label: "Delivery Kanban",
    description: "Sprint delivery lanes with WIP limits and priorities",
  },
  {
    id: "risk-register",
    label: "Risk Register",
    description: "PMBOK risk tracking with risk level, owner, and mitigation",
  },
  {
    id: "stakeholder-register",
    label: "Stakeholder Register",
    description: "Engagement table across resistance to leading tiers",
  },
  {
    id: "wbs-milestones",
    label: "WBS Milestones",
    description: "Timeline schedule with start/due dates and dependencies",
  },
];

export type BoardPatchOp =
  | { readonly op: "addItem"; readonly item: BoardItem }
  | {
      readonly op: "updateItem";
      readonly itemId: string;
      readonly patch: Partial<Omit<BoardItem, "id">>;
    }
  | {
      readonly op: "moveItem";
      readonly itemId: string;
      readonly toColumnId: string;
      readonly toIndex?: number;
    }
  | { readonly op: "deleteItem"; readonly itemId: string }
  | { readonly op: "addColumn"; readonly column: BoardColumn }
  | {
      readonly op: "updateColumn";
      readonly columnId: string;
      readonly patch: Partial<Omit<BoardColumn, "id">>;
    }
  | {
      readonly op: "deleteColumn";
      readonly columnId: string;
      readonly moveItemsToColumnId?: string;
    }
  | { readonly op: "reorderColumns"; readonly columnIds: readonly string[] }
  | { readonly op: "setView"; readonly view: BoardViewMode };

export function isSafeExternalRefUrl(url: unknown): boolean {
  if (typeof url !== "string") return false;
  const trimmed = url.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:" && Boolean(parsed.hostname);
  } catch {
    return false;
  }
}

function sanitizeItem(item: BoardItem): BoardItem {
  const safeExternalRef =
    item.externalRef && isSafeExternalRefUrl(item.externalRef.url)
      ? item.externalRef
      : undefined;
  const { externalRef: _omit, ...rest } = item;
  return {
    ...rest,
    ...(safeExternalRef ? { externalRef: safeExternalRef } : {}),
  };
}

/**
 * 3-color DFS detecting self, direct, and transitive dependency cycles.
 * Returns true if any cycle exists among `items`.
 */
export function hasDependencyCycle(items: readonly BoardItem[]): boolean {
  const itemMap = new Map<string, BoardItem>();
  for (const item of items) {
    itemMap.set(item.id, item);
  }

  // 0 = unvisited, 1 = visiting, 2 = visited
  const state = new Map<string, 0 | 1 | 2>();

  const visit = (id: string): boolean => {
    const current = state.get(id) ?? 0;
    if (current === 1) return true;
    if (current === 2) return false;
    state.set(id, 1);

    const item = itemMap.get(id);
    if (item?.dependencies) {
      for (const depId of item.dependencies) {
        if (depId === id) return true;
        if (itemMap.has(depId) && visit(depId)) {
          return true;
        }
      }
    }

    state.set(id, 2);
    return false;
  };

  for (const item of items) {
    if ((state.get(item.id) ?? 0) === 0) {
      if (visit(item.id)) return true;
    }
  }
  return false;
}

export function applyBoardPatches(
  content: BoardCanvasContent,
  ops: readonly BoardPatchOp[],
): BoardCanvasContent {
  let columns: BoardColumn[] = [...content.columns];
  let items: BoardItem[] = [...content.items];
  let view: BoardViewMode = content.view;

  for (const op of ops) {
    switch (op.op) {
      case "setView": {
        view = op.view;
        break;
      }
      case "addColumn": {
        if (!columns.some((c) => c.id === op.column.id)) {
          columns = [...columns, op.column];
        }
        break;
      }
      case "updateColumn": {
        columns = columns.map((col) =>
          col.id === op.columnId ? { ...col, ...op.patch, id: col.id } : col,
        );
        break;
      }
      case "deleteColumn": {
        const remaining = columns.filter((c) => c.id !== op.columnId);
        if (remaining.length === 0) break;
        const fallbackColId =
          op.moveItemsToColumnId &&
          remaining.some((c) => c.id === op.moveItemsToColumnId)
            ? op.moveItemsToColumnId
            : remaining[0]!.id;
        columns = remaining;
        items = items.map((item) =>
          item.columnId === op.columnId
            ? { ...item, columnId: fallbackColId }
            : item,
        );
        break;
      }
      case "reorderColumns": {
        const byId = new Map(columns.map((c) => [c.id, c]));
        const next: BoardColumn[] = [];
        const seen = new Set<string>();
        for (const id of op.columnIds) {
          const col = byId.get(id);
          if (col && !seen.has(id)) {
            next.push(col);
            seen.add(id);
          }
        }
        for (const col of columns) {
          if (!seen.has(col.id)) next.push(col);
        }
        columns = next;
        break;
      }
      case "addItem": {
        const targetColumnId = columns.some((c) => c.id === op.item.columnId)
          ? op.item.columnId
          : (columns[0]?.id ?? op.item.columnId);
        const cleaned = sanitizeItem({ ...op.item, columnId: targetColumnId });
        const withoutDup = items.filter((i) => i.id !== cleaned.id);
        const candidate = [...withoutDup, cleaned];
        if (hasDependencyCycle(candidate)) {
          throw new Error(
            `Adding item "${cleaned.title}" would introduce a dependency cycle.`,
          );
        }
        items = candidate;
        break;
      }
      case "updateItem": {
        const exists = items.some((i) => i.id === op.itemId);
        if (!exists) break;
        const candidate = items.map((item) => {
          if (item.id !== op.itemId) return item;
          const merged: BoardItem = {
            ...item,
            ...op.patch,
            id: item.id,
            columnId:
              op.patch.columnId &&
              columns.some((c) => c.id === op.patch.columnId)
                ? op.patch.columnId
                : item.columnId,
          };
          return sanitizeItem(merged);
        });
        if (op.patch.dependencies !== undefined && hasDependencyCycle(candidate)) {
          throw new Error(
            `Updating dependencies on "${op.itemId}" would introduce a cycle.`,
          );
        }
        items = candidate;
        break;
      }
      case "moveItem": {
        const sourceIdx = items.findIndex((i) => i.id === op.itemId);
        if (sourceIdx === -1) break;
        if (!columns.some((c) => c.id === op.toColumnId)) break;

        const moving = { ...items[sourceIdx]!, columnId: op.toColumnId };
        const rest = items.filter((i) => i.id !== op.itemId);

        if (op.toIndex === undefined) {
          items = [...rest, moving];
          break;
        }

        // Insert relative to target column's existing items
        const colPositions: number[] = [];
        rest.forEach((item, idx) => {
          if (item.columnId === op.toColumnId) colPositions.push(idx);
        });

        const clampedColIdx = Math.max(
          0,
          Math.min(op.toIndex, colPositions.length),
        );
        let insertAt: number;
        if (colPositions.length === 0) {
          insertAt = rest.length;
        } else if (clampedColIdx >= colPositions.length) {
          insertAt = colPositions[colPositions.length - 1]! + 1;
        } else {
          insertAt = colPositions[clampedColIdx]!;
        }
        const next = [...rest];
        next.splice(insertAt, 0, moving);
        items = next;
        break;
      }
      case "deleteItem": {
        items = items
          .filter((i) => i.id !== op.itemId)
          .map((item) => {
            if (!item.dependencies?.includes(op.itemId)) return item;
            const filtered = item.dependencies.filter((d) => d !== op.itemId);
            return {
              ...item,
              dependencies: filtered.length > 0 ? filtered : undefined,
            };
          });
        break;
      }
    }
  }

  return {
    kind: "board",
    view,
    columns,
    items,
  };
}

function isoDateOffset(baseDate: Date, daysOffset: number): string {
  const d = new Date(baseDate.getTime() + daysOffset * 86_400_000);
  return d.toISOString().slice(0, 10);
}

export function createBoardFromPreset(
  presetId: BoardPresetId,
  baseDate = new Date(),
): BoardCanvasContent {
  switch (presetId) {
    case "delivery-kanban":
      return {
        kind: "board",
        view: "kanban",
        columns: [
          { id: "backlog", title: "Backlog" },
          { id: "in-progress", title: "In Progress", wipLimit: 3 },
          { id: "review", title: "Review", wipLimit: 2 },
          { id: "done", title: "Done" },
        ],
        items: [
          {
            id: "task-1",
            columnId: "backlog",
            title: "Define acceptance criteria",
            priority: "high",
            tags: ["scope"],
            dueDate: isoDateOffset(baseDate, 7),
          },
          {
            id: "task-2",
            columnId: "in-progress",
            title: "Implement API integration",
            priority: "urgent",
            tags: ["backend"],
            startDate: isoDateOffset(baseDate, -2),
            dueDate: isoDateOffset(baseDate, 5),
          },
          {
            id: "task-3",
            columnId: "review",
            title: "Draft launch checklist",
            priority: "medium",
            tags: ["ops"],
            dueDate: isoDateOffset(baseDate, 3),
          },
        ],
      };

    case "risk-register":
      return {
        kind: "board",
        view: "kanban",
        columns: [
          { id: "identified", title: "Identified", color: "#f59e0b" },
          { id: "mitigating", title: "Mitigating", color: "#3b82f6" },
          { id: "monitoring", title: "Monitoring", color: "#8b5cf6" },
          { id: "closed", title: "Closed", color: "#10b981" },
        ],
        items: [
          {
            id: "risk-1",
            columnId: "identified",
            title: "Third-party API rate limits",
            description: "External quota could throttle peak batch sync jobs.",
            riskLevel: "high",
            priority: "high",
            tags: ["technical", "external"],
            dueDate: isoDateOffset(baseDate, 10),
          },
          {
            id: "risk-2",
            columnId: "mitigating",
            title: "Data migration downtime window",
            description: "Run dry-run migration in staging and prepare rollback snapshot.",
            riskLevel: "medium",
            priority: "urgent",
            tags: ["infra"],
            startDate: isoDateOffset(baseDate, -1),
            dueDate: isoDateOffset(baseDate, 6),
          },
          {
            id: "risk-3",
            columnId: "monitoring",
            title: "Stakeholder approval delays",
            description: "Security and legal reviews scheduled ahead of release freeze.",
            riskLevel: "low",
            priority: "medium",
            tags: ["governance"],
            dueDate: isoDateOffset(baseDate, 14),
          },
        ],
      };

    case "stakeholder-register":
      return {
        kind: "board",
        view: "table",
        columns: [
          { id: "resistant", title: "Unaware / Resistant" },
          { id: "neutral", title: "Neutral" },
          { id: "supportive", title: "Supportive" },
          { id: "leading", title: "Leading" },
        ],
        items: [
          {
            id: "sh-1",
            columnId: "leading",
            title: "Executive Sponsor",
            description: "Owns budget sign-off and quarterly steering updates.",
            priority: "urgent",
            tags: ["sponsor"],
          },
          {
            id: "sh-2",
            columnId: "supportive",
            title: "Product Lead",
            description: "Co-designs requirements and prioritizes backlog.",
            priority: "high",
            tags: ["product"],
          },
          {
            id: "sh-3",
            columnId: "neutral",
            title: "Security & Compliance",
            description: "Requires threat model and SSO audit before rollout.",
            riskLevel: "medium",
            priority: "high",
            tags: ["compliance"],
          },
          {
            id: "sh-4",
            columnId: "resistant",
            title: "Legacy Operations Team",
            description: "Schedule training workshop and parallel run plan.",
            riskLevel: "high",
            priority: "medium",
            tags: ["change-mgmt"],
          },
        ],
      };

    case "wbs-milestones":
      return {
        kind: "board",
        view: "timeline",
        columns: [
          { id: "planned", title: "Planned" },
          { id: "active", title: "Active" },
          { id: "at-risk", title: "At Risk" },
          { id: "complete", title: "Complete" },
        ],
        items: [
          {
            id: "m-1",
            columnId: "complete",
            title: "1.0 Discovery & Charter",
            priority: "high",
            startDate: isoDateOffset(baseDate, -14),
            dueDate: isoDateOffset(baseDate, -7),
          },
          {
            id: "m-2",
            columnId: "active",
            title: "2.0 Architecture & Prototype",
            priority: "urgent",
            startDate: isoDateOffset(baseDate, -6),
            dueDate: isoDateOffset(baseDate, 7),
            dependencies: ["m-1"],
          },
          {
            id: "m-3",
            columnId: "planned",
            title: "3.0 Pilot Rollout",
            priority: "high",
            startDate: isoDateOffset(baseDate, 8),
            dueDate: isoDateOffset(baseDate, 21),
            dependencies: ["m-2"],
          },
          {
            id: "m-4",
            columnId: "planned",
            title: "4.0 Production Launch & Handover",
            priority: "medium",
            startDate: isoDateOffset(baseDate, 22),
            dueDate: isoDateOffset(baseDate, 30),
            dependencies: ["m-3"],
          },
        ],
      };
  }
}

export function isBoardItemOverdue(
  item: BoardItem,
  todayIso = new Date().toISOString().slice(0, 10),
  doneColumnIds?: ReadonlySet<string>,
): boolean {
  if (!item.dueDate) return false;
  if (doneColumnIds?.has(item.columnId)) return false;
  return item.dueDate < todayIso;
}

export type BoardTimelineEntry = {
  readonly item: BoardItem;
  readonly startMs: number;
  readonly endMs: number;
  readonly leftPct: number;
  readonly widthPct: number;
};

export function computeBoardTimelineRange(
  items: readonly BoardItem[],
): {
  readonly minDate: string;
  readonly maxDate: string;
  readonly totalDays: number;
  readonly entries: readonly BoardTimelineEntry[];
  readonly undatedItems: readonly BoardItem[];
} {
  const dated: { item: BoardItem; startMs: number; endMs: number }[] = [];
  const undatedItems: BoardItem[] = [];

  for (const item of items) {
    const startStr = item.startDate ?? item.dueDate;
    const endStr = item.dueDate ?? item.startDate;
    if (!startStr || !endStr) {
      undatedItems.push(item);
      continue;
    }
    const rawStart = Date.parse(`${startStr}T00:00:00Z`);
    const rawEnd = Date.parse(`${endStr}T00:00:00Z`);
    if (!Number.isFinite(rawStart) || !Number.isFinite(rawEnd)) {
      undatedItems.push(item);
      continue;
    }
    const startMs = Math.min(rawStart, rawEnd);
    const endMs = Math.max(rawStart, rawEnd) + 86_400_000;
    dated.push({ item, startMs, endMs });
  }

  if (dated.length === 0) {
    const today = new Date().toISOString().slice(0, 10);
    return {
      minDate: today,
      maxDate: today,
      totalDays: 1,
      entries: [],
      undatedItems,
    };
  }

  let minMs = dated[0]!.startMs;
  let maxMs = dated[0]!.endMs;
  for (const d of dated) {
    if (d.startMs < minMs) minMs = d.startMs;
    if (d.endMs > maxMs) maxMs = d.endMs;
  }

  const spanMs = Math.max(86_400_000, maxMs - minMs);
  const totalDays = Math.max(1, Math.round(spanMs / 86_400_000));

  const entries: BoardTimelineEntry[] = dated
    .sort((a, b) => a.startMs - b.startMs)
    .map((d) => ({
      item: d.item,
      startMs: d.startMs,
      endMs: d.endMs,
      leftPct: ((d.startMs - minMs) / spanMs) * 100,
      widthPct: Math.max(4, ((d.endMs - d.startMs) / spanMs) * 100),
    }));

  return {
    minDate: new Date(minMs).toISOString().slice(0, 10),
    maxDate: new Date(maxMs - 86_400_000).toISOString().slice(0, 10),
    totalDays,
    entries,
    undatedItems,
  };
}

function escapeCsvCell(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

export function boardToCsv(content: BoardCanvasContent): string {
  const colTitles = new Map(content.columns.map((c) => [c.id, c.title]));
  const header = [
    "Title",
    "Column",
    "Owner",
    "Priority",
    "Risk",
    "Start Date",
    "Due Date",
    "Tags",
    "Dependencies",
    "External URL",
  ];
  const rows = content.items.map((item) => [
    item.title,
    colTitles.get(item.columnId) ?? item.columnId,
    item.owner ?? "",
    item.priority ?? "",
    item.riskLevel ?? "",
    item.startDate ?? "",
    item.dueDate ?? "",
    (item.tags ?? []).join("; "),
    (item.dependencies ?? []).join("; "),
    item.externalRef && isSafeExternalRefUrl(item.externalRef.url)
      ? item.externalRef.url
      : "",
  ]);
  return [header, ...rows]
    .map((row) => row.map(escapeCsvCell).join(","))
    .join("\n");
}

function escapeMdCell(value: string): string {
  return value.replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
}

export function boardToMarkdownTable(content: BoardCanvasContent): string {
  const colTitles = new Map(content.columns.map((c) => [c.id, c.title]));
  const header = "| Title | Status | Owner | Priority | Risk | Start | Due |";
  const sep = "| --- | --- | --- | --- | --- | --- | --- |";
  const rows = content.items.map((item) =>
    `| ${[
      item.title,
      colTitles.get(item.columnId) ?? item.columnId,
      item.owner ?? "—",
      item.priority ?? "—",
      item.riskLevel ?? "—",
      item.startDate ?? "—",
      item.dueDate ?? "—",
    ]
      .map(escapeMdCell)
      .join(" | ")} |`,
  );
  return [header, sep, ...rows].join("\n");
}

export function summarizeBoardSelection(
  content: BoardCanvasContent,
  selectedItemId?: string | null,
): CanvasSelectionContext {
  const counts = content.columns
    .map((col) => {
      const count = content.items.filter((i) => i.columnId === col.id).length;
      return `${col.title}: ${count}`;
    })
    .join(", ");

  const selected = selectedItemId
    ? content.items.find((i) => i.id === selectedItemId) ?? null
    : null;

  if (selected) {
    const colTitle =
      content.columns.find((c) => c.id === selected.columnId)?.title ??
      selected.columnId;
    return {
      summary: `${content.view} · ${selected.title} (${colTitle})`,
      text: [
        `Item: ${selected.title} (id: ${selected.id})`,
        `Column: ${colTitle}`,
        selected.owner ? `Owner: ${selected.owner}` : null,
        selected.priority ? `Priority: ${selected.priority}` : null,
        selected.riskLevel ? `Risk: ${selected.riskLevel}` : null,
        selected.dueDate ? `Due: ${selected.dueDate}` : null,
        selected.description ? `Description: ${selected.description}` : null,
        `Board totals — ${counts}`,
      ]
        .filter(Boolean)
        .join("\n"),
    };
  }

  return {
    summary: `${content.view} view · ${content.items.length} item${content.items.length === 1 ? "" : "s"}`,
    text: `View: ${content.view}. Columns — ${counts || "none"}.`,
  };
}

export function formatPriorityLabel(priority?: BoardItemPriority): string {
  switch (priority) {
    case "urgent":
      return "Urgent";
    case "high":
      return "High";
    case "medium":
      return "Medium";
    case "low":
      return "Low";
    default:
      return "None";
  }
}

export function formatRiskLabel(risk?: BoardRiskLevel): string {
  switch (risk) {
    case "high":
      return "High risk";
    case "medium":
      return "Medium risk";
    case "low":
      return "Low risk";
    default:
      return "None";
  }
}
