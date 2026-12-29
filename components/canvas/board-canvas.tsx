"use client";

import { useEffect, useMemo, useState, type DragEvent } from "react";
import {
  AlertTriangleIcon,
  CalendarIcon,
  CheckIcon,
  CopyIcon,
  DownloadIcon,
  ExternalLinkIcon,
  FileTextIcon,
  GanttChartIcon,
  KanbanIcon,
  Link2Icon,
  PlusIcon,
  SearchIcon,
  SendIcon,
  SparklesIcon,
  TableIcon,
  Trash2Icon,
} from "lucide-react";
import type { CanvasEditorProps } from "@/components/canvas/registry";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  BOARD_PRIORITIES,
  BOARD_RISK_LEVELS,
  BOARD_STARTER_PRESETS,
  applyBoardPatches,
  boardToCsv,
  boardToMarkdownTable,
  computeBoardTimelineRange,
  createBoardFromPreset,
  formatPriorityLabel,
  formatRiskLabel,
  hasDependencyCycle,
  isBoardItemOverdue,
  isSafeExternalRefUrl,
  summarizeBoardSelection,
  type BoardPresetId,
} from "@/lib/canvas/board-schema";
import type {
  BoardCanvasContent,
  BoardItem,
  BoardItemPriority,
  BoardRiskLevel,
  BoardViewMode,
} from "@/lib/canvas/types";
import { cn } from "@/lib/utils";

const PRIORITY_BADGE_CLASS: Record<BoardItemPriority, string> = {
  urgent: "border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-300",
  high: "border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300",
  medium: "border-sky-500/40 bg-sky-500/15 text-sky-700 dark:text-sky-300",
  low: "border-border bg-muted/60 text-muted-foreground",
};

const RISK_BADGE_CLASS: Record<BoardRiskLevel, string> = {
  high: "border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300",
  medium: "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300",
  low: "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
};

function downloadText(text: string, filename: string, mime: string) {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function toSafeFilename(title: string, ext: string): string {
  const base = title
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return `${base || "board"}.${ext}`;
}

export default function BoardCanvas({
  activeVersion,
  artifact,
  onAskEve,
  onChangeContent,
  onCrossArtifactAction,
  onSelectionChange,
}: CanvasEditorProps) {
  const content = activeVersion.content as BoardCanvasContent;
  const [searchQuery, setSearchQuery] = useState("");
  const [priorityFilter, setPriorityFilter] = useState<string>("all");
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [addingInColumnId, setAddingInColumnId] = useState<string | null>(null);
  const [newItemTitle, setNewItemTitle] = useState("");
  const [draggingItemId, setDraggingItemId] = useState<string | null>(null);
  const [dropColumnId, setDropColumnId] = useState<string | null>(null);
  const [copiedMd, setCopiedMd] = useState(false);
  const [depError, setDepError] = useState<string | null>(null);
  const [tagDraft, setTagDraft] = useState("");

  const selectedItem = useMemo(
    () => content.items.find((item) => item.id === selectedItemId) ?? null,
    [content.items, selectedItemId],
  );

  useEffect(() => {
    setDepError(null);
    setTagDraft((selectedItem?.tags ?? []).join(", "));
  }, [selectedItem?.id, selectedItem?.tags]);

  useEffect(() => {
    onSelectionChange?.(summarizeBoardSelection(content, selectedItemId));
  }, [content, onSelectionChange, selectedItemId]);

  const doneColumnIds = useMemo(
    () =>
      new Set(
        content.columns
          .filter((col) => /^(done|closed|complete|completed)$/i.test(col.title.trim()))
          .map((col) => col.id),
      ),
    [content.columns],
  );

  const todayIso = useMemo(() => new Date().toISOString().slice(0, 10), []);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return content.items.filter((item) => {
      if (priorityFilter !== "all" && item.priority !== priorityFilter) {
        return false;
      }
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        (item.owner?.toLowerCase().includes(q) ?? false) ||
        (item.tags?.some((tag) => tag.toLowerCase().includes(q)) ?? false) ||
        (item.description?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [content.items, priorityFilter, searchQuery]);

  const timeline = useMemo(
    () => computeBoardTimelineRange(filteredItems),
    [filteredItems],
  );

  const columnTitleMap = useMemo(
    () => new Map(content.columns.map((c) => [c.id, c.title])),
    [content.columns],
  );

  const handleSetView = (view: BoardViewMode) => {
    onChangeContent(applyBoardPatches(content, [{ op: "setView", view }]));
  };

  const handleApplyPreset = (presetId: BoardPresetId) => {
    onChangeContent(
      createBoardFromPreset(presetId),
      `Loaded ${BOARD_STARTER_PRESETS.find((p) => p.id === presetId)?.label ?? presetId} preset`,
    );
  };

  const handleAddItem = (columnId: string) => {
    const title = newItemTitle.trim();
    if (!title) return;
    const item: BoardItem = {
      id: `item-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      columnId,
      title,
      priority: "medium",
    };
    onChangeContent(applyBoardPatches(content, [{ op: "addItem", item }]));
    setNewItemTitle("");
    setAddingInColumnId(null);
  };

  const handleUpdateItem = (
    itemId: string,
    patch: Partial<Omit<BoardItem, "id">>,
  ) => {
    try {
      setDepError(null);
      onChangeContent(
        applyBoardPatches(content, [{ op: "updateItem", itemId, patch }]),
      );
    } catch (error) {
      setDepError(
        error instanceof Error ? error.message : "Invalid item update.",
      );
    }
  };

  const handleMoveItem = (itemId: string, toColumnId: string) => {
    onChangeContent(
      applyBoardPatches(content, [{ op: "moveItem", itemId, toColumnId }]),
    );
  };

  const handleDeleteItem = (itemId: string) => {
    onChangeContent(applyBoardPatches(content, [{ op: "deleteItem", itemId }]));
    if (selectedItemId === itemId) setSelectedItemId(null);
  };

  const handleToggleDependency = (item: BoardItem, depId: string) => {
    const current = item.dependencies ?? [];
    const nextDeps = current.includes(depId)
      ? current.filter((d) => d !== depId)
      : [...current, depId];
    const candidate = content.items.map((i) =>
      i.id === item.id
        ? { ...i, dependencies: nextDeps.length > 0 ? nextDeps : undefined }
        : i,
    );
    if (hasDependencyCycle(candidate)) {
      setDepError("Cannot add dependency: this would create a circular cycle.");
      return;
    }
    handleUpdateItem(item.id, {
      dependencies: nextDeps.length > 0 ? nextDeps : undefined,
    });
  };

  const handleDropOnColumn = (
    event: DragEvent<HTMLDivElement>,
    columnId: string,
  ) => {
    event.preventDefault();
    const droppedId = event.dataTransfer.getData("text/plain") || draggingItemId;
    setDraggingItemId(null);
    setDropColumnId(null);
    if (droppedId) {
      handleMoveItem(droppedId, columnId);
    }
  };

  const handleCopyMarkdown = async () => {
    const md = boardToMarkdownTable(content);
    await navigator.clipboard.writeText(md);
    setCopiedMd(true);
    window.setTimeout(() => setCopiedMd(false), 1800);
  };

  const triggerSyncPrompt = (provider: "Linear" | "Shortcut" | "Notion") => {
    onAskEve?.(
      `Sync the items from the "${artifact.title}" board artifact (artifactId: ${artifact.id}) to ${provider}, creating or updating records and recording their externalRef links using canvas_update_artifact.`,
    );
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* Toolbar */}
      <div className="canvas-no-print flex flex-wrap items-center justify-between gap-2 border-b border-border/70 bg-muted/20 px-2.5 py-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          {/* View switcher */}
          <div className="flex items-center gap-0.5 rounded-md border border-border/70 bg-background p-0.5">
            {(
              [
                { id: "kanban", label: "Kanban", Icon: KanbanIcon },
                { id: "table", label: "Table", Icon: TableIcon },
                { id: "timeline", label: "Timeline", Icon: GanttChartIcon },
              ] as const
            ).map(({ id, label, Icon }) => (
              <Button
                className="h-6 gap-1 px-2 text-[11px]"
                key={id}
                onClick={() => handleSetView(id)}
                size="xs"
                type="button"
                variant={content.view === id ? "secondary" : "ghost"}
              >
                <Icon className="size-3" />
                {label}
              </Button>
            ))}
          </div>

          {/* Search */}
          <div className="relative flex items-center">
            <SearchIcon className="pointer-events-none absolute left-2 size-3 text-muted-foreground" />
            <Input
              aria-label="Filter board items"
              className="h-7 w-36 bg-background pl-6 text-[11px] sm:w-44"
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder="Filter…"
              value={searchQuery}
            />
          </div>

          {/* Priority filter */}
          <Select onValueChange={setPriorityFilter} value={priorityFilter}>
            <SelectTrigger className="h-7 w-28 text-[11px]">
              <SelectValue placeholder="Priority" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All priorities</SelectItem>
              {BOARD_PRIORITIES.map((p) => (
                <SelectItem key={p} value={p}>
                  {formatPriorityLabel(p)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="flex flex-wrap items-center gap-1">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="xs" type="button" variant="outline">
                Presets
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-60">
              {BOARD_STARTER_PRESETS.map((preset) => (
                <DropdownMenuItem
                  key={preset.id}
                  onSelect={() => handleApplyPreset(preset.id)}
                >
                  <div className="min-w-0">
                    <div className="text-xs font-medium">{preset.label}</div>
                    <div className="truncate text-[11px] text-muted-foreground">
                      {preset.description}
                    </div>
                  </div>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>

          {onAskEve ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="xs" type="button" variant="outline">
                  <SendIcon className="size-3" />
                  Sync
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-44">
                <DropdownMenuItem onSelect={() => triggerSyncPrompt("Linear")}>
                  Sync to Linear
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => triggerSyncPrompt("Shortcut")}>
                  Sync to Shortcut
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => triggerSyncPrompt("Notion")}>
                  Sync to Notion
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="xs" type="button" variant="outline">
                <DownloadIcon className="size-3" />
                Export
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-44">
              <DropdownMenuItem
                onSelect={() =>
                  downloadText(
                    boardToCsv(content),
                    toSafeFilename(artifact.title, "csv"),
                    "text/csv;charset=utf-8",
                  )
                }
              >
                <DownloadIcon className="size-3.5" />
                Download .csv
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => void handleCopyMarkdown()}>
                {copiedMd ? (
                  <CheckIcon className="size-3.5 text-emerald-500" />
                ) : (
                  <CopyIcon className="size-3.5" />
                )}
                {copiedMd ? "Copied table" : "Copy Markdown"}
              </DropdownMenuItem>
              {onCrossArtifactAction ? (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    onSelect={() =>
                      void onCrossArtifactAction({
                        type: "board_to_document",
                        title: `${artifact.title} — Register`,
                        markdown: `# ${artifact.title}\n\n${boardToMarkdownTable(content)}\n`,
                      })
                    }
                  >
                    <FileTextIcon className="size-3.5" />
                    Send to Document
                  </DropdownMenuItem>
                </>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      {/* Empty starter banner */}
      {content.items.length === 0 ? (
        <div className="border-b border-border/60 bg-muted/15 px-3 py-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs text-muted-foreground">
              Start with a template or add cards directly below:
            </span>
            <div className="flex flex-wrap gap-1.5">
              {BOARD_STARTER_PRESETS.map((preset) => (
                <Button
                  className="h-6 text-[11px]"
                  key={preset.id}
                  onClick={() => handleApplyPreset(preset.id)}
                  size="xs"
                  type="button"
                  variant="secondary"
                >
                  {preset.label}
                </Button>
              ))}
            </div>
          </div>
        </div>
      ) : null}

      {/* Main view area */}
      {content.view === "kanban" ? (
        <div className="flex min-h-0 flex-1 gap-3 overflow-x-auto overflow-y-auto p-3">
          {content.columns.map((column) => {
            const colItems = filteredItems.filter(
              (item) => item.columnId === column.id,
            );
            const isOverWip =
              column.wipLimit !== undefined && colItems.length > column.wipLimit;
            const isDropTarget = dropColumnId === column.id;

            return (
              <div
                className={cn(
                  "flex w-64 shrink-0 flex-col rounded-lg border bg-muted/20 transition-colors",
                  isDropTarget ? "border-foreground/50 bg-muted/40" : "border-border/70",
                )}
                key={column.id}
                onDragLeave={() => {
                  if (dropColumnId === column.id) setDropColumnId(null);
                }}
                onDragOver={(event) => {
                  event.preventDefault();
                  setDropColumnId(column.id);
                }}
                onDrop={(event) => handleDropOnColumn(event, column.id)}
              >
                <div className="flex items-center justify-between gap-2 border-b border-border/60 px-3 py-2">
                  <div className="flex min-w-0 items-center gap-1.5">
                    {column.color ? (
                      <span
                        className="size-2 shrink-0 rounded-full"
                        style={{ backgroundColor: column.color }}
                      />
                    ) : null}
                    <span className="truncate text-xs font-semibold">
                      {column.title}
                    </span>
                  </div>
                  <Badge
                    className={cn(
                      "px-1.5 py-0 text-[10px]",
                      isOverWip &&
                        "border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-300",
                    )}
                    variant="outline"
                  >
                    {colItems.length}
                    {column.wipLimit !== undefined ? `/${column.wipLimit}` : ""}
                  </Badge>
                </div>

                <div className="flex flex-1 flex-col gap-2 overflow-y-auto p-2">
                  {colItems.map((item) => {
                    const overdue = isBoardItemOverdue(
                      item,
                      todayIso,
                      doneColumnIds,
                    );
                    const safeUrl =
                      item.externalRef && isSafeExternalRefUrl(item.externalRef.url)
                        ? item.externalRef.url
                        : null;

                    return (
                      <div
                        className={cn(
                          "cursor-grab rounded-md border border-border/80 bg-card p-2.5 shadow-2xs transition-colors hover:border-foreground/30 active:cursor-grabbing",
                          draggingItemId === item.id && "opacity-50",
                        )}
                        draggable
                        key={item.id}
                        onClick={() => setSelectedItemId(item.id)}
                        onDragEnd={() => {
                          setDraggingItemId(null);
                          setDropColumnId(null);
                        }}
                        onDragStart={(event) => {
                          setDraggingItemId(item.id);
                          event.dataTransfer.setData("text/plain", item.id);
                        }}
                      >
                        <p className="text-xs font-medium leading-snug text-foreground">
                          {item.title}
                        </p>

                        <div className="mt-2 flex flex-wrap items-center gap-1">
                          {item.priority ? (
                            <span
                              className={cn(
                                "rounded border px-1.5 py-0.5 text-[10px] font-medium",
                                PRIORITY_BADGE_CLASS[item.priority],
                              )}
                            >
                              {formatPriorityLabel(item.priority)}
                            </span>
                          ) : null}
                          {item.riskLevel ? (
                            <span
                              className={cn(
                                "rounded border px-1.5 py-0.5 text-[10px] font-medium",
                                RISK_BADGE_CLASS[item.riskLevel],
                              )}
                            >
                              {formatRiskLabel(item.riskLevel)}
                            </span>
                          ) : null}
                          {item.dueDate ? (
                            <span
                              className={cn(
                                "inline-flex items-center gap-0.5 rounded border px-1.5 py-0.5 font-mono text-[10px]",
                                overdue
                                  ? "border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300"
                                  : "border-border/70 text-muted-foreground",
                              )}
                            >
                              <CalendarIcon className="size-2.5" />
                              {item.dueDate}
                            </span>
                          ) : null}
                        </div>

                        {item.owner || safeUrl || (item.dependencies?.length ?? 0) > 0 ? (
                          <div className="mt-2 flex items-center justify-between gap-2 text-[10px] text-muted-foreground">
                            <span className="truncate">{item.owner || ""}</span>
                            <div className="flex shrink-0 items-center gap-1.5">
                              {(item.dependencies?.length ?? 0) > 0 ? (
                                <span className="inline-flex items-center gap-0.5">
                                  <Link2Icon className="size-2.5" />
                                  {item.dependencies!.length}
                                </span>
                              ) : null}
                              {safeUrl && item.externalRef ? (
                                <a
                                  className="inline-flex items-center gap-0.5 underline hover:text-foreground"
                                  href={safeUrl}
                                  onClick={(e) => e.stopPropagation()}
                                  rel="noopener noreferrer"
                                  target="_blank"
                                >
                                  {item.externalRef.id}
                                  <ExternalLinkIcon className="size-2.5" />
                                </a>
                              ) : null}
                            </div>
                          </div>
                        ) : null}
                      </div>
                    );
                  })}

                  {addingInColumnId === column.id ? (
                    <form
                      className="space-y-1.5 rounded-md border border-border bg-background p-2"
                      onSubmit={(event) => {
                        event.preventDefault();
                        handleAddItem(column.id);
                      }}
                    >
                      <Input
                        autoFocus
                        className="h-7 text-xs"
                        onChange={(event) => setNewItemTitle(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === "Escape") {
                            setAddingInColumnId(null);
                            setNewItemTitle("");
                          }
                        }}
                        placeholder="Card title…"
                        value={newItemTitle}
                      />
                      <div className="flex items-center gap-1">
                        <Button className="h-6 text-[11px]" size="xs" type="submit">
                          Add
                        </Button>
                        <Button
                          className="h-6 text-[11px]"
                          onClick={() => {
                            setAddingInColumnId(null);
                            setNewItemTitle("");
                          }}
                          size="xs"
                          type="button"
                          variant="ghost"
                        >
                          Cancel
                        </Button>
                      </div>
                    </form>
                  ) : (
                    <button
                      className="flex w-full cursor-pointer items-center gap-1 rounded-md px-2 py-1.5 text-left text-[11px] text-muted-foreground transition-colors hover:bg-muted/70 hover:text-foreground"
                      onClick={() => {
                        setAddingInColumnId(column.id);
                        setNewItemTitle("");
                      }}
                      type="button"
                    >
                      <PlusIcon className="size-3.5" />
                      Add item
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      ) : content.view === "table" ? (
        <div className="min-h-0 flex-1 overflow-auto p-3">
          <div className="overflow-x-auto rounded-lg border border-border">
            <table className="w-full min-w-[720px] border-collapse text-left text-xs">
              <thead className="border-b border-border bg-muted/40 text-[11px] font-medium text-muted-foreground">
                <tr>
                  <th className="px-2.5 py-2">Title</th>
                  <th className="w-36 px-2 py-2">Status</th>
                  <th className="w-32 px-2 py-2">Owner</th>
                  <th className="w-28 px-2 py-2">Priority</th>
                  <th className="w-28 px-2 py-2">Risk</th>
                  <th className="w-32 px-2 py-2">Start</th>
                  <th className="w-32 px-2 py-2">Due</th>
                  <th className="w-16 px-2 py-2" />
                </tr>
              </thead>
              <tbody>
                {filteredItems.map((item) => (
                  <tr
                    className="border-b border-border/60 last:border-0 hover:bg-muted/20"
                    key={item.id}
                  >
                    <td className="px-2 py-1.5">
                      <Input
                        className="h-7 border-transparent bg-transparent px-1.5 text-xs shadow-none hover:border-border focus-visible:border-border focus-visible:bg-background"
                        onChange={(event) =>
                          handleUpdateItem(item.id, { title: event.target.value })
                        }
                        value={item.title}
                      />
                    </td>
                    <td className="px-2 py-1.5">
                      <Select
                        onValueChange={(colId) => handleMoveItem(item.id, colId)}
                        value={item.columnId}
                      >
                        <SelectTrigger className="h-7 text-[11px]">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {content.columns.map((col) => (
                            <SelectItem key={col.id} value={col.id}>
                              {col.title}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </td>
                    <td className="px-2 py-1.5">
                      <Input
                        className="h-7 border-transparent bg-transparent px-1.5 text-xs shadow-none hover:border-border focus-visible:border-border focus-visible:bg-background"
                        onChange={(event) =>
                          handleUpdateItem(item.id, {
                            owner: event.target.value || undefined,
                          })
                        }
                        placeholder="Owner"
                        value={item.owner ?? ""}
                      />
                    </td>
                    <td className="px-2 py-1.5">
                      <Select
                        onValueChange={(val) =>
                          handleUpdateItem(item.id, {
                            priority: val === "none" ? undefined : (val as BoardItemPriority),
                          })
                        }
                        value={item.priority ?? "none"}
                      >
                        <SelectTrigger className="h-7 text-[11px]">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="none">—</SelectItem>
                          {BOARD_PRIORITIES.map((p) => (
                            <SelectItem key={p} value={p}>
                              {formatPriorityLabel(p)}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </td>
                    <td className="px-2 py-1.5">
                      <Select
                        onValueChange={(val) =>
                          handleUpdateItem(item.id, {
                            riskLevel: val === "none" ? undefined : (val as BoardRiskLevel),
                          })
                        }
                        value={item.riskLevel ?? "none"}
                      >
                        <SelectTrigger className="h-7 text-[11px]">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="none">—</SelectItem>
                          {BOARD_RISK_LEVELS.map((r) => (
                            <SelectItem key={r} value={r}>
                              {formatRiskLabel(r)}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </td>
                    <td className="px-2 py-1.5">
                      <Input
                        className="h-7 font-mono text-[11px]"
                        onChange={(event) =>
                          handleUpdateItem(item.id, {
                            startDate: event.target.value || undefined,
                          })
                        }
                        type="date"
                        value={item.startDate ?? ""}
                      />
                    </td>
                    <td className="px-2 py-1.5">
                      <Input
                        className="h-7 font-mono text-[11px]"
                        onChange={(event) =>
                          handleUpdateItem(item.id, {
                            dueDate: event.target.value || undefined,
                          })
                        }
                        type="date"
                        value={item.dueDate ?? ""}
                      />
                    </td>
                    <td className="px-2 py-1.5 text-right">
                      <div className="flex items-center justify-end gap-0.5">
                        <Button
                          className="h-6 px-1.5 text-[10px]"
                          onClick={() => setSelectedItemId(item.id)}
                          size="xs"
                          type="button"
                          variant="ghost"
                        >
                          Edit
                        </Button>
                        <Button
                          aria-label="Delete item"
                          className="size-6 text-muted-foreground hover:text-destructive"
                          onClick={() => handleDeleteItem(item.id)}
                          size="icon-xs"
                          type="button"
                          variant="ghost"
                        >
                          <Trash2Icon className="size-3" />
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {content.columns[0] ? (
            <Button
              className="mt-2"
              onClick={() => {
                const newItem: BoardItem = {
                  id: `item-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                  columnId: content.columns[0]!.id,
                  title: "New item",
                  priority: "medium",
                };
                onChangeContent(
                  applyBoardPatches(content, [{ op: "addItem", item: newItem }]),
                );
              }}
              size="xs"
              type="button"
              variant="outline"
            >
              <PlusIcon className="size-3" />
              Add row
            </Button>
          ) : null}
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4">
          {timeline.entries.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-border p-8 text-center">
              <GanttChartIcon className="size-6 text-muted-foreground/60" />
              <p className="text-xs text-muted-foreground">
                No items have start or due dates yet. Switch to Table view or click
                an item below to schedule it.
              </p>
            </div>
          ) : (
            <div className="rounded-lg border border-border bg-card">
              <div className="flex items-center justify-between border-b border-border/70 bg-muted/30 px-3 py-2 font-mono text-[11px] text-muted-foreground">
                <span>{timeline.minDate}</span>
                <span>{timeline.totalDays} day span</span>
                <span>{timeline.maxDate}</span>
              </div>
              <div className="divide-y divide-border/60">
                {timeline.entries.map(({ item, leftPct, widthPct }) => {
                  const overdue = isBoardItemOverdue(item, todayIso, doneColumnIds);
                  return (
                    <button
                      className="flex w-full cursor-pointer items-center gap-3 px-3 py-2.5 text-left transition-colors hover:bg-muted/30"
                      key={item.id}
                      onClick={() => setSelectedItemId(item.id)}
                      type="button"
                    >
                      <div className="w-44 shrink-0 truncate">
                        <div className="truncate text-xs font-medium text-foreground">
                          {item.title}
                        </div>
                        <div className="text-[10px] text-muted-foreground">
                          {columnTitleMap.get(item.columnId) ?? item.columnId}
                          {(item.dependencies?.length ?? 0) > 0
                            ? ` · ${item.dependencies!.length} dep`
                            : ""}
                        </div>
                      </div>
                      <div className="relative h-6 flex-1 rounded bg-muted/40">
                        <div
                          className={cn(
                            "absolute top-1 bottom-1 flex items-center overflow-hidden rounded px-2 text-[10px] font-medium text-white shadow-xs",
                            overdue
                              ? "bg-rose-500"
                              : doneColumnIds.has(item.columnId)
                                ? "bg-emerald-600"
                                : "bg-sky-600",
                          )}
                          style={{
                            left: `${Math.max(0, Math.min(96, leftPct))}%`,
                            width: `${Math.min(100 - leftPct, widthPct)}%`,
                          }}
                        >
                          <span className="truncate">
                            {item.startDate ?? item.dueDate}
                            {item.dueDate && item.startDate && item.dueDate !== item.startDate
                              ? ` → ${item.dueDate}`
                              : ""}
                          </span>
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {timeline.undatedItems.length > 0 ? (
            <div className="space-y-1.5">
              <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                Unscheduled ({timeline.undatedItems.length})
              </p>
              <div className="flex flex-wrap gap-1.5">
                {timeline.undatedItems.map((item) => (
                  <button
                    className="cursor-pointer rounded-md border border-border bg-card px-2.5 py-1 text-xs hover:bg-muted"
                    key={item.id}
                    onClick={() => setSelectedItemId(item.id)}
                    type="button"
                  >
                    {item.title}
                  </button>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      )}

      {/* Item detail dialog */}
      <Dialog
        onOpenChange={(open) => {
          if (!open) setSelectedItemId(null);
        }}
        open={Boolean(selectedItem)}
      >
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-lg">
          {selectedItem ? (
            <>
              <DialogHeader>
                <DialogTitle>Edit Board Item</DialogTitle>
                <DialogDescription>
                  Update fields, dependencies, or ask eve to refine this item.
                </DialogDescription>
              </DialogHeader>

              <div className="space-y-3 text-xs">
                <div className="space-y-1">
                  <label className="font-medium text-muted-foreground">Title</label>
                  <Input
                    onChange={(event) =>
                      handleUpdateItem(selectedItem.id, { title: event.target.value })
                    }
                    value={selectedItem.title}
                  />
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1">
                    <label className="font-medium text-muted-foreground">Column</label>
                    <Select
                      onValueChange={(colId) =>
                        handleMoveItem(selectedItem.id, colId)
                      }
                      value={selectedItem.columnId}
                    >
                      <SelectTrigger className="h-8 text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {content.columns.map((col) => (
                          <SelectItem key={col.id} value={col.id}>
                            {col.title}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1">
                    <label className="font-medium text-muted-foreground">Owner</label>
                    <Input
                      className="h-8 text-xs"
                      onChange={(event) =>
                        handleUpdateItem(selectedItem.id, {
                          owner: event.target.value || undefined,
                        })
                      }
                      placeholder="Unassigned"
                      value={selectedItem.owner ?? ""}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1">
                    <label className="font-medium text-muted-foreground">Priority</label>
                    <Select
                      onValueChange={(val) =>
                        handleUpdateItem(selectedItem.id, {
                          priority:
                            val === "none" ? undefined : (val as BoardItemPriority),
                        })
                      }
                      value={selectedItem.priority ?? "none"}
                    >
                      <SelectTrigger className="h-8 text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none">None</SelectItem>
                        {BOARD_PRIORITIES.map((p) => (
                          <SelectItem key={p} value={p}>
                            {formatPriorityLabel(p)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1">
                    <label className="font-medium text-muted-foreground">Risk Level</label>
                    <Select
                      onValueChange={(val) =>
                        handleUpdateItem(selectedItem.id, {
                          riskLevel:
                            val === "none" ? undefined : (val as BoardRiskLevel),
                        })
                      }
                      value={selectedItem.riskLevel ?? "none"}
                    >
                      <SelectTrigger className="h-8 text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none">None</SelectItem>
                        {BOARD_RISK_LEVELS.map((r) => (
                          <SelectItem key={r} value={r}>
                            {formatRiskLabel(r)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1">
                    <label className="font-medium text-muted-foreground">Start Date</label>
                    <Input
                      className="h-8 font-mono text-xs"
                      onChange={(event) =>
                        handleUpdateItem(selectedItem.id, {
                          startDate: event.target.value || undefined,
                        })
                      }
                      type="date"
                      value={selectedItem.startDate ?? ""}
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="font-medium text-muted-foreground">Due Date</label>
                    <Input
                      className="h-8 font-mono text-xs"
                      onChange={(event) =>
                        handleUpdateItem(selectedItem.id, {
                          dueDate: event.target.value || undefined,
                        })
                      }
                      type="date"
                      value={selectedItem.dueDate ?? ""}
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="font-medium text-muted-foreground">
                    Description (Markdown)
                  </label>
                  <Textarea
                    className="min-h-20 text-xs"
                    onChange={(event) =>
                      handleUpdateItem(selectedItem.id, {
                        description: event.target.value || undefined,
                      })
                    }
                    placeholder="Details, mitigation steps, acceptance criteria…"
                    value={selectedItem.description ?? ""}
                  />
                </div>

                <div className="space-y-1">
                  <label className="font-medium text-muted-foreground">
                    Tags (comma-separated)
                  </label>
                  <Input
                    className="h-8 text-xs"
                    onBlur={() => {
                      const tags = tagDraft
                        .split(",")
                        .map((t) => t.trim())
                        .filter(Boolean);
                      handleUpdateItem(selectedItem.id, {
                        tags: tags.length > 0 ? tags : undefined,
                      });
                    }}
                    onChange={(event) => setTagDraft(event.target.value)}
                    placeholder="scope, backend, risk"
                    value={tagDraft}
                  />
                </div>

                {content.items.length > 1 ? (
                  <div className="space-y-1.5">
                    <label className="font-medium text-muted-foreground">
                      Prerequisites (Dependencies)
                    </label>
                    <div className="flex flex-wrap gap-1.5">
                      {content.items
                        .filter((other) => other.id !== selectedItem.id)
                        .map((other) => {
                          const active =
                            selectedItem.dependencies?.includes(other.id) ?? false;
                          return (
                            <button
                              className={cn(
                                "cursor-pointer rounded border px-2 py-0.5 text-[11px] transition-colors",
                                active
                                  ? "border-foreground/50 bg-foreground text-background"
                                  : "border-border bg-muted/40 text-muted-foreground hover:text-foreground",
                              )}
                              key={other.id}
                              onClick={() =>
                                handleToggleDependency(selectedItem, other.id)
                              }
                              type="button"
                            >
                              {other.title}
                            </button>
                          );
                        })}
                    </div>
                    {depError ? (
                      <p className="flex items-center gap-1 text-[11px] text-destructive">
                        <AlertTriangleIcon className="size-3" />
                        {depError}
                      </p>
                    ) : null}
                  </div>
                ) : null}

                <div className="flex items-center justify-between border-t border-border/60 pt-3">
                  <Button
                    onClick={() => handleDeleteItem(selectedItem.id)}
                    size="xs"
                    type="button"
                    variant="destructive"
                  >
                    <Trash2Icon className="size-3" />
                    Delete
                  </Button>
                  {onAskEve ? (
                    <Button
                      onClick={() => {
                        setSelectedItemId(null);
                        onAskEve(
                          `Review and refine the board item "${selectedItem.title}" (id: ${selectedItem.id}) in "${artifact.title}": `,
                        );
                      }}
                      size="xs"
                      type="button"
                      variant="secondary"
                    >
                      <SparklesIcon className="size-3" />
                      Ask eve about this item
                    </Button>
                  ) : null}
                </div>
              </div>
            </>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}
