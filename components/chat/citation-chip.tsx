"use client";

import { ExternalLinkIcon, FileTextIcon, FolderIcon, GlobeIcon, PaperclipIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
} from "@/components/ui/hover-card";
import type { CitationSource } from "@/lib/chat/citations";
import { isSafeExternalUrl } from "@/lib/chat/safe-links";

function SourceKindIcon({ kind }: { readonly kind: CitationSource["kind"] }) {
  switch (kind) {
    case "attachment":
      return <PaperclipIcon className="size-3 shrink-0 text-muted-foreground" />;
    case "artifact":
      return <FileTextIcon className="size-3 shrink-0 text-muted-foreground" />;
    case "folder":
      return <FolderIcon className="size-3 shrink-0 text-muted-foreground" />;
    case "web":
      return <GlobeIcon className="size-3 shrink-0 text-muted-foreground" />;
  }
}

export function CitationChip({
  onOpenArtifact,
  source,
}: {
  readonly source: CitationSource;
  readonly onOpenArtifact?: (artifactId: string) => void;
}) {
  const safeExternalUrl =
    source.url && isSafeExternalUrl(source.url) ? source.url : null;

  return (
    <HoverCard closeDelay={120} openDelay={160}>
      <HoverCardTrigger asChild>
        <button
          aria-label={`Source ${source.index}: ${source.title}`}
          className="mx-0.5 inline-flex h-4 min-w-4 cursor-pointer items-center justify-center rounded border border-border/80 bg-muted/60 px-1 align-super font-mono text-[10px] leading-none font-medium text-foreground/85 transition-colors hover:border-foreground/40 hover:bg-muted hover:text-foreground"
          type="button"
        >
          {source.index}
        </button>
      </HoverCardTrigger>
      <HoverCardContent align="start" className="w-80 space-y-2 p-3 text-xs">
        <div className="flex items-start gap-2">
          <SourceKindIcon kind={source.kind} />
          <div className="min-w-0 flex-1">
            <div className="truncate font-medium text-foreground">
              [{source.index}] {source.title}
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-1">
              {source.versionNumber !== undefined ? (
                <Badge className="px-1.5 py-0 font-mono text-[10px]" variant="outline">
                  v{source.versionNumber}
                </Badge>
              ) : null}
              {source.sheetName ? (
                <Badge className="px-1.5 py-0 text-[10px]" variant="outline">
                  {source.sheetName}
                </Badge>
              ) : null}
              {source.pageOrRow !== undefined ? (
                <Badge className="px-1.5 py-0 text-[10px]" variant="outline">
                  {typeof source.pageOrRow === "number"
                    ? `Page ${source.pageOrRow}`
                    : source.pageOrRow}
                </Badge>
              ) : null}
              {source.sectionHeading ? (
                <Badge className="max-w-44 truncate px-1.5 py-0 text-[10px]" variant="secondary">
                  {source.sectionHeading}
                </Badge>
              ) : null}
              {source.date ? (
                <span className="text-[10px] text-muted-foreground">
                  {new Date(source.date).toLocaleDateString()}
                </span>
              ) : null}
            </div>
          </div>
        </div>

        <blockquote className="max-h-36 overflow-y-auto rounded border border-border/70 bg-muted/30 px-2.5 py-1.5 text-[11px] leading-relaxed whitespace-pre-wrap text-foreground/90">
          {source.excerpt}
        </blockquote>

        <div className="flex items-center justify-end gap-1.5">
          {source.artifactId && onOpenArtifact ? (
            <Button
              onClick={() => onOpenArtifact(source.artifactId!)}
              size="xs"
              type="button"
              variant="secondary"
            >
              <FileTextIcon className="size-3" />
              Open in Canvas
            </Button>
          ) : null}
          {safeExternalUrl ? (
            <Button asChild size="xs" variant="outline">
              <a href={safeExternalUrl} rel="noreferrer" target="_blank">
                <ExternalLinkIcon className="size-3" />
                Open source
              </a>
            </Button>
          ) : null}
        </div>
      </HoverCardContent>
    </HoverCard>
  );
}
