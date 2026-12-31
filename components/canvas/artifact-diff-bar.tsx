"use client";

import { useMemo, useState } from "react";
import {
  CheckIcon,
  EyeIcon,
  GitCompareArrowsIcon,
  RotateCcwIcon,
  SparklesIcon,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { computeArtifactDiff } from "@/lib/canvas/artifact-diff";
import {
  computeDocumentSemanticDiff,
  computeSheetSemanticDiff,
  isSemanticDiffImplementedKind,
  type DocumentBlockType,
  type SheetCellChangeKind,
} from "@/lib/canvas/semantic-diff";
import type {
  BrowserCanvasContent,
  DocumentCanvasContent,
  SheetCanvasContent,
  WorkspaceArtifactVersionDto,
  WorkspaceArtifactWithVersionsDto,
} from "@/lib/canvas/types";
import { cn } from "@/lib/utils";

function isSafeImg(src: string | undefined): src is string {
  if (!src) return false;
  return (
    /^data:image\/(?:png|jpeg|webp);base64,/i.test(src) ||
    /^https:\/\//i.test(src)
  );
}

const BLOCK_TYPE_LABELS: Readonly<Record<DocumentBlockType, string>> = {
  heading: "Heading",
  paragraph: "Paragraph",
  listItem: "List",
  taskItem: "Task",
  blockquote: "Quote",
  codeBlock: "Code",
  table: "Table",
  horizontalRule: "Rule",
};

const SHEET_CHANGE_LABELS: Readonly<Record<SheetCellChangeKind, string>> = {
  added: "Added",
  removed: "Removed",
  formula: "Formula",
  value: "Value",
  both: "Both",
  format: "Format",
};

function formatDelta(delta: number | null): string {
  if (delta === null || !Number.isFinite(delta)) return "—";
  const rounded = Number(delta.toPrecision(6));
  return `${rounded > 0 ? "+" : ""}${rounded}`;
}

export function ArtifactSemanticDiffDialog({
  artifact,
  nextVersion,
  onOpenChange,
  onRestoreVersion,
  open,
  previousVersion,
}: {
  readonly artifact: WorkspaceArtifactWithVersionsDto;
  readonly previousVersion: WorkspaceArtifactVersionDto;
  readonly nextVersion: WorkspaceArtifactVersionDto;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onRestoreVersion: (artifactId: string, versionId: string) => void | Promise<void>;
}) {
  const [docDiffView, setDocDiffView] = useState<"semantic" | "raw">("semantic");
  const [showToleranceDiffs, setShowToleranceDiffs] = useState(false);
  const [browserSide, setBrowserSide] = useState<"after" | "before">("after");

  const summaryDiff = useMemo(
    () => computeArtifactDiff(previousVersion.content, nextVersion.content),
    [nextVersion.content, previousVersion.content],
  );

  const documentSemantic = useMemo(() => {
    if (
      previousVersion.content.kind === "document" &&
      nextVersion.content.kind === "document"
    ) {
      return computeDocumentSemanticDiff(
        previousVersion.content as DocumentCanvasContent,
        nextVersion.content as DocumentCanvasContent,
      );
    }
    return null;
  }, [nextVersion.content, previousVersion.content]);

  const sheetSemantic = useMemo(() => {
    if (
      previousVersion.content.kind === "sheet" &&
      nextVersion.content.kind === "sheet"
    ) {
      return computeSheetSemanticDiff(
        previousVersion.content as SheetCanvasContent,
        nextVersion.content as SheetCanvasContent,
      );
    }
    return null;
  }, [nextVersion.content, previousVersion.content]);

  const prevBrowser =
    previousVersion.content.kind === "browser"
      ? (previousVersion.content as BrowserCanvasContent)
      : null;
  const nextBrowser =
    nextVersion.content.kind === "browser"
      ? (nextVersion.content as BrowserCanvasContent)
      : null;

  const isStagedKind = !isSemanticDiffImplementedKind(artifact.kind);
  const headlineSummary =
    documentSemantic?.summary ?? sheetSemantic?.summary ?? summaryDiff.summary;

  const visibleSheetCells = sheetSemantic
    ? showToleranceDiffs
      ? sheetSemantic.changedCells
      : sheetSemantic.changedCells.filter((c) => !c.withinTolerance)
    : [];

  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent className="max-h-[84vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle className="flex flex-wrap items-center gap-2">
            <GitCompareArrowsIcon className="size-4 text-muted-foreground" />
            <span>
              v{previousVersion.versionNumber} → v{nextVersion.versionNumber} —{" "}
              {artifact.title}
            </span>
          </DialogTitle>
          <DialogDescription>{headlineSummary}</DialogDescription>
        </DialogHeader>

        {/* Provenance metadata header */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border/70 bg-muted/20 px-3 py-2 text-[11px]">
          <div className="flex flex-wrap items-center gap-1.5 text-muted-foreground">
            <Badge variant={previousVersion.author === "eve" ? "secondary" : "outline"}>
              v{previousVersion.versionNumber} ·{" "}
              {previousVersion.author === "eve" ? "eve" : "You"}
            </Badge>
            <span>→</span>
            <Badge variant={nextVersion.author === "eve" ? "secondary" : "outline"}>
              v{nextVersion.versionNumber} ·{" "}
              {nextVersion.author === "eve" ? "eve" : "You"}
            </Badge>
            {nextVersion.actorType ? (
              <Badge className="font-mono text-[10px]" variant="outline">
                {nextVersion.actorType}
              </Badge>
            ) : null}
            {nextVersion.sourceTurnId ? (
              <Badge className="font-mono text-[10px]" variant="outline">
                turn:{nextVersion.sourceTurnId.slice(0, 8)}
              </Badge>
            ) : null}
            <span>{new Date(nextVersion.createdAt).toLocaleString()}</span>
            {isStagedKind ? (
              <Badge className="text-[10px]" variant="outline">
                Summary diff · full semantic diff staged for Phase 2/3
              </Badge>
            ) : null}
          </div>
          <Button
            onClick={() => {
              void onRestoreVersion(artifact.id, previousVersion.id);
              onOpenChange(false);
            }}
            size="xs"
            type="button"
            variant="secondary"
          >
            <RotateCcwIcon className="size-3" />
            Restore v{previousVersion.versionNumber}
          </Button>
        </div>

        {/* Document semantic diff + Level-2 raw toggle */}
        {documentSemantic && summaryDiff.kind === "document" ? (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-1.5">
                <Badge className="font-mono text-[10px]" variant="outline">
                  {documentSemantic.mode === "prosemirror"
                    ? "ProseMirror blocks"
                    : "Markdown blocks"}
                </Badge>
                <span className="text-[11px] text-muted-foreground">
                  +{documentSemantic.wordsAdded} / −{documentSemantic.wordsRemoved} words
                </span>
              </div>
              <div className="flex items-center gap-1 rounded-md border border-border/70 p-0.5">
                <button
                  className={cn(
                    "cursor-pointer rounded px-2 py-0.5 text-[11px] transition-colors",
                    docDiffView === "semantic"
                      ? "bg-muted font-medium text-foreground"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                  onClick={() => setDocDiffView("semantic")}
                  type="button"
                >
                  Semantic
                </button>
                <button
                  className={cn(
                    "cursor-pointer rounded px-2 py-0.5 text-[11px] transition-colors",
                    docDiffView === "raw"
                      ? "bg-muted font-medium text-foreground"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                  onClick={() => setDocDiffView("raw")}
                  type="button"
                >
                  Raw markdown lines
                </button>
              </div>
            </div>

            {docDiffView === "semantic" ? (
              <div className="max-h-96 space-y-1.5 overflow-y-auto rounded-md border border-border bg-muted/15 p-2.5 text-xs">
                {documentSemantic.blocks.length === 0 ? (
                  <p className="py-4 text-center text-muted-foreground">
                    No blocks to compare.
                  </p>
                ) : (
                  documentSemantic.blocks.map((block, idx) => {
                    const label =
                      block.blockType === "heading" && block.level
                        ? `H${block.level}`
                        : BLOCK_TYPE_LABELS[block.blockType];
                    return (
                      <div
                        className={cn(
                          "rounded-md border px-2.5 py-1.5",
                          block.kind === "added" &&
                            "border-emerald-500/30 bg-emerald-500/10 text-emerald-950 dark:text-emerald-100",
                          block.kind === "removed" &&
                            "border-rose-500/30 bg-rose-500/10 text-rose-950 dark:text-rose-100",
                          block.kind === "modified" &&
                            "border-sky-500/30 bg-sky-500/5 text-foreground",
                          block.kind === "unchanged" &&
                            "border-border/40 bg-background/60 text-muted-foreground",
                        )}
                        key={idx}
                      >
                        <div className="mb-0.5 flex items-center gap-1.5">
                          <Badge className="px-1.5 py-0 font-mono text-[10px]" variant="outline">
                            {label}
                          </Badge>
                          {block.kind !== "unchanged" ? (
                            <span className="text-[10px] font-medium uppercase tracking-wide opacity-75">
                              {block.kind}
                            </span>
                          ) : null}
                        </div>
                        {block.kind === "modified" && block.spans ? (
                          <div className="whitespace-pre-wrap leading-relaxed">
                            {block.spans.map((span, sIdx) => (
                              <span
                                className={cn(
                                  span.kind === "inserted" &&
                                    "rounded-xs bg-emerald-500/25 px-0.5 text-emerald-900 dark:text-emerald-200",
                                  span.kind === "deleted" &&
                                    "rounded-xs bg-rose-500/25 px-0.5 text-rose-900 line-through dark:text-rose-200",
                                )}
                                key={sIdx}
                              >
                                {span.text}
                              </span>
                            ))}
                          </div>
                        ) : (
                          <div
                            className={cn(
                              "whitespace-pre-wrap leading-relaxed",
                              block.kind === "removed" && "line-through",
                            )}
                          >
                            {block.afterText ?? block.beforeText ?? ""}
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            ) : (
              <div className="max-h-96 overflow-x-auto overflow-y-auto rounded-md border border-border bg-muted/20 font-mono text-[11px]">
                {summaryDiff.lines.map((line, idx) => (
                  <div
                    className={cn(
                      "whitespace-pre-wrap px-3 py-0.5",
                      line.kind === "added" &&
                        "bg-emerald-500/15 text-emerald-900 dark:text-emerald-200",
                      line.kind === "removed" &&
                        "bg-rose-500/15 text-rose-900 line-through dark:text-rose-200",
                      line.kind === "same" && "text-muted-foreground",
                    )}
                    key={idx}
                  >
                    <span className="mr-2 select-none opacity-60">
                      {line.kind === "added" ? "+" : line.kind === "removed" ? "−" : " "}
                    </span>
                    {line.text || " "}
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : null}

        {/* Sheet coordinate & formula semantic diff */}
        {sheetSemantic ? (
          <div className="space-y-2.5 text-xs">
            {sheetSemantic.addedSheets.length > 0 ? (
              <p className="text-emerald-700 dark:text-emerald-300">
                Added sheets: {sheetSemantic.addedSheets.join(", ")}
              </p>
            ) : null}
            {sheetSemantic.removedSheets.length > 0 ? (
              <p className="text-rose-700 dark:text-rose-300">
                Removed sheets: {sheetSemantic.removedSheets.join(", ")}
              </p>
            ) : null}
            {sheetSemantic.renamedColumns.length > 0 ? (
              <div className="space-y-1 rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px]">
                <div className="font-medium text-foreground">
                  Detected column renames
                </div>
                {sheetSemantic.renamedColumns.map((col) => (
                  <div className="font-mono text-muted-foreground" key={`${col.sheetId}-${col.colKey}`}>
                    {col.sheetName}!Col {col.colKey}: &ldquo;{col.beforeHeader}&rdquo; → &ldquo;
                    {col.afterHeader}&rdquo; ({Math.round(col.matchRatio * 100)}% row match)
                  </div>
                ))}
              </div>
            ) : null}
            {sheetSemantic.toleranceFilteredCount > 0 ? (
              <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                <span>
                  {sheetSemantic.toleranceFilteredCount} rounding diff
                  {sheetSemantic.toleranceFilteredCount === 1 ? "" : "s"} within tolerance (±
                  {sheetSemantic.numericTolerance})
                </span>
                <button
                  className="cursor-pointer underline underline-offset-2 hover:text-foreground"
                  onClick={() => setShowToleranceDiffs((prev) => !prev)}
                  type="button"
                >
                  {showToleranceDiffs ? "Hide rounding diffs" : "Show rounding diffs"}
                </button>
              </div>
            ) : null}
            {visibleSheetCells.length === 0 ? (
              <p className="py-4 text-center text-muted-foreground">
                No cell changes{sheetSemantic.toleranceFilteredCount > 0 ? " outside tolerance" : ""}.
              </p>
            ) : (
              <div className="max-h-80 overflow-auto rounded-md border border-border">
                <table className="w-full text-left font-mono text-[11px]">
                  <thead className="sticky top-0 border-b border-border bg-muted/60 backdrop-blur-xs">
                    <tr>
                      <th className="px-2 py-1.5">Cell</th>
                      <th className="px-2 py-1.5">Change</th>
                      <th className="px-2 py-1.5">Before</th>
                      <th className="px-2 py-1.5">After</th>
                      <th className="px-2 py-1.5 text-right">Delta</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleSheetCells.map((entry, idx) => (
                      <tr
                        className={cn(
                          "border-b border-border/50 last:border-0",
                          entry.withinTolerance && "opacity-60",
                        )}
                        key={`${entry.sheetId}-${entry.ref}-${idx}`}
                      >
                        <td className="px-2 py-1.5 font-medium whitespace-nowrap">
                          {entry.sheetName}!{entry.ref}
                        </td>
                        <td className="px-2 py-1.5 whitespace-nowrap">
                          <Badge className="px-1.5 py-0 text-[10px]" variant="outline">
                            {SHEET_CHANGE_LABELS[entry.changeKind]}
                          </Badge>
                        </td>
                        <td className="px-2 py-1.5 text-rose-700 dark:text-rose-300">
                          {entry.beforeFormula ? (
                            <div>
                              <div className="opacity-80">{entry.beforeFormula}</div>
                              <div>= {entry.beforeEvaluated || "∅"}</div>
                            </div>
                          ) : (
                            <span>{entry.beforeEvaluated || entry.beforeRaw || "∅"}</span>
                          )}
                        </td>
                        <td className="px-2 py-1.5 text-emerald-700 dark:text-emerald-300">
                          {entry.afterFormula ? (
                            <div>
                              <div className="opacity-80">{entry.afterFormula}</div>
                              <div>= {entry.afterEvaluated || "∅"}</div>
                            </div>
                          ) : (
                            <span>{entry.afterEvaluated || entry.afterRaw || "∅"}</span>
                          )}
                        </td>
                        <td className="px-2 py-1.5 text-right whitespace-nowrap text-muted-foreground">
                          {formatDelta(entry.numericDelta)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        ) : null}

        {summaryDiff.kind === "slides" ? (
          <div className="space-y-2 text-xs">
            {summaryDiff.themeChanged ? (
              <p className="text-muted-foreground">
                Theme: <span className="font-mono">{summaryDiff.previousTheme}</span> →{" "}
                <span className="font-mono text-foreground">{summaryDiff.nextTheme}</span>
              </p>
            ) : null}
            {summaryDiff.slides.length === 0 ? (
              <p className="text-muted-foreground">No slide changes.</p>
            ) : (
              <div className="space-y-1.5">
                {summaryDiff.slides.map((entry) => (
                  <div
                    className="flex items-center justify-between rounded-md border border-border px-3 py-2"
                    key={`${entry.status}-${entry.slideId}`}
                  >
                    <span>
                      Slide {entry.index + 1}: {entry.title || "Untitled"}
                    </span>
                    <Badge
                      variant={
                        entry.status === "removed" ? "destructive" : "secondary"
                      }
                    >
                      {entry.status}
                    </Badge>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : null}

        {summaryDiff.kind === "browser" ? (
          <div className="space-y-3 text-xs">
            {summaryDiff.urlChanged ? (
              <p className="font-mono text-[11px] text-muted-foreground">
                {summaryDiff.previousUrl || "(none)"} →{" "}
                <span className="text-foreground">{summaryDiff.nextUrl || "(none)"}</span>
              </p>
            ) : null}
            {summaryDiff.hasBeforeScreenshot || summaryDiff.hasAfterScreenshot ? (
              <div className="space-y-2">
                <div className="flex items-center gap-1">
                  <Button
                    onClick={() => setBrowserSide("before")}
                    size="xs"
                    type="button"
                    variant={browserSide === "before" ? "secondary" : "ghost"}
                  >
                    Before (v{previousVersion.versionNumber})
                  </Button>
                  <Button
                    onClick={() => setBrowserSide("after")}
                    size="xs"
                    type="button"
                    variant={browserSide === "after" ? "secondary" : "ghost"}
                  >
                    After (v{nextVersion.versionNumber})
                  </Button>
                </div>
                {browserSide === "before" &&
                isSafeImg(prevBrowser?.snapshot?.screenshotDataUrl) ? (
                  <img
                    alt="Previous browser snapshot"
                    className="w-full rounded-md border border-border object-contain"
                    src={prevBrowser.snapshot.screenshotDataUrl}
                  />
                ) : browserSide === "after" &&
                  isSafeImg(nextBrowser?.snapshot?.screenshotDataUrl) ? (
                  <img
                    alt="Updated browser snapshot"
                    className="w-full rounded-md border border-border object-contain"
                    src={nextBrowser.snapshot.screenshotDataUrl}
                  />
                ) : (
                  <p className="rounded-md border border-dashed border-border p-4 text-center text-muted-foreground">
                    No screenshot stored for this version.
                  </p>
                )}
              </div>
            ) : null}
            {summaryDiff.excerptDiff.length > 0 ? (
              <div className="max-h-56 overflow-y-auto rounded-md border border-border bg-muted/20 font-mono text-[11px]">
                {summaryDiff.excerptDiff.map((line, idx) => (
                  <div
                    className={cn(
                      "whitespace-pre-wrap px-3 py-0.5",
                      line.kind === "added" &&
                        "bg-emerald-500/15 text-emerald-900 dark:text-emerald-200",
                      line.kind === "removed" &&
                        "bg-rose-500/15 text-rose-900 line-through dark:text-rose-200",
                      line.kind === "same" && "text-muted-foreground",
                    )}
                    key={idx}
                  >
                    <span className="mr-2 select-none opacity-60">
                      {line.kind === "added" ? "+" : line.kind === "removed" ? "−" : " "}
                    </span>
                    {line.text || " "}
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}

        {summaryDiff.kind === "board" ? (
          <div className="space-y-1.5 text-xs">
            {summaryDiff.addedItems.map((title, idx) => (
              <div className="rounded bg-emerald-500/10 px-2.5 py-1" key={`a-${idx}`}>
                + {title}
              </div>
            ))}
            {summaryDiff.updatedItems.map((title, idx) => (
              <div className="rounded bg-sky-500/10 px-2.5 py-1" key={`u-${idx}`}>
                ~ {title}
              </div>
            ))}
            {summaryDiff.removedItems.map((title, idx) => (
              <div className="rounded bg-rose-500/10 px-2.5 py-1 line-through" key={`r-${idx}`}>
                − {title}
              </div>
            ))}
          </div>
        ) : null}

        {summaryDiff.kind === "media" ? (
          <div className="space-y-1.5 text-xs">
            {summaryDiff.addedItems.map((title, idx) => (
              <div className="rounded bg-emerald-500/10 px-2.5 py-1" key={`ma-${idx}`}>
                + {title}
              </div>
            ))}
            {summaryDiff.removedItems.map((title, idx) => (
              <div className="rounded bg-rose-500/10 px-2.5 py-1 line-through" key={`mr-${idx}`}>
                − {title}
              </div>
            ))}
            {summaryDiff.annotationDelta !== 0 ? (
              <p className="text-muted-foreground">
                Annotation count change: {summaryDiff.annotationDelta > 0 ? "+" : ""}
                {summaryDiff.annotationDelta}
              </p>
            ) : null}
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

export function ArtifactDiffBar({
  activeVersion,
  artifact,
  onRestoreVersion,
}: {
  readonly activeVersion: WorkspaceArtifactVersionDto;
  readonly artifact: WorkspaceArtifactWithVersionsDto;
  readonly onRestoreVersion: (artifactId: string, versionId: string) => void | Promise<void>;
}) {
  const [dismissedKeys, setDismissedKeys] = useState<Set<string>>(() => new Set());
  const [diffOpen, setDiffOpen] = useState(false);

  const previousVersion = useMemo(() => {
    const older = artifact.versions.filter(
      (v) => v.versionNumber < activeVersion.versionNumber,
    );
    if (older.length === 0) return null;
    return older.reduce((best, cur) =>
      cur.versionNumber > best.versionNumber ? cur : best,
    );
  }, [activeVersion.versionNumber, artifact.versions]);

  const dismissKey = `${artifact.id}:${activeVersion.id}`;

  const summary = useMemo(() => {
    if (!previousVersion) return null;
    if (
      previousVersion.content.kind === "document" &&
      activeVersion.content.kind === "document"
    ) {
      return computeDocumentSemanticDiff(
        previousVersion.content as DocumentCanvasContent,
        activeVersion.content as DocumentCanvasContent,
      ).summary;
    }
    if (
      previousVersion.content.kind === "sheet" &&
      activeVersion.content.kind === "sheet"
    ) {
      return computeSheetSemanticDiff(
        previousVersion.content as SheetCanvasContent,
        activeVersion.content as SheetCanvasContent,
      ).summary;
    }
    return computeArtifactDiff(previousVersion.content, activeVersion.content).summary;
  }, [activeVersion.content, previousVersion]);

  if (
    activeVersion.author !== "eve" ||
    !previousVersion ||
    !summary ||
    dismissedKeys.has(dismissKey)
  ) {
    return null;
  }

  return (
    <>
      <div className="canvas-no-print flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-sky-500/30 bg-sky-500/10 px-3 py-1.5 text-xs">
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          <SparklesIcon className="size-3.5 shrink-0 text-sky-600 dark:text-sky-400" />
          <span className="truncate text-foreground">
            eve updated this artifact (v{activeVersion.versionNumber}):{" "}
            <span className="text-muted-foreground">
              {activeVersion.summary || summary}
            </span>
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <Button
            className="h-6 text-[11px]"
            onClick={() => setDiffOpen(true)}
            size="xs"
            type="button"
            variant="outline"
          >
            <EyeIcon className="size-3" />
            View diff
          </Button>
          <Button
            className="h-6 text-[11px]"
            onClick={() =>
              setDismissedKeys((prev) => {
                const next = new Set(prev);
                next.add(dismissKey);
                return next;
              })
            }
            size="xs"
            type="button"
            variant="ghost"
          >
            <CheckIcon className="size-3" />
            Keep
          </Button>
          <Button
            className="h-6 text-[11px]"
            onClick={() =>
              void onRestoreVersion(artifact.id, previousVersion.id)
            }
            size="xs"
            type="button"
            variant="secondary"
          >
            <RotateCcwIcon className="size-3" />
            Revert to v{previousVersion.versionNumber}
          </Button>
        </div>
      </div>

      <ArtifactSemanticDiffDialog
        artifact={artifact}
        nextVersion={activeVersion}
        onOpenChange={setDiffOpen}
        onRestoreVersion={onRestoreVersion}
        open={diffOpen}
        previousVersion={previousVersion}
      />
    </>
  );
}
