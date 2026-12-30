"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  CheckIcon,
  CopyIcon,
  FolderInputIcon,
  FolderTreeIcon,
  HistoryIcon,
  Loader2Icon,
  Maximize2Icon,
  Minimize2Icon,
  PlusIcon,
  RotateCcwIcon,
  SaveIcon,
  SparklesIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { ArtifactDiffBar } from "@/components/canvas/artifact-diff-bar";
import {
  CANVAS_KIND_LIST,
  CANVAS_KIND_REGISTRY,
  type CanvasCrossArtifactAction,
} from "@/components/canvas/registry";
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
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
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
  expanded,
  onAskEve,
  onChangeContent,
  onCheckpoint,
  onClose,
  onCopyArtifactToLibrary,
  onCreateArtifact,
  onCrossArtifactAction,
  onDeleteArtifact,
  onMoveArtifact,
  onOpenFromLibrary,
  onRenameArtifact,
  onRestoreVersion,
  onSelectArtifact,
  onSelectionChange,
  onToggleExpand,
  saveState,
}: {
  readonly activeArtifactId: string | null;
  readonly artifacts: readonly WorkspaceArtifactWithVersionsDto[];
  readonly expanded: boolean;
  readonly onAskEve?: (promptHint?: string) => void;
  readonly onChangeContent: (
    artifactId: string,
    nextContent: WorkspaceArtifactContent,
    summary?: string,
  ) => void;
  readonly onCheckpoint: (artifactId: string) => void | Promise<void>;
  readonly onClose: () => void;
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
  readonly onSelectionChange?: (selection: CanvasSelectionContext | undefined) => void;
  readonly onToggleExpand: () => void;
  readonly saveState: CanvasSaveState;
}) {
  const activeArtifact =
    artifacts.find((item) => item.id === activeArtifactId) ?? artifacts[0] ?? null;
  const activeVersion: WorkspaceArtifactVersionDto | null = activeArtifact
    ? activeArtifact.versions.find((v) => v.id === activeArtifact.activeVersionId) ??
      activeArtifact.versions[0] ??
      null
    : null;

  const [titleDraft, setTitleDraft] = useState(activeArtifact?.title ?? "");
  const [historyOpen, setHistoryOpen] = useState(false);

  useEffect(() => {
    setTitleDraft(activeArtifact?.title ?? "");
  }, [activeArtifact?.id, activeArtifact?.title]);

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

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col bg-background">
      {/* Tab strip */}
      <div className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-border bg-muted/20 px-2">
        <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
          {artifacts.map((item) => {
            const reg = CANVAS_KIND_REGISTRY[item.kind];
            const Icon = reg.icon;
            const isActive = item.id === activeArtifact?.id;
            return (
              <button
                className={cn(
                  "flex max-w-44 shrink-0 cursor-pointer items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs transition-colors",
                  isActive
                    ? "bg-background font-medium text-foreground shadow-xs ring-1 ring-border/70"
                    : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                )}
                key={item.id}
                onClick={() => onSelectArtifact(item.id)}
                type="button"
              >
                <Icon className="size-3.5 shrink-0" />
                <span className="truncate">{item.title}</span>
              </button>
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
            <DropdownMenuContent align="start" className="w-56">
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

      {/* Active artifact header + editor surface */}
      {activeArtifact && activeVersion && registration && EditorComponent ? (
        <>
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
              <span className="hidden shrink-0 items-center gap-1 text-[11px] text-muted-foreground sm:inline-flex">
                {saveState === "saving" ? (
                  <>
                    <Loader2Icon className="size-3 animate-spin" />
                    Saving…
                  </>
                ) : saveState === "saved" ? (
                  <>
                    <CheckIcon className="size-3 text-emerald-500" />
                    Saved
                  </>
                ) : saveState === "error" ? (
                  <span className="text-destructive">Save failed</span>
                ) : (
                  <>v{activeVersion.versionNumber}</>
                )}
              </span>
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
              {onMoveArtifact || onCopyArtifactToLibrary ? (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      aria-label="Library folder actions"
                      size="icon-xs"
                      type="button"
                      variant="ghost"
                    >
                      <FolderInputIcon className="size-3.5" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-48">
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
                  </DropdownMenuContent>
                </DropdownMenu>
              ) : null}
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
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    aria-label="Delete artifact"
                    className="text-muted-foreground hover:text-destructive"
                    onClick={() => void onDeleteArtifact(activeArtifact.id)}
                    size="icon-xs"
                    type="button"
                    variant="ghost"
                  >
                    <Trash2Icon className="size-3.5" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="bottom">Delete artifact</TooltipContent>
              </Tooltip>
            </div>
          </div>

          <ArtifactDiffBar
            activeVersion={activeVersion}
            artifact={activeArtifact}
            onRestoreVersion={onRestoreVersion}
          />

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
        </>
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
              Restore any prior checkpoint created by you or eve.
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
                  {!isCurrent && activeArtifact ? (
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
                  ) : null}
                </div>
              );
            })}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
