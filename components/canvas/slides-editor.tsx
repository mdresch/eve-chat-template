"use client";

import { useEffect, useMemo, useState } from "react";
import {
  ArrowDownIcon,
  ArrowLeftIcon,
  ArrowRightIcon,
  ArrowUpIcon,
  CopyIcon,
  DownloadIcon,
  FileTextIcon,
  Loader2Icon,
  PlayIcon,
  PlusIcon,
  PrinterIcon,
  SparklesIcon,
  StickyNoteIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import type { CanvasEditorProps } from "@/components/canvas/registry";
import { Button } from "@/components/ui/button";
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
import { exportDeckToPptxBlob } from "@/lib/canvas/slides-pptx";
import { getCanvasStarterTemplatesByKind } from "@/lib/canvas/starter-templates";
import {
  SLIDE_LAYOUTS,
  SLIDE_THEMES,
  SLIDE_THEME_LIST,
  applySlidesPatches,
  createDefaultSlide,
  createDefaultSlideBlock,
  isSafeSlideImageSrc,
  normalizeSlidesCanvasContent,
  summarizeSlideForContext,
  type SlideThemeId,
} from "@/lib/canvas/slides-schema";
import type {
  SlideBlock,
  SlideItem,
  SlideLayout,
  SlidesCanvasContent,
} from "@/lib/canvas/types";
import { cn } from "@/lib/utils";

const LAYOUT_LABELS: Record<SlideLayout, string> = {
  title: "Title",
  content: "Content",
  "two-column": "Two Columns",
  metrics: "Metrics",
  table: "Table",
  quote: "Quote",
};

function toSafeFilename(title: string, ext: string): string {
  const base = title
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return `${base || "presentation"}.${ext}`;
}

export default function SlidesEditor({
  activeVersion,
  artifact,
  onAskEve,
  onChangeContent,
  onCrossArtifactAction,
  onSelectionChange,
}: CanvasEditorProps) {
  const content = useMemo(
    () => normalizeSlidesCanvasContent(activeVersion.content as SlidesCanvasContent),
    [activeVersion.content],
  );
  const [activeSlideId, setActiveSlideId] = useState(
    content.slides[0]?.id ?? "",
  );
  const [notesOpen, setNotesOpen] = useState(false);
  const [presenting, setPresenting] = useState(false);
  const [presentNotesOpen, setPresentNotesOpen] = useState(false);
  const [exportingPptx, setExportingPptx] = useState(false);

  const activeIndex = Math.max(
    0,
    content.slides.findIndex((s) => s.id === activeSlideId),
  );
  const activeSlide = content.slides[activeIndex] ?? content.slides[0] ?? null;
  const theme = SLIDE_THEMES[content.theme.id] ?? SLIDE_THEMES["clean-light"];

  useEffect(() => {
    if (activeSlide && activeSlide.id !== activeSlideId) {
      setActiveSlideId(activeSlide.id);
    }
  }, [activeSlide, activeSlideId]);

  useEffect(() => {
    if (!activeSlide) {
      onSelectionChange?.(undefined);
      return;
    }
    onSelectionChange?.({
      slideIndex: activeIndex,
      summary: `Slide ${activeIndex + 1}/${content.slides.length}: ${activeSlide.title}`,
      text: summarizeSlideForContext(
        activeSlide,
        activeIndex,
        content.slides.length,
      ),
    });
  }, [activeIndex, activeSlide, content.slides.length, onSelectionChange]);

  useEffect(() => {
    if (!presenting) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setPresenting(false);
      } else if (event.key === "ArrowRight" || event.key === " ") {
        event.preventDefault();
        const nextIdx = Math.min(content.slides.length - 1, activeIndex + 1);
        const nextSlide = content.slides[nextIdx];
        if (nextSlide) setActiveSlideId(nextSlide.id);
      } else if (event.key === "ArrowLeft") {
        event.preventDefault();
        const prevIdx = Math.max(0, activeIndex - 1);
        const prevSlide = content.slides[prevIdx];
        if (prevSlide) setActiveSlideId(prevSlide.id);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeIndex, content.slides, presenting]);

  const updateSlide = (
    slideId: string,
    patch: Partial<Omit<SlideItem, "id">>,
  ) => {
    onChangeContent(
      applySlidesPatches(content, [{ op: "updateSlide", slideId, patch }]),
    );
  };

  const updateBlock = (
    slide: SlideItem,
    blockId: string,
    updater: (block: SlideBlock) => SlideBlock,
  ) => {
    updateSlide(slide.id, {
      blocks: slide.blocks.map((blk) => (blk.id === blockId ? updater(blk) : blk)),
    });
  };

  const removeBlock = (slide: SlideItem, blockId: string) => {
    updateSlide(slide.id, {
      blocks: slide.blocks.filter((blk) => blk.id !== blockId),
    });
  };

  const handleAddSlide = (layout: SlideLayout) => {
    const newSlide = createDefaultSlide(layout, content.slides.length + 1);
    onChangeContent(
      applySlidesPatches(content, [
        { op: "addSlide", slide: newSlide, afterIndex: activeIndex },
      ]),
    );
    setActiveSlideId(newSlide.id);
  };

  const handleMoveSlide = (index: number, delta: -1 | 1) => {
    const targetIndex = index + delta;
    if (targetIndex < 0 || targetIndex >= content.slides.length) return;
    const ids = content.slides.map((s) => s.id);
    const [moved] = ids.splice(index, 1);
    if (!moved) return;
    ids.splice(targetIndex, 0, moved);
    onChangeContent(
      applySlidesPatches(content, [{ op: "reorderSlides", slideIds: ids }]),
    );
  };

  const handleExportPptx = async () => {
    setExportingPptx(true);
    try {
      const blob = await exportDeckToPptxBlob(artifact.title, content);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = toSafeFilename(artifact.title, "pptx");
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } finally {
      setExportingPptx(false);
    }
  };

  if (!activeSlide) {
    return (
      <div className="flex flex-1 items-center justify-center p-6 text-xs text-muted-foreground">
        No slides in deck.
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* Toolbar */}
      <div className="canvas-no-print flex flex-wrap items-center justify-between gap-1.5 border-b border-border/70 bg-muted/20 px-2.5 py-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <Select
            onValueChange={(val) =>
              updateSlide(activeSlide.id, { layout: val as SlideLayout })
            }
            value={activeSlide.layout}
          >
            <SelectTrigger className="h-7 w-32 text-[11px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {SLIDE_LAYOUTS.map((layout) => (
                <SelectItem key={layout} value={layout}>
                  {LAYOUT_LABELS[layout]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select
            onValueChange={(val) =>
              onChangeContent(
                applySlidesPatches(content, [
                  { op: "setTheme", theme: { id: val as SlideThemeId } },
                ]),
              )
            }
            value={content.theme.id}
          >
            <SelectTrigger className="h-7 w-32 text-[11px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {SLIDE_THEME_LIST.map((item) => (
                <SelectItem key={item.id} value={item.id}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="xs" type="button" variant="outline">
                <PlusIcon className="size-3" />
                Block
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-40">
              {(
                [
                  ["text", "Text paragraph"],
                  ["bullets", "Bullet list"],
                  ["metrics", "KPI metrics"],
                  ["table", "Table"],
                  ["image", "Image"],
                ] as const
              ).map(([type, label]) => (
                <DropdownMenuItem
                  key={type}
                  onSelect={() =>
                    updateSlide(activeSlide.id, {
                      blocks: [
                        ...activeSlide.blocks,
                        createDefaultSlideBlock(type),
                      ],
                    })
                  }
                >
                  {label}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>

          <Button
            onClick={() => setNotesOpen((prev) => !prev)}
            size="xs"
            type="button"
            variant={notesOpen ? "secondary" : "ghost"}
          >
            <StickyNoteIcon className="size-3" />
            Notes
          </Button>
        </div>

        <div className="flex items-center gap-1">
          {onAskEve ? (
            <Button
              onClick={() =>
                onAskEve(
                  `Revise slide ${activeIndex + 1} ("${activeSlide.title}") in "${artifact.title}": `,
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
          <Button
            onClick={() => setPresenting(true)}
            size="xs"
            type="button"
            variant="secondary"
          >
            <PlayIcon className="size-3" />
            Present
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="xs" type="button" variant="outline">
                Templates
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-64">
              {getCanvasStarterTemplatesByKind("slides").map((tpl) => (
                <DropdownMenuItem
                  key={tpl.id}
                  onSelect={() => {
                    const next = tpl.createContent() as SlidesCanvasContent;
                    onChangeContent(next, `Loaded ${tpl.label} template`);
                    setActiveSlideId(next.slides[0]?.id ?? "");
                  }}
                >
                  <div className="min-w-0">
                    <div className="text-xs font-medium">{tpl.label}</div>
                    <div className="line-clamp-2 text-[11px] text-muted-foreground">
                      {tpl.description}
                    </div>
                  </div>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="xs" type="button" variant="outline">
                <DownloadIcon className="size-3" />
                Export
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-40">
              <DropdownMenuItem
                disabled={exportingPptx}
                onSelect={() => void handleExportPptx()}
              >
                {exportingPptx ? (
                  <Loader2Icon className="size-3.5 animate-spin" />
                ) : (
                  <DownloadIcon className="size-3.5" />
                )}
                {exportingPptx ? "Building .pptx…" : "Download .pptx"}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => window.print()}>
                <PrinterIcon className="size-3.5" />
                Print / Save PDF
              </DropdownMenuItem>
              {onCrossArtifactAction ? (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    onSelect={() =>
                      void onCrossArtifactAction({
                        type: "slides_to_document",
                        slides: content,
                        deckTitle: artifact.title,
                      })
                    }
                  >
                    <FileTextIcon className="size-3.5" />
                    Generate Executive Memo
                  </DropdownMenuItem>
                </>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      {/* Main split: Thumbnail rail + 16:9 Stage */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Thumbnail Rail */}
        <aside className="canvas-no-print flex w-36 shrink-0 flex-col border-r border-border/70 bg-muted/15 sm:w-44">
          <div className="flex-1 space-y-2 overflow-y-auto p-2">
            {content.slides.map((slide, idx) => {
              const isCurrent = slide.id === activeSlide.id;
              return (
                <div
                  className={cn(
                    "group rounded-md border p-1 transition-colors",
                    isCurrent
                      ? "border-foreground/50 bg-background shadow-xs"
                      : "border-border/60 hover:border-foreground/25",
                  )}
                  key={slide.id}
                >
                  <button
                    className={cn(
                      "flex aspect-video w-full cursor-pointer flex-col justify-between overflow-hidden rounded border p-1.5 text-left",
                      theme.stageClassName,
                    )}
                    onClick={() => setActiveSlideId(slide.id)}
                    type="button"
                  >
                    <span className={cn("font-mono text-[9px]", theme.mutedClassName)}>
                      {idx + 1} · {LAYOUT_LABELS[slide.layout]}
                    </span>
                    <span className="line-clamp-2 text-[10px] font-semibold leading-tight">
                      {slide.title || "Untitled slide"}
                    </span>
                  </button>
                  <div className="mt-1 flex items-center justify-end gap-0.5 opacity-60 group-hover:opacity-100">
                    <button
                      aria-label="Move slide up"
                      className="cursor-pointer rounded p-0.5 hover:bg-muted disabled:opacity-30"
                      disabled={idx === 0}
                      onClick={() => handleMoveSlide(idx, -1)}
                      type="button"
                    >
                      <ArrowUpIcon className="size-3" />
                    </button>
                    <button
                      aria-label="Move slide down"
                      className="cursor-pointer rounded p-0.5 hover:bg-muted disabled:opacity-30"
                      disabled={idx === content.slides.length - 1}
                      onClick={() => handleMoveSlide(idx, 1)}
                      type="button"
                    >
                      <ArrowDownIcon className="size-3" />
                    </button>
                    <button
                      aria-label="Duplicate slide"
                      className="cursor-pointer rounded p-0.5 hover:bg-muted"
                      onClick={() =>
                        onChangeContent(
                          applySlidesPatches(content, [
                            { op: "duplicateSlide", slideId: slide.id },
                          ]),
                        )
                      }
                      type="button"
                    >
                      <CopyIcon className="size-3" />
                    </button>
                    <button
                      aria-label="Delete slide"
                      className="cursor-pointer rounded p-0.5 hover:bg-muted hover:text-destructive"
                      onClick={() =>
                        onChangeContent(
                          applySlidesPatches(content, [
                            { op: "deleteSlide", slideId: slide.id },
                          ]),
                        )
                      }
                      type="button"
                    >
                      <Trash2Icon className="size-3" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
          <div className="border-t border-border/70 p-2">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button className="w-full" size="xs" type="button" variant="outline">
                  <PlusIcon className="size-3" />
                  Add Slide
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-40">
                {SLIDE_LAYOUTS.map((layout) => (
                  <DropdownMenuItem
                    key={layout}
                    onSelect={() => handleAddSlide(layout)}
                  >
                    {LAYOUT_LABELS[layout]}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </aside>

        {/* Stage + Speaker notes */}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-muted/25">
          <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto p-4 sm:p-6">
            <div
              className={cn(
                "flex aspect-video w-full max-w-3xl flex-col overflow-auto rounded-lg border p-6 shadow-md sm:p-8",
                theme.stageClassName,
              )}
            >
              {activeSlide.layout === "title" ? (
                <div className="flex flex-1 flex-col items-center justify-center gap-3 text-center">
                  <input
                    className="w-full bg-transparent text-center text-2xl font-bold tracking-tight outline-none sm:text-4xl"
                    onChange={(e) =>
                      updateSlide(activeSlide.id, { title: e.target.value })
                    }
                    placeholder="Presentation Title"
                    value={activeSlide.title}
                  />
                  <input
                    className={cn(
                      "w-full bg-transparent text-center text-sm outline-none sm:text-lg",
                      theme.mutedClassName,
                    )}
                    onChange={(e) =>
                      updateSlide(activeSlide.id, { subtitle: e.target.value })
                    }
                    placeholder="Subtitle or presenter"
                    value={activeSlide.subtitle ?? ""}
                  />
                </div>
              ) : activeSlide.layout === "quote" ? (
                <div className="flex flex-1 flex-col items-center justify-center gap-4 text-center">
                  <textarea
                    className="w-full resize-none bg-transparent text-center text-xl font-medium italic leading-snug outline-none sm:text-2xl"
                    onChange={(e) =>
                      updateSlide(activeSlide.id, { title: e.target.value })
                    }
                    placeholder="Enter quote…"
                    rows={3}
                    value={activeSlide.title}
                  />
                  <input
                    className={cn(
                      "w-full bg-transparent text-center text-xs uppercase tracking-wider outline-none",
                      theme.mutedClassName,
                    )}
                    onChange={(e) =>
                      updateSlide(activeSlide.id, { subtitle: e.target.value })
                    }
                    placeholder="Attribution"
                    value={activeSlide.subtitle ?? ""}
                  />
                </div>
              ) : (
                <div className="flex flex-1 flex-col gap-3">
                  <div>
                    <input
                      className="w-full bg-transparent text-lg font-bold tracking-tight outline-none sm:text-2xl"
                      onChange={(e) =>
                        updateSlide(activeSlide.id, { title: e.target.value })
                      }
                      placeholder="Slide title"
                      value={activeSlide.title}
                    />
                    <input
                      className={cn(
                        "mt-0.5 w-full bg-transparent text-xs outline-none sm:text-sm",
                        theme.mutedClassName,
                      )}
                      onChange={(e) =>
                        updateSlide(activeSlide.id, {
                          subtitle: e.target.value,
                        })
                      }
                      placeholder="Optional subtitle"
                      value={activeSlide.subtitle ?? ""}
                    />
                  </div>
                  <div
                    className={cn(
                      "grid min-h-0 flex-1 gap-3",
                      activeSlide.layout === "two-column"
                        ? "grid-cols-1 sm:grid-cols-2"
                        : "grid-cols-1",
                    )}
                  >
                    {activeSlide.blocks.map((block) => (
                      <SlideBlockEditor
                        block={block}
                        key={block.id}
                        onChange={(next) =>
                          updateBlock(activeSlide, block.id, () => next)
                        }
                        onRemove={() => removeBlock(activeSlide, block.id)}
                        theme={theme}
                      />
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>

          {notesOpen ? (
            <div className="canvas-no-print shrink-0 border-t border-border bg-background p-3">
              <div className="mb-1 text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                Speaker Notes — Slide {activeIndex + 1}
              </div>
              <Textarea
                className="min-h-16 resize-none text-xs"
                onChange={(e) =>
                  updateSlide(activeSlide.id, { speakerNotes: e.target.value })
                }
                placeholder="Add talking points for this slide…"
                value={activeSlide.speakerNotes ?? ""}
              />
            </div>
          ) : null}
        </div>
      </div>

      {/* Fullscreen Present mode */}
      {presenting ? (
        <div className="fixed inset-0 z-50 flex flex-col bg-black/95 p-4 text-white sm:p-8">
          <div className="mb-3 flex items-center justify-between text-xs text-white/70">
            <span>
              {artifact.title} — {activeIndex + 1} / {content.slides.length}
            </span>
            <div className="flex items-center gap-2">
              <Button
                className="text-white hover:bg-white/10"
                onClick={() => setPresentNotesOpen((v) => !v)}
                size="xs"
                type="button"
                variant="ghost"
              >
                <StickyNoteIcon className="size-3.5" />
                Notes
              </Button>
              <Button
                aria-label="Exit present mode"
                className="text-white hover:bg-white/10"
                onClick={() => setPresenting(false)}
                size="icon-xs"
                type="button"
                variant="ghost"
              >
                <XIcon className="size-4" />
              </Button>
            </div>
          </div>
          <div className="flex min-h-0 flex-1 items-center justify-center">
            <div
              className={cn(
                "flex aspect-video w-full max-w-5xl flex-col overflow-auto rounded-lg border p-10 shadow-2xl",
                theme.stageClassName,
              )}
            >
              <SlideReadOnlyView slide={activeSlide} theme={theme} />
            </div>
          </div>
          {presentNotesOpen && activeSlide.speakerNotes ? (
            <div className="mx-auto mt-3 w-full max-w-3xl rounded-md bg-white/10 px-4 py-2 text-xs text-white/90">
              {activeSlide.speakerNotes}
            </div>
          ) : null}
          <div className="mt-4 flex items-center justify-center gap-4">
            <Button
              className="text-white hover:bg-white/10"
              disabled={activeIndex === 0}
              onClick={() => {
                const prev = content.slides[activeIndex - 1];
                if (prev) setActiveSlideId(prev.id);
              }}
              size="sm"
              type="button"
              variant="ghost"
            >
              <ArrowLeftIcon className="size-4" />
              Prev
            </Button>
            <Button
              className="text-white hover:bg-white/10"
              disabled={activeIndex >= content.slides.length - 1}
              onClick={() => {
                const next = content.slides[activeIndex + 1];
                if (next) setActiveSlideId(next.id);
              }}
              size="sm"
              type="button"
              variant="ghost"
            >
              Next
              <ArrowRightIcon className="size-4" />
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function SlideBlockEditor({
  block,
  onChange,
  onRemove,
  theme,
}: {
  readonly block: SlideBlock;
  readonly onChange: (next: SlideBlock) => void;
  readonly onRemove: () => void;
  readonly theme: (typeof SLIDE_THEMES)[SlideThemeId];
}) {
  return (
    <div
      className={cn(
        "group relative rounded-md border p-3",
        theme.surfaceClassName,
      )}
    >
      <button
        aria-label="Remove block"
        className="absolute top-1.5 right-1.5 cursor-pointer rounded p-0.5 opacity-0 transition-opacity hover:text-destructive group-hover:opacity-100"
        onClick={onRemove}
        type="button"
      >
        <XIcon className="size-3" />
      </button>

      {block.type === "text" ? (
        <textarea
          className="w-full resize-none bg-transparent text-xs leading-relaxed outline-none sm:text-sm"
          onChange={(e) => onChange({ ...block, markdown: e.target.value })}
          rows={4}
          value={block.markdown}
        />
      ) : block.type === "bullets" ? (
        <div className="space-y-1.5">
          {block.items.map((item, idx) => (
            <div className="flex items-center gap-2" key={idx}>
              <span className={cn("text-xs", theme.accentClassName)}>•</span>
              <input
                className="flex-1 bg-transparent text-xs outline-none sm:text-sm"
                onChange={(e) => {
                  const next = [...block.items];
                  next[idx] = e.target.value;
                  onChange({ ...block, items: next });
                }}
                value={item}
              />
            </div>
          ))}
          <button
            className={cn(
              "mt-1 cursor-pointer text-[11px] opacity-70 hover:opacity-100",
              theme.mutedClassName,
            )}
            onClick={() =>
              onChange({ ...block, items: [...block.items, "New bullet"] })
            }
            type="button"
          >
            + Add bullet
          </button>
        </div>
      ) : block.type === "metrics" ? (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          {block.items.map((metric, idx) => (
            <div
              className="rounded border border-current/15 bg-black/[0.03] p-2 dark:bg-white/[0.04]"
              key={idx}
            >
              <input
                className={cn(
                  "w-full bg-transparent text-[11px] outline-none",
                  theme.mutedClassName,
                )}
                onChange={(e) => {
                  const next = [...block.items];
                  next[idx] = { ...metric, label: e.target.value };
                  onChange({ ...block, items: next });
                }}
                value={metric.label}
              />
              <input
                className={cn(
                  "w-full bg-transparent text-xl font-bold outline-none",
                  theme.accentClassName,
                )}
                onChange={(e) => {
                  const next = [...block.items];
                  next[idx] = { ...metric, value: e.target.value };
                  onChange({ ...block, items: next });
                }}
                value={metric.value}
              />
              <input
                className={cn(
                  "w-full bg-transparent text-[11px] outline-none",
                  theme.mutedClassName,
                )}
                onChange={(e) => {
                  const next = [...block.items];
                  next[idx] = { ...metric, delta: e.target.value };
                  onChange({ ...block, items: next });
                }}
                placeholder="Delta"
                value={metric.delta ?? ""}
              />
            </div>
          ))}
        </div>
      ) : block.type === "table" ? (
        <div className="space-y-1.5 overflow-x-auto">
          <table className="w-full border-collapse text-xs">
            <thead>
              <tr>
                {block.headers.map((h, colIdx) => (
                  <th className="border border-current/20 p-1" key={colIdx}>
                    <input
                      className="w-full bg-transparent font-semibold outline-none"
                      onChange={(e) => {
                        const headers = [...block.headers];
                        headers[colIdx] = e.target.value;
                        onChange({ ...block, headers });
                      }}
                      value={h}
                    />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row, rowIdx) => (
                <tr key={rowIdx}>
                  {block.headers.map((_, colIdx) => (
                    <td className="border border-current/15 p-1" key={colIdx}>
                      <input
                        className="w-full bg-transparent outline-none"
                        onChange={(e) => {
                          const rows = block.rows.map((r, ri) =>
                            ri === rowIdx
                              ? r.map((c, ci) =>
                                  ci === colIdx ? e.target.value : c,
                                )
                              : r,
                          );
                          onChange({ ...block, rows });
                        }}
                        value={row[colIdx] ?? ""}
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          <button
            className={cn(
              "cursor-pointer text-[11px] opacity-70 hover:opacity-100",
              theme.mutedClassName,
            )}
            onClick={() =>
              onChange({
                ...block,
                rows: [...block.rows, block.headers.map(() => "")],
              })
            }
            type="button"
          >
            + Add row
          </button>
        </div>
      ) : block.type === "image" ? (
        <div className="space-y-2">
          <Input
            className="h-7 bg-background text-xs text-foreground"
            onChange={(e) => onChange({ ...block, src: e.target.value })}
            placeholder="https://... or PNG/JPEG/WEBP data URL"
            value={block.src ?? ""}
          />
          {block.src && isSafeSlideImageSrc(block.src) ? (
            <img
              alt={block.alt || "Slide image"}
              className="max-h-40 w-full rounded object-contain"
              src={block.src}
            />
          ) : block.src ? (
            <p className="text-[11px] text-destructive">
              Unsupported or unsafe image source.
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function SlideReadOnlyView({
  slide,
  theme,
}: {
  readonly slide: SlideItem;
  readonly theme: (typeof SLIDE_THEMES)[SlideThemeId];
}) {
  if (slide.layout === "title") {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-4 text-center">
        <h1 className="text-4xl font-bold tracking-tight sm:text-5xl">
          {slide.title}
        </h1>
        {slide.subtitle ? (
          <p className={cn("text-xl", theme.mutedClassName)}>{slide.subtitle}</p>
        ) : null}
      </div>
    );
  }
  if (slide.layout === "quote") {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-4 text-center">
        <blockquote className="max-w-3xl text-3xl font-medium italic leading-snug">
          {slide.title}
        </blockquote>
        {slide.subtitle ? (
          <p className={cn("text-sm uppercase tracking-wider", theme.mutedClassName)}>
            — {slide.subtitle}
          </p>
        ) : null}
      </div>
    );
  }
  return (
    <div className="flex flex-1 flex-col gap-4">
      <div>
        <h2 className="text-3xl font-bold tracking-tight">{slide.title}</h2>
        {slide.subtitle ? (
          <p className={cn("mt-1 text-base", theme.mutedClassName)}>
            {slide.subtitle}
          </p>
        ) : null}
      </div>
      <div
        className={cn(
          "grid flex-1 gap-4",
          slide.layout === "two-column" ? "grid-cols-2" : "grid-cols-1",
        )}
      >
        {slide.blocks.map((block) => (
          <div className={cn("rounded-md border p-4", theme.surfaceClassName)} key={block.id}>
            {block.type === "text" ? (
              <p className="whitespace-pre-wrap text-base leading-relaxed">
                {block.markdown}
              </p>
            ) : block.type === "bullets" ? (
              <ul className="space-y-2 text-base">
                {block.items.map((item, idx) => (
                  <li className="flex gap-2" key={idx}>
                    <span className={theme.accentClassName}>•</span>
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            ) : block.type === "metrics" ? (
              <div className="grid grid-cols-3 gap-4">
                {block.items.map((m, idx) => (
                  <div key={idx}>
                    <p className={cn("text-sm", theme.mutedClassName)}>{m.label}</p>
                    <p className={cn("text-3xl font-bold", theme.accentClassName)}>
                      {m.value}
                    </p>
                    {m.delta ? (
                      <p className={cn("text-sm", theme.mutedClassName)}>{m.delta}</p>
                    ) : null}
                  </div>
                ))}
              </div>
            ) : block.type === "table" ? (
              <table className="w-full border-collapse text-sm">
                <thead>
                  <tr>
                    {block.headers.map((h, i) => (
                      <th className="border border-current/20 p-2 text-left font-semibold" key={i}>
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {block.rows.map((row, ri) => (
                    <tr key={ri}>
                      {block.headers.map((_, ci) => (
                        <td className="border border-current/15 p-2" key={ci}>
                          {row[ci] ?? ""}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : block.type === "image" && isSafeSlideImageSrc(block.src) ? (
              <img
                alt={block.alt || "Slide visual"}
                className="max-h-64 w-full object-contain"
                src={block.src}
              />
            ) : null}
          </div>
        ))}
      </div>
    </div>
  );
}
