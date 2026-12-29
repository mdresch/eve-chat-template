"use client";

import { useEffect, useState } from "react";
import { EyeIcon, PencilIcon } from "lucide-react";
import { Markdown } from "@/components/chat/markdown";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import type { CanvasEditorProps } from "@/components/canvas/registry";
import {
  isValidArtifactContent,
  type WorkspaceArtifactKind,
} from "@/lib/canvas/types";

const PHASE_LABEL_BY_KIND: Record<WorkspaceArtifactKind, string> = {
  document: "Phase 2 adds TipTap rich text & .docx export",
  browser: "Phase 2 adds embed & snapshot browser chrome",
  sheet: "Phase 3 adds grid & hyperformula engine",
  slides: "Phase 4 adds 16:9 slide editor & .pptx export",
  board: "Phase 6 adds Kanban, Table & Timeline views",
  media: "Phase 6 adds gallery, compare slider & PDF reader",
};

export default function PlaceholderCanvasEditor({
  activeVersion,
  artifact,
  onChangeContent,
  onSelectionChange,
}: CanvasEditorProps) {
  const [docMode, setDocMode] = useState<"edit" | "preview">("edit");
  const [jsonText, setJsonText] = useState(() =>
    JSON.stringify(activeVersion.content, null, 2),
  );
  const [jsonError, setJsonError] = useState<string | null>(null);

  useEffect(() => {
    if (artifact.kind !== "document") {
      setJsonText(JSON.stringify(activeVersion.content, null, 2));
      setJsonError(null);
    }
  }, [activeVersion.id, activeVersion.content, artifact.kind]);

  if (activeVersion.content.kind === "document") {
    const markdown = activeVersion.content.markdown;
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="flex items-center justify-between gap-2 border-b border-border/60 bg-muted/20 px-3 py-1.5">
          <div className="flex items-center gap-1">
            <Button
              onClick={() => setDocMode("edit")}
              size="xs"
              type="button"
              variant={docMode === "edit" ? "secondary" : "ghost"}
            >
              <PencilIcon className="size-3" />
              Markdown
            </Button>
            <Button
              onClick={() => setDocMode("preview")}
              size="xs"
              type="button"
              variant={docMode === "preview" ? "secondary" : "ghost"}
            >
              <EyeIcon className="size-3" />
              Preview
            </Button>
          </div>
          <Badge className="text-[10px] font-normal" variant="outline">
            {PHASE_LABEL_BY_KIND.document}
          </Badge>
        </div>

        {docMode === "edit" ? (
          <Textarea
            className="min-h-0 flex-1 resize-none rounded-none border-0 bg-transparent p-4 font-mono text-xs leading-relaxed focus-visible:ring-0"
            onChange={(event) => {
              onChangeContent({
                kind: "document",
                markdown: event.target.value,
              });
            }}
            onSelect={(event) => {
              const target = event.currentTarget;
              const selected = target.value
                .slice(target.selectionStart, target.selectionEnd)
                .trim();
              onSelectionChange?.(
                selected
                  ? {
                      summary: `Selected ${selected.length} chars`,
                      text: selected,
                    }
                  : undefined,
              );
            }}
            placeholder="Write Markdown here..."
            value={markdown}
          />
        ) : (
          <div className="min-h-0 flex-1 overflow-y-auto p-5">
            {markdown.trim().length > 0 ? (
              <Markdown>{markdown}</Markdown>
            ) : (
              <p className="text-xs text-muted-foreground">Document is empty.</p>
            )}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center justify-between gap-2 border-b border-border/60 bg-muted/20 px-3 py-1.5">
        <span className="text-[11px] font-medium text-muted-foreground">
          JSON Content Editor
        </span>
        <Badge className="text-[10px] font-normal" variant="outline">
          {PHASE_LABEL_BY_KIND[artifact.kind]}
        </Badge>
      </div>
      <div className="flex min-h-0 flex-1 flex-col p-3">
        <Textarea
          className="min-h-0 flex-1 resize-none font-mono text-[11px] leading-relaxed"
          onChange={(event) => {
            const next = event.target.value;
            setJsonText(next);
            try {
              const parsed = JSON.parse(next) as unknown;
              if (!isValidArtifactContent(parsed, artifact.kind)) {
                setJsonError(
                  `JSON does not match the "${artifact.kind}" artifact schema.`,
                );
                return;
              }
              setJsonError(null);
              onChangeContent(parsed);
            } catch (error) {
              setJsonError(
                error instanceof Error ? error.message : "Invalid JSON.",
              );
            }
          }}
          value={jsonText}
        />
        {jsonError ? (
          <p className="mt-2 rounded-md border border-destructive/40 bg-destructive/10 px-2.5 py-1.5 text-xs text-destructive">
            {jsonError}
          </p>
        ) : null}
      </div>
    </div>
  );
}
