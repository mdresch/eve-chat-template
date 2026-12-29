"use client";

import { useMemo, useState } from "react";
import {
  CheckIcon,
  EyeIcon,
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
import type {
  BrowserCanvasContent,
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
  const [browserSide, setBrowserSide] = useState<"after" | "before">("after");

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

  const diff = useMemo(() => {
    if (!previousVersion) return null;
    return computeArtifactDiff(previousVersion.content, activeVersion.content);
  }, [activeVersion.content, previousVersion]);

  if (
    activeVersion.author !== "eve" ||
    !previousVersion ||
    !diff ||
    dismissedKeys.has(dismissKey)
  ) {
    return null;
  }

  const prevBrowser =
    previousVersion.content.kind === "browser"
      ? (previousVersion.content as BrowserCanvasContent)
      : null;
  const nextBrowser =
    activeVersion.content.kind === "browser"
      ? (activeVersion.content as BrowserCanvasContent)
      : null;

  return (
    <>
      <div className="canvas-no-print flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-sky-500/30 bg-sky-500/10 px-3 py-1.5 text-xs">
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          <SparklesIcon className="size-3.5 shrink-0 text-sky-600 dark:text-sky-400" />
          <span className="truncate text-foreground">
            eve updated this artifact (v{activeVersion.versionNumber}):{" "}
            <span className="text-muted-foreground">
              {activeVersion.summary || diff.summary}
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

      <Dialog onOpenChange={setDiffOpen} open={diffOpen}>
        <DialogContent className="max-h-[82vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>
              Changes in v{activeVersion.versionNumber} — {artifact.title}
            </DialogTitle>
            <DialogDescription>
              Comparing v{previousVersion.versionNumber} → v{activeVersion.versionNumber} ·{" "}
              {diff.summary}
            </DialogDescription>
          </DialogHeader>

          {diff.kind === "document" ? (
            <div className="overflow-x-auto rounded-md border border-border bg-muted/20 font-mono text-[11px]">
              {diff.lines.map((line, idx) => (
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

          {diff.kind === "sheet" ? (
            <div className="space-y-2 text-xs">
              {diff.addedSheets.length > 0 ? (
                <p className="text-emerald-700 dark:text-emerald-300">
                  Added sheets: {diff.addedSheets.join(", ")}
                </p>
              ) : null}
              {diff.removedSheets.length > 0 ? (
                <p className="text-rose-700 dark:text-rose-300">
                  Removed sheets: {diff.removedSheets.join(", ")}
                </p>
              ) : null}
              {diff.changedCells.length === 0 ? (
                <p className="text-muted-foreground">No cell changes.</p>
              ) : (
                <div className="max-h-72 overflow-y-auto rounded-md border border-border">
                  <table className="w-full text-left font-mono text-[11px]">
                    <thead className="border-b border-border bg-muted/40">
                      <tr>
                        <th className="px-2 py-1.5">Cell</th>
                        <th className="px-2 py-1.5">Before</th>
                        <th className="px-2 py-1.5">After</th>
                      </tr>
                    </thead>
                    <tbody>
                      {diff.changedCells.map((entry, idx) => (
                        <tr className="border-b border-border/50 last:border-0" key={idx}>
                          <td className="px-2 py-1 font-medium">
                            {entry.sheetName}!{entry.ref}
                          </td>
                          <td className="px-2 py-1 text-rose-700 dark:text-rose-300">
                            {entry.before || "∅"}
                          </td>
                          <td className="px-2 py-1 text-emerald-700 dark:text-emerald-300">
                            {entry.after || "∅"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          ) : null}

          {diff.kind === "slides" ? (
            <div className="space-y-2 text-xs">
              {diff.themeChanged ? (
                <p className="text-muted-foreground">
                  Theme: <span className="font-mono">{diff.previousTheme}</span> →{" "}
                  <span className="font-mono text-foreground">{diff.nextTheme}</span>
                </p>
              ) : null}
              {diff.slides.length === 0 ? (
                <p className="text-muted-foreground">No slide changes.</p>
              ) : (
                <div className="space-y-1.5">
                  {diff.slides.map((entry) => (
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

          {diff.kind === "browser" ? (
            <div className="space-y-3 text-xs">
              {diff.urlChanged ? (
                <p className="font-mono text-[11px] text-muted-foreground">
                  {diff.previousUrl || "(none)"} →{" "}
                  <span className="text-foreground">{diff.nextUrl || "(none)"}</span>
                </p>
              ) : null}
              {diff.hasBeforeScreenshot || diff.hasAfterScreenshot ? (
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
                      After (v{activeVersion.versionNumber})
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
              {diff.excerptDiff.length > 0 ? (
                <div className="max-h-56 overflow-y-auto rounded-md border border-border bg-muted/20 font-mono text-[11px]">
                  {diff.excerptDiff.map((line, idx) => (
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

          {diff.kind === "board" ? (
            <div className="space-y-1.5 text-xs">
              {diff.addedItems.map((title, idx) => (
                <div className="rounded bg-emerald-500/10 px-2.5 py-1" key={`a-${idx}`}>
                  + {title}
                </div>
              ))}
              {diff.updatedItems.map((title, idx) => (
                <div className="rounded bg-sky-500/10 px-2.5 py-1" key={`u-${idx}`}>
                  ~ {title}
                </div>
              ))}
              {diff.removedItems.map((title, idx) => (
                <div className="rounded bg-rose-500/10 px-2.5 py-1 line-through" key={`r-${idx}`}>
                  − {title}
                </div>
              ))}
            </div>
          ) : null}

          {diff.kind === "media" ? (
            <div className="space-y-1.5 text-xs">
              {diff.addedItems.map((title, idx) => (
                <div className="rounded bg-emerald-500/10 px-2.5 py-1" key={`ma-${idx}`}>
                  + {title}
                </div>
              ))}
              {diff.removedItems.map((title, idx) => (
                <div className="rounded bg-rose-500/10 px-2.5 py-1 line-through" key={`mr-${idx}`}>
                  − {title}
                </div>
              ))}
              {diff.annotationDelta !== 0 ? (
                <p className="text-muted-foreground">
                  Annotation count change: {diff.annotationDelta > 0 ? "+" : ""}
                  {diff.annotationDelta}
                </p>
              ) : null}
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  );
}
