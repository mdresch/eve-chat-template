"use client";

import { useState } from "react";
import {
  CheckIcon,
  ExternalLinkIcon,
  FileTextIcon,
  FlagIcon,
  XIcon,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type {
  CitationFeedbackReason,
  CitationSource,
} from "@/lib/chat/citations";
import { isSafeExternalUrl } from "@/lib/chat/safe-links";

const FEEDBACK_OPTIONS: readonly {
  readonly reason: CitationFeedbackReason;
  readonly label: string;
}[] = [
  { reason: "wrong_source", label: "Wrong source" },
  { reason: "weak_source", label: "Weak source" },
  { reason: "missing_source", label: "Missing source" },
];

export function SourcesSidebar({
  chatId,
  messageId,
  onClose,
  onOpenArtifact,
  sources,
  workspaceId,
}: {
  readonly sources: readonly CitationSource[];
  readonly messageId: string;
  readonly chatId?: string;
  readonly workspaceId?: string;
  readonly onOpenArtifact?: (artifactId: string) => void;
  readonly onClose: () => void;
}) {
  const [feedbackBySource, setFeedbackBySource] = useState<
    Record<string, CitationFeedbackReason | "submitting" | "error">
  >({});

  const submitFeedback = async (
    source: CitationSource,
    reason: CitationFeedbackReason,
  ) => {
    setFeedbackBySource((prev) => ({ ...prev, [source.id]: "submitting" }));
    try {
      const response = await fetch("/api/citations/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(chatId ? { chatId } : {}),
          ...(workspaceId ? { workspaceId } : {}),
          messageId,
          sourceId: source.id,
          sourceKind: source.kind,
          ...(source.artifactId ? { artifactId: source.artifactId } : {}),
          ...(source.attachmentId ? { attachmentId: source.attachmentId } : {}),
          reason,
        }),
      });
      if (!response.ok) {
        setFeedbackBySource((prev) => ({ ...prev, [source.id]: "error" }));
        return;
      }
      setFeedbackBySource((prev) => ({ ...prev, [source.id]: reason }));
    } catch {
      setFeedbackBySource((prev) => ({ ...prev, [source.id]: "error" }));
    }
  };

  return (
    <div className="mx-3 mt-2 rounded-lg border border-border/80 bg-muted/20 p-3 text-xs">
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="font-medium text-foreground">
          Sources ({sources.length})
        </div>
        <Button
          aria-label="Close sources"
          onClick={onClose}
          size="icon-xs"
          type="button"
          variant="ghost"
        >
          <XIcon className="size-3.5" />
        </Button>
      </div>

      <div className="space-y-2">
        {sources.map((source) => {
          const state = feedbackBySource[source.id];
          const safeUrl =
            source.url && isSafeExternalUrl(source.url) ? source.url : null;
          return (
            <div
              className="space-y-1.5 rounded-md border border-border/70 bg-background/80 p-2.5"
              key={source.id}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
                  <span className="font-mono text-[10px] font-medium text-muted-foreground">
                    [{source.index}]
                  </span>
                  <span className="truncate font-medium text-foreground">
                    {source.title}
                  </span>
                  {source.versionNumber !== undefined ? (
                    <Badge className="px-1.5 py-0 font-mono text-[10px]" variant="outline">
                      v{source.versionNumber}
                    </Badge>
                  ) : null}
                  {source.pageOrRow !== undefined ? (
                    <Badge className="px-1.5 py-0 text-[10px]" variant="outline">
                      {typeof source.pageOrRow === "number"
                        ? `Page ${source.pageOrRow}`
                        : source.pageOrRow}
                    </Badge>
                  ) : null}
                  {source.sheetName ? (
                    <Badge className="px-1.5 py-0 text-[10px]" variant="outline">
                      {source.sheetName}
                    </Badge>
                  ) : null}
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  {source.artifactId && onOpenArtifact ? (
                    <Button
                      onClick={() => onOpenArtifact(source.artifactId!)}
                      size="xs"
                      type="button"
                      variant="ghost"
                    >
                      <FileTextIcon className="size-3" />
                      Open
                    </Button>
                  ) : null}
                  {safeUrl ? (
                    <Button asChild size="xs" variant="ghost">
                      <a href={safeUrl} rel="noreferrer" target="_blank">
                        <ExternalLinkIcon className="size-3" />
                      </a>
                    </Button>
                  ) : null}
                </div>
              </div>

              <p className="line-clamp-3 text-[11px] leading-relaxed text-muted-foreground">
                {source.excerpt}
              </p>

              {/* Level-2 retrieval quality feedback */}
              <div className="flex flex-wrap items-center gap-1 pt-0.5">
                {state && state !== "submitting" && state !== "error" ? (
                  <Badge className="gap-1 px-1.5 py-0 text-[10px]" variant="secondary">
                    <CheckIcon className="size-2.5 text-emerald-500" />
                    Recorded ({state.replace("_", " ")})
                  </Badge>
                ) : (
                  <>
                    <FlagIcon className="mr-0.5 size-2.5 text-muted-foreground/70" />
                    {FEEDBACK_OPTIONS.map((option) => (
                      <button
                        className="cursor-pointer rounded border border-border/60 px-1.5 py-0.5 text-[10px] text-muted-foreground transition-colors hover:border-foreground/30 hover:text-foreground disabled:opacity-50"
                        disabled={state === "submitting"}
                        key={option.reason}
                        onClick={() => void submitFeedback(source, option.reason)}
                        type="button"
                      >
                        {option.label}
                      </button>
                    ))}
                    {state === "error" ? (
                      <span className="text-[10px] text-destructive">
                        Failed to record
                      </span>
                    ) : null}
                  </>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
