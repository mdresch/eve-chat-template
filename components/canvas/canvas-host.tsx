"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertTriangleIcon,
  Columns2Icon,
  CopyIcon,
  DownloadIcon,
  EllipsisIcon,
  FolderInputIcon,
  FolderTreeIcon,
  GitBranchIcon,
  GitCompareArrowsIcon,
  HistoryIcon,
  Maximize2Icon,
  Minimize2Icon,
  PaperclipIcon,
  PlusIcon,
  RotateCcwIcon,
  SaveIcon,
  SendIcon,
  SparklesIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { publishArtifactSnapshotAction } from "@/app/actions/jobs";
import { ArtifactScorecardPill } from "@/components/assessment/scorecard-drawer";
import {
  ArtifactDiffBar,
  ArtifactSemanticDiffDialog,
} from "@/components/canvas/artifact-diff-bar";
import {
  CANVAS_KIND_LIST,
  CANVAS_KIND_REGISTRY,
  type CanvasCrossArtifactAction,
} from "@/components/canvas/registry";
import { ActivityStatusPill } from "@/components/chat/activity-status-pill";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  CANVAS_DRAG_MIME,
  serializeCanvasDragPayload,
  type CanvasSplitMode,
} from "@/lib/canvas/layout-state";
import type {
  CanvasSelectionContext,
  WorkspaceArtifactContent,
  WorkspaceArtifactKind,
  WorkspaceArtifactVersionDto,
  WorkspaceArtifactWithVersionsDto,
} from "@/lib/canvas/types";
import { joinVfsPath } from "@/lib/canvas/vfs";
import { cn } from "@/lib/utils";

export type CanvasSaveState = "idle" | "saving" | "saved" | "error";

export function CanvasHost({
  activeArtifactId,
  artifacts,
  compareTriggerNonce,
  expanded,
  onAskEve,
  onAttachToChat,
  onChangeContent,
  onCheckpoint,
  onClose,
  onCloseSplit,
  onCloseTab,
  onCopyArtifactToLibrary,
  onCreateArtifact,
  onCrossArtifactAction,
  onDeleteArtifact,
  onMoveArtifact,
  onOpenFromLibrary,
  onRenameArtifact,
  onRestoreVersion,
  onSelectArtifact,
  onSelectSecondaryArtifact,
  onSelectionChange,
  onSplitRight,
  onToggleExpand,
  openTabIds,
  saveState,
  secondaryArtifactId = null,
  splitMode = "single",
}: {
  readonly activeArtifactId: string | null;
  readonly artifacts: readonly WorkspaceArtifactWithVersionsDto[];
  readonly compareTriggerNonce?: number;
  readonly expanded: boolean;
  readonly onAskEve?: (promptHint?: string) => void;
  readonly onAttachToChat?: (artifact: WorkspaceArtifactWithVersionsDto) => void;
  readonly onChangeContent: (
    artifactId: string,
    nextContent: WorkspaceArtifactContent,
    summary?: string,
  ) => void;
  readonly onCheckpoint: (artifactId: string) => void | Promise<void>;
  readonly onClose: () => void;
  readonly onCloseSplit?: () => void;
  readonly onCloseTab?: (artifactId: string) => void;
  readonly onCopyArtifactToLibrary?: (artifact: WorkspaceArtifactWithVersionsDto) => void;
  readonly onCreateArtifact: (kind: WorkspaceArtifactKind) => void | Promise<void>;
  readonly onCrossArtifactAction?: (
    action: CanvasCrossArtifactAction,
  ) => void | Promise<void>;
  readonly onDeleteArtifact: (artifactId: string) => void | Promise<void>;
  readonly onMoveArtifact?: (artifact: WorkspaceArtifactWithVersionsDto) => void;
  readonly onOpenFromLibrary?: () => void;
  readonly onRenameArtifact: (artifactId: string, title: string) => void | Promise<void>;
  readonly onRestoreVersion: (artifactId: string, versionId: string) => void | Promise<void>;
  readonly onSelectArtifact: (artifactId: string) => void;
  readonly onSelectSecondaryArtifact?: (artifactId: string) => void;
  readonly onSelectionChange?: (selection: CanvasSelectionContext | undefined) => void;
  readonly onSplitRight?: (artifactId?: string) => void;
  readonly onToggleExpand: () => void;
  readonly openTabIds?: readonly string[];
  readonly saveState: CanvasSaveState;
  readonly secondaryArtifactId?: string | null;
  readonly splitMode?: CanvasSplitMode;
}) {
  const visibleArtifacts = useMemo(() => {
    if (!openTabIds || openTabIds.length === 0) return artifacts;
    const byId = new Map(artifacts.map((a) => [a.id, a]));
    const ordered: WorkspaceArtifactWithVersionsDto[] = [];
    for (const id of openTabIds) {
      const found = byId.get(id);
      if (found) ordered.push(found);
    }
    if (ordered.length === 0) return artifacts;
    return ordered;
  }, [artifacts, openTabIds]);

  const closedArtifacts = useMemo(() => {
    if (!openTabIds || openTabIds.length === 0) return [];
    const openSet = new Set(openTabIds);
    return artifacts.filter((a) => !openSet.has(a.id));
  }, [artifacts, openTabIds]);

  const activeArtifact =
    visibleArtifacts.find((item) => item.id === activeArtifactId) ??
    artifacts.find((item) => item.id === activeArtifactId) ??
    visibleArtifacts[0] ??
    artifacts[0] ??
    null;

  const activeVersion: WorkspaceArtifactVersionDto | null = activeArtifact
    ? activeArtifact.versions.find((v) => v.id === activeArtifact.activeVersionId) ??
      activeArtifact.versions[0] ??
      null
    : null;

  const previousVersion: WorkspaceArtifactVersionDto | null = useMemo(() => {
    if (!activeArtifact || !activeVersion) return null;
    const older = activeArtifact.versions.filter(
      (v) => v.versionNumber < activeVersion.versionNumber,
    );
    if (older.length === 0) return null;
    return older.reduce((best, cur) =>
      cur.versionNumber > best.versionNumber ? cur : best,
    );
  }, [activeArtifact, activeVersion]);

  const secondaryArtifact = useMemo(() => {
    if (splitMode !== "split-canvas" || !activeArtifact) return null;
    const candidate =
      (secondaryArtifactId &&
        secondaryArtifactId !== activeArtifact.id &&
        artifacts.find((a) => a.id === secondaryArtifactId)) ||
      visibleArtifacts.find((a) => a.id !== activeArtifact.id) ||
      artifacts.find((a) => a.id !== activeArtifact.id) ||
      null;
    return candidate;
  }, [activeArtifact, artifacts, secondaryArtifactId, splitMode, visibleArtifacts]);

  const secondaryVersion: WorkspaceArtifactVersionDto | null = secondaryArtifact
    ? secondaryArtifact.versions.find(
        (v) => v.id === secondaryArtifact.activeVersionId,
      ) ??
      secondaryArtifact.versions[0] ??
      null
    : null;

  const [titleDraft, setTitleDraft] = useState(activeArtifact?.title ?? "");
  const [historyOpen, setHistoryOpen] = useState(false);
  const [compareVersions, setCompareVersions] = useState<{
    readonly previous: WorkspaceArtifactVersionDto;
    readonly next: WorkspaceArtifactVersionDto;
  } | null>(null);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [publishOpen, setPublishOpen] = useState(false);
  const [publishTarget, setPublishTarget] = useState("notion");
  const [publishUrl, setPublishUrl] = useState("");
  const [publishNote, setPublishNote] = useState("");
  const [publishBusy, setPublishBusy] = useState(false);
  const [publishFeedback, setPublishFeedback] = useState<string | null>(null);
  const [lineageOpen, setLineageOpen] = useState(false);
  const [lineageData, setLineageData] = useState<{
    readonly upstream: readonly { artifactId: string; relationType: string; depth: number }[];
    readonly downstream: readonly { artifactId: string; relationType: string; depth: number }[];
    readonly external: readonly { id: string; externalUrl: string | null; externalSystem: string | null }[];
    readonly disputed: readonly { id: string; sourceArtifactId: string; targetArtifactId: string | null; note: string | null; validTo: string | null }[];
  } | null>(null);
  const [lineageLoading, setLineageLoading] = useState(false);
  const [dismissedStaleIds, setDismissedStaleIds] = useState<Set<string>>(() => new Set());
  const [disputeFeedback, setDisputeFeedback] = useState<string | null>(null);

  const openLineageDialog = async () => {
    if (!activeArtifact) return;
    setLineageOpen(true);
    setLineageLoading(true);
    setDisputeFeedback(null);
    try {
      const res = await fetch(
        `/api/artifacts/${encodeURIComponent(activeArtifact.id)}/lineage`,
      );
      if (!res.ok) return;
      const data = (await res.json()) as { lineage?: typeof lineageData };
      setLineageData(data.lineage ?? null);
    } finally {
      setLineageLoading(false);
    }
  };

  const handleDismissStale = async () => {
    if (!activeArtifact) return;
    setDismissedStaleIds((prev) => new Set([...prev, activeArtifact.id]));
    try {
      await fetch(
        `/api/artifacts/${encodeURIComponent(activeArtifact.id)}/lineage`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "dismiss_stale" }),
        },
      );
    } catch {
      // Best-effort UI clear.
    }
  };

  const handleDownloadOpenLineage = async () => {
    if (!activeArtifact) return;
    const res = await fetch(
      `/api/artifacts/${encodeURIComponent(activeArtifact.id)}/lineage?format=openlineage`,
    );
    if (!res.ok) return;
    const data = await res.json();
    const blob = new Blob([JSON.stringify(data.openlineage, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${activeArtifact.title.toLowerCase().replace(/[^a-z0-9]+/g, "-") || "artifact"}-openlineage.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleResolveDispute = async (
    disputeEdgeId: string,
    winnerArtifactId: string,
  ) => {
    if (!activeArtifact) return;
    setDisputeFeedback(null);
    const res = await fetch(
      `/api/artifacts/${encodeURIComponent(activeArtifact.id)}/lineage`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "resolve_dispute",
          disputeEdgeId,
          winnerArtifactId,
          rationale: `Human resolved dispute in CanvasHost favoring ${winnerArtifactId}.`,
        }),
      },
    );
    if (res.ok) {
      setDisputeFeedback("Dispute resolved and audit receipt recorded.");
      void openLineageDialog();
    } else {
      setDisputeFeedback("Failed to resolve dispute.");
    }
  };

  useEffect(() => {
    setTitleDraft(activeArtifact?.title ?? "");
  }, [activeArtifact?.id, activeArtifact?.title]);

  useEffect(() => {
    if (!compareTriggerNonce || !previousVersion || !activeVersion) return;
    setCompareVersions({ previous: previousVersion, next: activeVersion });
    // Trigger strictly on nonce increment from command palette.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [compareTriggerNonce]);

  const commitTitle = () => {
    if (!activeArtifact) return;
    const trimmed = titleDraft.trim();
    if (!trimmed) {
      setTitleDraft(activeArtifact.title);
      return;
    }
    if (trimmed !== activeArtifact.title) {
      void onRenameArtifact(activeArtifact.id, trimmed);
    }
  };

  const registration = activeArtifact
    ? CANVAS_KIND_REGISTRY[activeArtifact.kind]
    : null;
  const EditorComponent = registration?.EditorComponent ?? null;

  const secondaryRegistration = secondaryArtifact
    ? CANVAS_KIND_REGISTRY[secondaryArtifact.kind]
    : null;
  const SecondaryEditorComponent =
    secondaryRegistration?.EditorComponent ?? null;

  const canSplit = artifacts.length >= 2 && Boolean(onSplitRight);
  const isSplitActive = splitMode === "split-canvas" && Boolean(secondaryArtifact);

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col bg-background">
      {/* Tab strip */}
      <div className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-border bg-muted/20 px-2">
        <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
          {visibleArtifacts.map((item) => {
            const reg = CANVAS_KIND_REGISTRY[item.kind];
            const Icon = reg.icon;
            const isActive = item.id === activeArtifact?.id;
            const isSecondary =
              isSplitActive && item.id === secondaryArtifact?.id;
            const ver =
              item.versions.find((v) => v.id === item.activeVersionId) ??
              item.versions[0];
            return (
              <div
                className={cn(
                  "group/tab flex max-w-48 shrink-0 items-center gap-1 rounded-md px-2 py-1.5 text-xs transition-colors",
                  isActive
                    ? "bg-background font-medium text-foreground shadow-xs ring-1 ring-border/70"
                    : isSecondary
                      ? "bg-muted/70 font-medium text-foreground ring-1 ring-border/50"
                      : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                )}
                draggable
                key={item.id}
                onDragStart={(event) => {
                  event.dataTransfer.setData(
                    CANVAS_DRAG_MIME,
                    serializeCanvasDragPayload({
                      artifactId: item.id,
                      kind: item.kind,
                      title: item.title,
                      ...(item.folderPath ? { folderPath: item.folderPath } : {}),
                      ...(item.fileName ? { fileName: item.fileName } : {}),
                      ...(ver ? { versionNumber: ver.versionNumber } : {}),
                    }),
                  );
                  event.dataTransfer.effectAllowed = "copy";
                }}
              >
                <button
                  className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 text-left"
                  onClick={() => onSelectArtifact(item.id)}
                  title={`${item.title} — drag onto chat composer to reference`}
                  type="button"
                >
                  <Icon className="size-3.5 shrink-0" />
                  <span className="truncate">{item.title}</span>
                  {item.isStale ? (
                    <span
                      aria-label="Stale artifact"
                      className="size-1.5 shrink-0 rounded-full bg-amber-500"
                    />
                  ) : null}
                </button>
                {onCloseTab && visibleArtifacts.length > 1 ? (
                  <button
                    aria-label={`Close tab ${item.title}`}
                    className={cn(
                      "shrink-0 cursor-pointer rounded p-0.5 text-muted-foreground/70 transition-opacity hover:bg-muted hover:text-foreground",
                      isActive ? "opacity-80" : "opacity-0 group-hover/tab:opacity-100",
                    )}
                    onClick={(event) => {
                      event.stopPropagation();
                      onCloseTab(item.id);
                    }}
                    type="button"
                  >
                    <XIcon className="size-3" />
                  </button>
                ) : null}
              </div>
            );
          })}

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                aria-label="New canvas artifact"
                className="shrink-0 text-muted-foreground hover:text-foreground"
                size="icon-xs"
                type="button"
                variant="ghost"
              >
                <PlusIcon className="size-3.5" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-60">
              {CANVAS_KIND_LIST.map((kindReg) => {
                const Icon = kindReg.icon;
                return (
                  <DropdownMenuItem
                    key={kindReg.kind}
                    onSelect={() => void onCreateArtifact(kindReg.kind)}
                  >
                    <Icon className="size-4 text-muted-foreground" />
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-medium">{kindReg.label}</div>
                      <div className="truncate text-[11px] text-muted-foreground">
                        {kindReg.description}
                      </div>
                    </div>
                  </DropdownMenuItem>
                );
              })}
              {closedArtifacts.length > 0 ? (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuLabel className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                    Reopen closed tab
                  </DropdownMenuLabel>
                  {closedArtifacts.slice(0, 6).map((closed) => {
                    const Icon = CANVAS_KIND_REGISTRY[closed.kind].icon;
                    return (
                      <DropdownMenuItem
                        key={closed.id}
                        onSelect={() => onSelectArtifact(closed.id)}
                      >
                        <Icon className="size-3.5 text-muted-foreground" />
                        <span className="truncate text-xs">{closed.title}</span>
                      </DropdownMenuItem>
                    );
                  })}
                </>
              ) : null}
              {onOpenFromLibrary ? (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onSelect={onOpenFromLibrary}>
                    <FolderTreeIcon className="size-4 text-muted-foreground" />
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-medium">Open from Library…</div>
                      <div className="truncate text-[11px] text-muted-foreground">
                        Attach or copy a saved virtual file
                      </div>
                    </div>
                  </DropdownMenuItem>
                </>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {canSplit ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  aria-label={isSplitActive ? "Close split canvas" : "Split canvas right"}
                  className={cn(
                    "hidden lg:inline-flex",
                    isSplitActive
                      ? "bg-muted text-foreground"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                  onClick={() => {
                    if (isSplitActive) {
                      onCloseSplit?.();
                    } else {
                      const other = artifacts.find((a) => a.id !== activeArtifact?.id);
                      onSplitRight?.(other?.id);
                    }
                  }}
                  size="icon-xs"
                  type="button"
                  variant="ghost"
                >
                  <Columns2Icon className="size-3.5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="bottom">
                {isSplitActive ? "Single canvas" : "Split canvas"}
              </TooltipContent>
            </Tooltip>
          ) : null}
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                aria-label={expanded ? "Exit full width" : "Expand canvas"}
                className="hidden text-muted-foreground hover:text-foreground lg:inline-flex"
                onClick={onToggleExpand}
                size="icon-xs"
                type="button"
                variant="ghost"
              >
                {expanded ? (
                  <Minimize2Icon className="size-3.5" />
                ) : (
                  <Maximize2Icon className="size-3.5" />
                )}
              </Button>
            </TooltipTrigger>
            <TooltipContent side="bottom">
              {expanded ? "Exit focus mode" : "Expand canvas"}
            </TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                aria-label="Close canvas"
                className="text-muted-foreground hover:text-foreground"
                onClick={onClose}
                size="icon-xs"
                type="button"
                variant="ghost"
              >
                <XIcon className="size-3.5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="bottom">Close canvas</TooltipContent>
          </Tooltip>
        </div>
      </div>

      {/* Active artifact header + editor surface (optional two-pane split) */}
      {activeArtifact && activeVersion && registration && EditorComponent ? (
        <div
          className={cn(
            "flex min-h-0 flex-1",
            isSplitActive ? "flex-col lg:flex-row" : "flex-col",
          )}
        >
          {/* Primary pane */}
          <div
            className={cn(
              "flex min-h-0 min-w-0 flex-1 flex-col",
              isSplitActive && "lg:border-r lg:border-border",
            )}
          >
            {/* Level-1 Universal Interaction Contract header */}
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border/70 px-3 py-2">
              <div className="flex min-w-0 flex-1 items-center gap-2">
                <Badge className="shrink-0 text-[10px]" variant="secondary">
                  {registration.shortLabel}
                </Badge>
                <Input
                  aria-label="Artifact title"
                  className="h-7 min-w-24 flex-1 border-transparent bg-transparent px-1.5 text-sm font-medium shadow-none hover:border-border focus-visible:border-border focus-visible:bg-background"
                  onBlur={commitTitle}
                  onChange={(event) => setTitleDraft(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.currentTarget.blur();
                    } else if (event.key === "Escape") {
                      setTitleDraft(activeArtifact.title);
                      event.currentTarget.blur();
                    }
                  }}
                  value={titleDraft}
                />
                <span className="hidden shrink-0 items-center gap-1.5 text-[11px] text-muted-foreground sm:inline-flex">
                  {saveState === "saving" ? (
                    <ActivityStatusPill compact state="saving_artifact" />
                  ) : saveState === "error" ? (
                    <ActivityStatusPill compact state="recovering_error" />
                  ) : saveState === "saved" ? (
                    <ActivityStatusPill compact state="finished" />
                  ) : (
                    <span>v{activeVersion.versionNumber}</span>
                  )}
                </span>
                {activeArtifact.isStale ? (
                  <Badge
                    className="shrink-0 gap-1 border-amber-500/40 bg-amber-500/10 text-[10px] text-amber-800 dark:text-amber-200"
                    title="An upstream dependency changed since this artifact was last updated"
                    variant="outline"
                  >
                    <AlertTriangleIcon className="size-2.5" />
                    Stale
                  </Badge>
                ) : null}
                <ArtifactScorecardPill
                  artifactId={activeArtifact.id}
                  artifactTitle={activeArtifact.title}
                  workspaceId={activeArtifact.workspaceId ?? null}
                />
                {activeArtifact.fileName ? (
                  <Link
                    className="hidden max-w-44 shrink-0 truncate rounded border border-border/60 bg-muted/40 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground transition-colors hover:border-foreground/30 hover:text-foreground xl:inline-flex"
                    href={`/library?path=${encodeURIComponent(
                      joinVfsPath(
                        activeArtifact.folderPath ?? "/",
                        activeArtifact.fileName,
                      ),
                    )}`}
                    title="Open in Library"
                  >
                    {joinVfsPath(
                      activeArtifact.folderPath ?? "/",
                      activeArtifact.fileName,
                    )}
                  </Link>
                ) : null}
              </div>

              <div className="flex shrink-0 items-center gap-1">
                {onAskEve ? (
                  <Button
                    onClick={() =>
                      onAskEve(
                        `Review the "${activeArtifact.title}" ${registration.label.toLowerCase()} artifact (v${activeVersion.versionNumber}): `,
                      )
                    }
                    size="xs"
                    type="button"
                    variant="ghost"
                  >
                    <SparklesIcon className="size-3" />
                    Ask eve
                  </Button>
                ) : null}
                {previousVersion ? (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        aria-label="Compare versions"
                        onClick={() =>
                          setCompareVersions({
                            previous: previousVersion,
                            next: activeVersion,
                          })
                        }
                        size="icon-xs"
                        type="button"
                        variant="ghost"
                      >
                        <GitCompareArrowsIcon className="size-3.5" />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent side="bottom">
                      Compare v{previousVersion.versionNumber} → v{activeVersion.versionNumber}
                    </TooltipContent>
                  </Tooltip>
                ) : null}
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      aria-label="Save version checkpoint"
                      onClick={() => void onCheckpoint(activeArtifact.id)}
                      size="icon-xs"
                      type="button"
                      variant="ghost"
                    >
                      <SaveIcon className="size-3.5" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent side="bottom">Save checkpoint</TooltipContent>
                </Tooltip>
                <Button
                  onClick={() => setHistoryOpen(true)}
                  size="xs"
                  type="button"
                  variant="outline"
                >
                  <HistoryIcon className="size-3" />
                  v{activeVersion.versionNumber} ({activeArtifact.versions.length})
                </Button>

                {/* Level-2 More menu */}
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      aria-label="More artifact actions"
                      size="icon-xs"
                      type="button"
                      variant="ghost"
                    >
                      <EllipsisIcon className="size-3.5" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-52">
                    {onAttachToChat ? (
                      <DropdownMenuItem onSelect={() => onAttachToChat(activeArtifact)}>
                        <PaperclipIcon className="size-3.5" />
                        Attach to chat
                      </DropdownMenuItem>
                    ) : null}
                    {canSplit && !isSplitActive ? (
                      <DropdownMenuItem
                        onSelect={() => {
                          const other = artifacts.find(
                            (a) => a.id !== activeArtifact.id,
                          );
                          onSplitRight?.(other?.id);
                        }}
                      >
                        <Columns2Icon className="size-3.5" />
                        Split right
                      </DropdownMenuItem>
                    ) : null}
                    {onMoveArtifact ? (
                      <DropdownMenuItem
                        onSelect={() => onMoveArtifact(activeArtifact)}
                      >
                        <FolderInputIcon className="size-3.5" />
                        Move to folder…
                      </DropdownMenuItem>
                    ) : null}
                    {onCopyArtifactToLibrary ? (
                      <DropdownMenuItem
                        onSelect={() => onCopyArtifactToLibrary(activeArtifact)}
                      >
                        <CopyIcon className="size-3.5" />
                        Copy to Library path…
                      </DropdownMenuItem>
                    ) : null}
                    <DropdownMenuItem
                      onSelect={() => {
                        void openLineageDialog();
                      }}
                    >
                      <GitBranchIcon className="size-3.5" />
                      Lineage &amp; OpenLineage…
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onSelect={() => {
                        setPublishFeedback(null);
                        setPublishOpen(true);
                      }}
                    >
                      <SendIcon className="size-3.5" />
                      Publish snapshot…
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      onSelect={() => setDeleteConfirmOpen(true)}
                      variant="destructive"
                    >
                      <Trash2Icon className="size-3.5" />
                      Delete artifact…
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            </div>

            <ArtifactDiffBar
              activeVersion={activeVersion}
              artifact={activeArtifact}
              onRestoreVersion={onRestoreVersion}
            />

            {activeArtifact.isStale && !dismissedStaleIds.has(activeArtifact.id) ? (
              <div className="canvas-no-print flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-amber-500/35 bg-amber-500/10 px-3 py-1.5 text-xs">
                <div className="flex min-w-0 flex-1 items-center gap-1.5">
                  <AlertTriangleIcon className="size-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                  <span className="truncate text-foreground">
                    Upstream changed — this artifact head is stale (historical versions preserved).
                    {activeArtifact.staleReason?.changedUpstream?.length
                      ? ` Changed: ${activeArtifact.staleReason.changedUpstream
                          .map((u) => u.title || u.artifactId)
                          .join(", ")}.`
                      : ""}
                  </span>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <Button
                    className="h-6 text-[11px]"
                    onClick={() => void openLineageDialog()}
                    size="xs"
                    type="button"
                    variant="outline"
                  >
                    <GitBranchIcon className="size-3" />
                    Review lineage
                  </Button>
                  {onAskEve ? (
                    <Button
                      className="h-6 text-[11px]"
                      onClick={() =>
                        onAskEve(
                          `Upstream dependencies changed for "${activeArtifact.title}". Review the changes and draft a new updated version without overwriting prior versions.`,
                        )
                      }
                      size="xs"
                      type="button"
                      variant="secondary"
                    >
                      <SparklesIcon className="size-3" />
                      Regenerate draft
                    </Button>
                  ) : null}
                  <Button
                    className="h-6 text-[11px]"
                    onClick={() => void handleDismissStale()}
                    size="xs"
                    type="button"
                    variant="ghost"
                  >
                    Mark reviewed
                  </Button>
                </div>
              </div>
            ) : null}

            <EditorComponent
              activeVersion={activeVersion}
              artifact={activeArtifact}
              onAskEve={onAskEve}
              onChangeContent={(nextContent, summary) =>
                onChangeContent(activeArtifact.id, nextContent, summary)
              }
              onCrossArtifactAction={onCrossArtifactAction}
              onSelectionChange={onSelectionChange}
            />
          </div>

          {/* Secondary split pane (Canvas A <-> Canvas B) */}
          {isSplitActive &&
          secondaryArtifact &&
          secondaryVersion &&
          secondaryRegistration &&
          SecondaryEditorComponent ? (
            <div className="flex min-h-0 min-w-0 flex-1 flex-col border-t border-border lg:border-t-0">
              <div className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-border/70 bg-muted/15 px-3">
                <div className="flex min-w-0 flex-1 items-center gap-2">
                  <Badge className="shrink-0 text-[10px]" variant="secondary">
                    {secondaryRegistration.shortLabel}
                  </Badge>
                  <select
                    aria-label="Secondary split artifact"
                    className="h-7 min-w-0 flex-1 rounded-md border border-border/60 bg-background px-2 text-xs font-medium text-foreground outline-none focus:border-foreground/40"
                    onChange={(event) =>
                      onSelectSecondaryArtifact?.(event.target.value)
                    }
                    value={secondaryArtifact.id}
                  >
                    {artifacts
                      .filter((a) => a.id !== activeArtifact.id)
                      .map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.title}
                        </option>
                      ))}
                  </select>
                  <span className="shrink-0 text-[10px] text-muted-foreground">
                    v{secondaryVersion.versionNumber}
                  </span>
                </div>
                <Button
                  aria-label="Close secondary pane"
                  onClick={() => onCloseSplit?.()}
                  size="icon-xs"
                  type="button"
                  variant="ghost"
                >
                  <XIcon className="size-3.5" />
                </Button>
              </div>
              <SecondaryEditorComponent
                activeVersion={secondaryVersion}
                artifact={secondaryArtifact}
                onAskEve={onAskEve}
                onChangeContent={(nextContent, summary) =>
                  onChangeContent(secondaryArtifact.id, nextContent, summary)
                }
                onCrossArtifactAction={onCrossArtifactAction}
              />
            </div>
          ) : null}
        </div>
      ) : (
        <div className="flex flex-1 flex-col items-center justify-center gap-4 p-6 text-center">
          <div className="space-y-1">
            <h2 className="text-sm font-medium text-foreground">
              Workspace canvas
            </h2>
            <p className="max-w-xs text-xs text-muted-foreground">
              Create a document, spreadsheet, slide deck, board, media gallery,
              or browser view to work side by side with eve.
            </p>
          </div>
          <div className="grid w-full max-w-sm grid-cols-2 gap-2">
            {CANVAS_KIND_LIST.map((kindReg) => {
              const Icon = kindReg.icon;
              return (
                <button
                  className="flex cursor-pointer items-center gap-2 rounded-lg border border-border/70 bg-card px-3 py-2.5 text-left text-xs transition-colors hover:border-foreground/30 hover:bg-muted/50"
                  key={kindReg.kind}
                  onClick={() => void onCreateArtifact(kindReg.kind)}
                  type="button"
                >
                  <Icon className="size-4 shrink-0 text-muted-foreground" />
                  <span className="font-medium text-foreground">
                    {kindReg.label}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Version History Dialog */}
      <Dialog onOpenChange={setHistoryOpen} open={historyOpen}>
        <DialogContent className="max-h-[80vh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>
              Version History — {activeArtifact?.title ?? "Artifact"}
            </DialogTitle>
            <DialogDescription>
              Compare semantic changes or restore any prior checkpoint created by you or eve.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            {activeArtifact?.versions.map((ver) => {
              const isCurrent = ver.id === activeVersion?.id;
              return (
                <div
                  className={cn(
                    "flex items-center justify-between gap-2 rounded-md border px-3 py-2 text-xs",
                    isCurrent
                      ? "border-foreground/30 bg-muted/40"
                      : "border-border/70",
                  )}
                  key={ver.id}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-mono font-medium">
                        v{ver.versionNumber}
                      </span>
                      <Badge
                        variant={ver.author === "eve" ? "secondary" : "outline"}
                      >
                        {ver.author === "eve" ? "eve" : "You"}
                      </Badge>
                      {isCurrent ? <Badge>Active</Badge> : null}
                    </div>
                    <p className="mt-0.5 truncate text-muted-foreground">
                      {ver.summary || "No summary"}
                    </p>
                    <p className="mt-0.5 text-[10px] text-muted-foreground/80">
                      {new Date(ver.createdAt).toLocaleString()}
                    </p>
                  </div>
                  {!isCurrent && activeArtifact && activeVersion ? (
                    <div className="flex shrink-0 items-center gap-1">
                      <Button
                        onClick={() => {
                          setHistoryOpen(false);
                          setCompareVersions({
                            previous: ver,
                            next: activeVersion,
                          });
                        }}
                        size="xs"
                        type="button"
                        variant="ghost"
                      >
                        <GitCompareArrowsIcon className="size-3" />
                        Compare
                      </Button>
                      <Button
                        onClick={() => {
                          void onRestoreVersion(activeArtifact.id, ver.id);
                          setHistoryOpen(false);
                        }}
                        size="xs"
                        type="button"
                        variant="outline"
                      >
                        <RotateCcwIcon className="size-3" />
                        Restore
                      </Button>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        </DialogContent>
      </Dialog>

      {/* Semantic Diff Compare Dialog */}
      {activeArtifact && compareVersions ? (
        <ArtifactSemanticDiffDialog
          artifact={activeArtifact}
          nextVersion={compareVersions.next}
          onOpenChange={(open) => {
            if (!open) setCompareVersions(null);
          }}
          onRestoreVersion={onRestoreVersion}
          open={Boolean(compareVersions)}
          previousVersion={compareVersions.previous}
        />
      ) : null}

      {/* Lineage, Disputes & OpenLineage Dialog */}
      <Dialog onOpenChange={setLineageOpen} open={lineageOpen}>
        <DialogContent className="max-h-[82vh] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <GitBranchIcon className="size-4 text-muted-foreground" />
              Lineage &amp; Disputes — {activeArtifact?.title ?? "Artifact"}
            </DialogTitle>
            <DialogDescription>
              Inspect upstream dependencies, downstream dependents, external publishes, and disputed facts.
            </DialogDescription>
          </DialogHeader>
          {lineageLoading ? (
            <p className="py-6 text-center text-xs text-muted-foreground">
              Loading lineage graph…
            </p>
          ) : lineageData ? (
            <div className="space-y-4 text-xs">
              <div className="flex justify-end">
                <Button
                  onClick={() => void handleDownloadOpenLineage()}
                  size="xs"
                  type="button"
                  variant="outline"
                >
                  <DownloadIcon className="size-3" />
                  Export OpenLineage JSON
                </Button>
              </div>
              {disputeFeedback ? (
                <p className="rounded border border-border bg-muted/40 px-2.5 py-1.5 text-[11px]">
                  {disputeFeedback}
                </p>
              ) : null}
              <div className="space-y-1">
                <div className="font-medium text-foreground">
                  Upstream ({lineageData.upstream.length})
                </div>
                {lineageData.upstream.length === 0 ? (
                  <p className="text-muted-foreground">No upstream dependencies.</p>
                ) : (
                  lineageData.upstream.map((u, idx) => (
                    <div
                      className="flex items-center justify-between rounded border border-border/60 px-2.5 py-1.5 font-mono text-[11px]"
                      key={`u-${idx}`}
                    >
                      <span>{u.artifactId}</span>
                      <Badge className="text-[10px]" variant="outline">
                        {u.relationType} (d{u.depth})
                      </Badge>
                    </div>
                  ))
                )}
              </div>
              <div className="space-y-1">
                <div className="font-medium text-foreground">
                  Downstream ({lineageData.downstream.length})
                </div>
                {lineageData.downstream.length === 0 ? (
                  <p className="text-muted-foreground">No downstream dependents.</p>
                ) : (
                  lineageData.downstream.map((d, idx) => (
                    <div
                      className="flex items-center justify-between rounded border border-border/60 px-2.5 py-1.5 font-mono text-[11px]"
                      key={`d-${idx}`}
                    >
                      <span>{d.artifactId}</span>
                      <Badge className="text-[10px]" variant="outline">
                        {d.relationType} (d{d.depth})
                      </Badge>
                    </div>
                  ))
                )}
              </div>
              {lineageData.external.length > 0 ? (
                <div className="space-y-1">
                  <div className="font-medium text-foreground">
                    External publishes ({lineageData.external.length})
                  </div>
                  {lineageData.external.map((ext) => (
                    <div
                      className="flex items-center justify-between gap-2 rounded border border-border/60 px-2.5 py-1.5 text-[11px]"
                      key={ext.id}
                    >
                      <Badge className="text-[10px]" variant="secondary">
                        {ext.externalSystem ?? "external"}
                      </Badge>
                      <span className="truncate font-mono text-muted-foreground">
                        {ext.externalUrl ?? "—"}
                      </span>
                    </div>
                  ))}
                </div>
              ) : null}
              {lineageData.disputed.length > 0 ? (
                <div className="space-y-1.5">
                  <div className="font-medium text-foreground">
                    Disputed facts ({lineageData.disputed.length})
                  </div>
                  {lineageData.disputed.map((disp) => (
                    <div
                      className="space-y-1.5 rounded border border-amber-500/40 bg-amber-500/10 p-2.5"
                      key={disp.id}
                    >
                      <div className="font-mono text-[10px]">
                        {disp.sourceArtifactId} vs. {disp.targetArtifactId ?? "?"}
                      </div>
                      {disp.note ? (
                        <p className="text-[11px] text-muted-foreground">{disp.note}</p>
                      ) : null}
                      {disp.validTo ? (
                        <Badge className="text-[10px]" variant="secondary">
                          Resolved
                        </Badge>
                      ) : disp.targetArtifactId ? (
                        <div className="flex flex-wrap gap-1.5">
                          <Button
                            onClick={() =>
                              void handleResolveDispute(disp.id, disp.sourceArtifactId)
                            }
                            size="xs"
                            type="button"
                            variant="outline"
                          >
                            Keep source
                          </Button>
                          <Button
                            onClick={() =>
                              void handleResolveDispute(disp.id, disp.targetArtifactId!)
                            }
                            size="xs"
                            type="button"
                            variant="secondary"
                          >
                            Keep target
                          </Button>
                        </div>
                      ) : null}
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
          ) : (
            <p className="py-4 text-center text-xs text-muted-foreground">
              No lineage data available.
            </p>
          )}
        </DialogContent>
      </Dialog>

      {/* One-way External Publish Confirmation Dialog */}
      <Dialog onOpenChange={setPublishOpen} open={publishOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Publish snapshot</DialogTitle>
            <DialogDescription>
              One-way export of{" "}
              <span className="font-medium text-foreground">
                {activeArtifact?.title ?? "artifact"}
              </span>{" "}
              (v{activeVersion?.versionNumber ?? 1}). Records an idempotent{" "}
              <span className="font-mono">published_to</span> lineage edge.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 text-xs">
            <div className="space-y-1">
              <label className="font-medium" htmlFor="pub-target">
                Target system
              </label>
              <select
                className="h-9 w-full rounded-md border border-input bg-background px-2 text-xs"
                id="pub-target"
                onChange={(e) => setPublishTarget(e.target.value)}
                value={publishTarget}
              >
                <option value="notion">Notion</option>
                <option value="github">GitHub PR</option>
                <option value="linear">Linear</option>
                <option value="shortcut">Shortcut</option>
                <option value="microsoft_365">SharePoint / OneDrive</option>
              </select>
            </div>
            <div className="space-y-1">
              <label className="font-medium" htmlFor="pub-url">
                Destination URL (https://)
              </label>
              <Input
                id="pub-url"
                onChange={(e) => setPublishUrl(e.target.value)}
                placeholder="https://www.notion.so/..."
                value={publishUrl}
              />
            </div>
            <div className="space-y-1">
              <label className="font-medium" htmlFor="pub-note">
                Note (optional)
              </label>
              <Input
                id="pub-note"
                onChange={(e) => setPublishNote(e.target.value)}
                placeholder="Approved Q1 snapshot"
                value={publishNote}
              />
            </div>
            {publishFeedback ? (
              <p className="text-muted-foreground">{publishFeedback}</p>
            ) : null}
          </div>
          <DialogFooter className="gap-2 sm:gap-2">
            <Button
              onClick={() => setPublishOpen(false)}
              size="sm"
              type="button"
              variant="outline"
            >
              Cancel
            </Button>
            <Button
              disabled={publishBusy || !publishUrl.trim() || !activeArtifact}
              onClick={() => {
                if (!activeArtifact) return;
                setPublishBusy(true);
                setPublishFeedback(null);
                void (async () => {
                  try {
                    const res = await publishArtifactSnapshotAction({
                      artifactId: activeArtifact.id,
                      versionId: activeVersion?.id ?? null,
                      workspaceId: activeArtifact.workspaceId ?? null,
                      targetSystem: publishTarget,
                      externalUrl: publishUrl.trim(),
                      note: publishNote.trim() || null,
                    });
                    setPublishFeedback(
                      res.deduplicated
                        ? "Already published with the same idempotency key (no duplicate created)."
                        : "Snapshot published and linked in lineage.",
                    );
                    if (!res.deduplicated) {
                      setPublishUrl("");
                      setPublishNote("");
                    }
                  } catch (err) {
                    setPublishFeedback(
                      err instanceof Error ? err.message : "Publish failed.",
                    );
                  } finally {
                    setPublishBusy(false);
                  }
                })();
              }}
              size="sm"
              type="button"
            >
              <SendIcon className="size-3.5" />
              {publishBusy ? "Publishing…" : "Confirm publish"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Consequential Action Confirmation Dialog for Delete */}
      <Dialog onOpenChange={setDeleteConfirmOpen} open={deleteConfirmOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Delete artifact?</DialogTitle>
            <DialogDescription>
              This permanently removes{" "}
              <span className="font-medium text-foreground">
                {activeArtifact?.title ?? "this artifact"}
              </span>{" "}
              and all {activeArtifact?.versions.length ?? 0} saved version
              {(activeArtifact?.versions.length ?? 0) === 1 ? "" : "s"}.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2 sm:gap-2">
            <Button
              onClick={() => setDeleteConfirmOpen(false)}
              size="sm"
              type="button"
              variant="outline"
            >
              Cancel
            </Button>
            <Button
              onClick={() => {
                if (!activeArtifact) return;
                setDeleteConfirmOpen(false);
                void onDeleteArtifact(activeArtifact.id);
              }}
              size="sm"
              type="button"
              variant="destructive"
            >
              <Trash2Icon className="size-3.5" />
              Delete permanently
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
