"use client";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type MouseEvent,
} from "react";
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  Columns2Icon,
  FileTextIcon,
  ImagesIcon,
  MapPinIcon,
  PlusIcon,
  PresentationIcon,
  SlidersHorizontalIcon,
  SparklesIcon,
  Trash2Icon,
  UploadIcon,
  ZoomInIcon,
  ZoomOutIcon,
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
  DEFAULT_MAX_INLINE_IMAGE_BYTES,
  applyMediaPatches,
  isSafeMediaSrc,
  summarizeMediaSelection,
} from "@/lib/canvas/media-schema";
import type {
  MediaAnnotation,
  MediaCanvasContent,
  MediaItem,
  MediaItemType,
  MediaViewMode,
} from "@/lib/canvas/types";
import { cn } from "@/lib/utils";

export default function MediaCanvas({
  activeVersion,
  artifact,
  onAskEve,
  onChangeContent,
  onCrossArtifactAction,
  onSelectionChange,
}: CanvasEditorProps) {
  const content = activeVersion.content as MediaCanvasContent;
  const [zoomPct, setZoomPct] = useState(100);
  const [pinMode, setPinMode] = useState(false);
  const [selectedAnnotationId, setSelectedAnnotationId] = useState<string | null>(
    null,
  );
  const [pendingPin, setPendingPin] = useState<{
    readonly x: number;
    readonly y: number;
  } | null>(null);
  const [pinLabel, setPinLabel] = useState("");
  const [pinNote, setPinNote] = useState("");

  const [compareLayout, setCompareLayout] = useState<"slider" | "side">("slider");
  const [splitPct, setSplitPct] = useState(50);

  const [pdfPage, setPdfPage] = useState(1);
  const [pdfCiteLabel, setPdfCiteLabel] = useState("");
  const [pdfCiteNote, setPdfCiteNote] = useState("");

  const [addDialogOpen, setAddDialogOpen] = useState(false);
  const [addTitle, setAddTitle] = useState("");
  const [addUrl, setAddUrl] = useState("");
  const [addType, setAddType] = useState<MediaItemType>("image");
  const [addError, setAddError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const activeItem = useMemo(
    () =>
      content.items.find((i) => i.id === content.activeItemId) ??
      content.items[0] ??
      null,
    [content.activeItemId, content.items],
  );
  const compareItem = useMemo(
    () =>
      content.compareItemId
        ? content.items.find((i) => i.id === content.compareItemId) ?? null
        : content.items.find((i) => i.id !== activeItem?.id) ?? null,
    [activeItem?.id, content.compareItemId, content.items],
  );
  const pdfItems = useMemo(
    () => content.items.filter((i) => i.mediaType === "pdf"),
    [content.items],
  );
  const activePdfItem =
    activeItem?.mediaType === "pdf" ? activeItem : (pdfItems[0] ?? null);

  useEffect(() => {
    onSelectionChange?.(summarizeMediaSelection(content, selectedAnnotationId));
  }, [content, onSelectionChange, selectedAnnotationId]);

  const handleSetMode = (mode: MediaViewMode) => {
    setPinMode(false);
    setPendingPin(null);
    onChangeContent(applyMediaPatches(content, [{ op: "setMode", mode }]));
  };

  const handleSelectItem = (itemId: string) => {
    setSelectedAnnotationId(null);
    setPendingPin(null);
    setPdfPage(1);
    onChangeContent(
      applyMediaPatches(content, [
        {
          op: "setComparePair",
          activeItemId: itemId,
          compareItemId: content.compareItemId ?? null,
        },
      ]),
    );
  };

  const handleAddUrlSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const url = addUrl.trim();
    if (!isSafeMediaSrc(url)) {
      setAddError(
        "Use an https:// URL or /api/canvas/media/... path (SVG/javascript/file/http are blocked).",
      );
      return;
    }
    const item: MediaItem = {
      id: `media-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      mediaType: addType,
      title: addTitle.trim() || (addType === "pdf" ? "PDF Document" : "Media Item"),
      src: url,
      sourceUrl: url,
      capturedAt: new Date().toISOString(),
    };
    const next = applyMediaPatches(content, [
      { op: "addItem", item },
      ...(addType === "pdf" ? [{ op: "setMode" as const, mode: "pdf" as const }] : []),
    ]);
    onChangeContent(next, `Added ${item.title}`);
    setAddDialogOpen(false);
    setAddTitle("");
    setAddUrl("");
    setAddError(null);
  };

  const handleFileUpload = (file: File) => {
    setAddError(null);
    if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) {
      setAddError("Only PNG, JPEG, and WEBP image uploads are allowed (SVG is blocked).");
      return;
    }
    if (file.size > DEFAULT_MAX_INLINE_IMAGE_BYTES) {
      setAddError("Image exceeds the 5 MB inline limit.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = typeof reader.result === "string" ? reader.result : "";
      if (!isSafeMediaSrc(dataUrl)) {
        setAddError("Uploaded image failed safety validation.");
        return;
      }
      const item: MediaItem = {
        id: `media-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        mediaType: "image",
        title: file.name.replace(/\.[^.]+$/, "") || "Uploaded Image",
        src: dataUrl,
        capturedAt: new Date().toISOString(),
      };
      onChangeContent(
        applyMediaPatches(content, [{ op: "addItem", item }]),
        `Uploaded ${item.title}`,
      );
      setAddDialogOpen(false);
    };
    reader.readAsDataURL(file);
  };

  const handleImageClick = (event: MouseEvent<HTMLDivElement>) => {
    if (!pinMode || !activeItem) return;
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const x = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
    const y = Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height));
    setPendingPin({ x, y });
    setPinLabel("");
    setPinNote("");
  };

  const handleSavePin = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!activeItem || !pendingPin) return;
    const annotation: MediaAnnotation = {
      id: `ann-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      label: pinLabel.trim() || `Pin ${(activeItem.annotations?.length ?? 0) + 1}`,
      note: pinNote.trim(),
      author: "user",
      x: pendingPin.x,
      y: pendingPin.y,
      createdAt: new Date().toISOString(),
    };
    onChangeContent(
      applyMediaPatches(content, [
        { op: "addAnnotation", itemId: activeItem.id, annotation },
      ]),
    );
    setSelectedAnnotationId(annotation.id);
    setPendingPin(null);
    setPinMode(false);
    setPinLabel("");
    setPinNote("");
  };

  const handleSavePdfCitation = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!activePdfItem) return;
    const annotation: MediaAnnotation = {
      id: `ann-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      label: pdfCiteLabel.trim() || `Page ${pdfPage} citation`,
      note: pdfCiteNote.trim(),
      author: "user",
      pageNumber: pdfPage,
      createdAt: new Date().toISOString(),
    };
    onChangeContent(
      applyMediaPatches(content, [
        { op: "addAnnotation", itemId: activePdfItem.id, annotation },
      ]),
    );
    setSelectedAnnotationId(annotation.id);
    setPdfCiteLabel("");
    setPdfCiteNote("");
  };

  const handleAskAboutAnnotation = (item: MediaItem, ann: MediaAnnotation) => {
    const loc = ann.pageNumber
      ? `page ${ann.pageNumber}`
      : ann.x !== undefined && ann.y !== undefined
        ? `(${Math.round(ann.x * 100)}%, ${Math.round(ann.y * 100)}%)`
        : "annotated area";
    onAskEve?.(
      `Review annotation "${ann.label}" at ${loc} on "${item.title}" in "${artifact.title}"${ann.note ? ` ("${ann.note}")` : ""}: `,
    );
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* Toolbar */}
      <div className="canvas-no-print flex flex-wrap items-center justify-between gap-1.5 border-b border-border/70 bg-muted/20 px-2.5 py-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <div className="flex items-center gap-0.5 rounded-md border border-border/70 bg-background p-0.5">
            {(
              [
                { id: "gallery", label: "Gallery", Icon: ImagesIcon },
                { id: "compare", label: "Compare", Icon: SlidersHorizontalIcon },
                { id: "pdf", label: "PDF", Icon: FileTextIcon },
              ] as const
            ).map(({ id, label, Icon }) => (
              <Button
                className="h-6 gap-1 px-2 text-[11px]"
                key={id}
                onClick={() => handleSetMode(id)}
                size="xs"
                type="button"
                variant={content.mode === id ? "secondary" : "ghost"}
              >
                <Icon className="size-3" />
                {label}
              </Button>
            ))}
          </div>

          {content.mode === "gallery" && activeItem?.mediaType === "image" ? (
            <>
              <div className="hidden items-center gap-0.5 rounded-md border border-border/70 bg-background p-0.5 sm:flex">
                <Button
                  aria-label="Zoom out"
                  className="size-6"
                  onClick={() => setZoomPct((z) => Math.max(50, z - 25))}
                  size="icon-xs"
                  type="button"
                  variant="ghost"
                >
                  <ZoomOutIcon className="size-3" />
                </Button>
                <button
                  className="cursor-pointer px-1.5 font-mono text-[10px] text-muted-foreground hover:text-foreground"
                  onClick={() => setZoomPct(100)}
                  type="button"
                >
                  {zoomPct}%
                </button>
                <Button
                  aria-label="Zoom in"
                  className="size-6"
                  onClick={() => setZoomPct((z) => Math.min(200, z + 25))}
                  size="icon-xs"
                  type="button"
                  variant="ghost"
                >
                  <ZoomInIcon className="size-3" />
                </Button>
              </div>
              <Button
                className="h-7 gap-1 text-[11px]"
                onClick={() => {
                  setPinMode((prev) => !prev);
                  setPendingPin(null);
                }}
                size="xs"
                type="button"
                variant={pinMode ? "secondary" : "outline"}
              >
                <MapPinIcon className="size-3" />
                {pinMode ? "Click image to pin" : "Add Annotation"}
              </Button>
            </>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-1">
          {activeItem && onCrossArtifactAction ? (
            <>
              <Button
                className="h-6 text-[11px]"
                onClick={() => {
                  const ann = selectedAnnotationId
                    ? activeItem.annotations?.find((a) => a.id === selectedAnnotationId)
                    : undefined;
                  void onCrossArtifactAction({
                    type: "media_clip_to_document",
                    item: activeItem,
                    annotation: ann,
                  });
                }}
                size="xs"
                type="button"
                variant="outline"
              >
                <FileTextIcon className="size-3" />
                Clip
              </Button>
              {activeItem.mediaType === "image" ? (
                <Button
                  className="h-6 text-[11px]"
                  onClick={() =>
                    void onCrossArtifactAction({
                      type: "media_add_to_slides",
                      item: activeItem,
                    })
                  }
                  size="xs"
                  type="button"
                  variant="outline"
                >
                  <PresentationIcon className="size-3" />
                  To Slides
                </Button>
              ) : null}
            </>
          ) : null}
          <Button
            onClick={() => {
              setAddError(null);
              setAddDialogOpen(true);
            }}
            size="xs"
            type="button"
            variant="secondary"
          >
            <PlusIcon className="size-3" />
            Add Media
          </Button>
        </div>
      </div>

      {/* Mode body */}
      {content.items.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
          <ImagesIcon className="size-7 text-muted-foreground/60" />
          <div className="space-y-1">
            <p className="text-sm font-medium text-foreground">Media canvas</p>
            <p className="max-w-xs text-xs text-muted-foreground">
              Add PNG/JPEG/WEBP screenshots, https:// images, or PDFs — or send
              Hyper-V captures from chat to compare side by side.
            </p>
          </div>
          <Button
            onClick={() => setAddDialogOpen(true)}
            size="sm"
            type="button"
          >
            <PlusIcon className="size-3.5" />
            Add Media
          </Button>
        </div>
      ) : content.mode === "gallery" ? (
        <div className="flex min-h-0 flex-1 overflow-hidden">
          {/* Main viewport + thumbnail rail */}
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto bg-muted/30 p-4">
              {activeItem && isSafeMediaSrc(activeItem.src) ? (
                activeItem.mediaType === "image" ? (
                  <div
                    className={cn(
                      "relative inline-block overflow-hidden rounded-lg border border-border bg-card shadow-sm",
                      pinMode && "cursor-crosshair ring-2 ring-amber-500/40",
                    )}
                    onClick={handleImageClick}
                    style={{ width: `${zoomPct}%`, maxWidth: zoomPct === 100 ? "100%" : "none" }}
                  >
                    <img
                      alt={activeItem.title}
                      className="block h-auto w-full select-none object-contain"
                      draggable={false}
                      src={activeItem.src}
                    />
                    {(activeItem.annotations ?? []).map((ann, idx) =>
                      ann.x !== undefined && ann.y !== undefined ? (
                        <button
                          className={cn(
                            "absolute flex size-6 -translate-x-1/2 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full border-2 border-white text-[10px] font-bold shadow-md transition-transform hover:scale-110",
                            selectedAnnotationId === ann.id
                              ? "bg-amber-500 text-black"
                              : "bg-sky-600 text-white",
                          )}
                          key={ann.id}
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedAnnotationId(ann.id);
                          }}
                          style={{ left: `${ann.x * 100}%`, top: `${ann.y * 100}%` }}
                          title={ann.label}
                          type="button"
                        >
                          {idx + 1}
                        </button>
                      ) : null,
                    )}
                    {pendingPin ? (
                      <div
                        className="absolute flex size-6 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 border-white bg-amber-500 text-[10px] font-bold text-black shadow-md"
                        style={{
                          left: `${pendingPin.x * 100}%`,
                          top: `${pendingPin.y * 100}%`,
                        }}
                      >
                        +
                      </div>
                    ) : null}
                  </div>
                ) : activeItem.mediaType === "pdf" ? (
                  <div className="space-y-2 text-center text-xs text-muted-foreground">
                    <FileTextIcon className="mx-auto size-7" />
                    <p>{activeItem.title}</p>
                    <Button
                      onClick={() => handleSetMode("pdf")}
                      size="xs"
                      type="button"
                      variant="secondary"
                    >
                      Open in PDF Reader
                    </Button>
                  </div>
                ) : (
                  <p className="text-xs text-muted-foreground">
                    Preview not available for {activeItem.mediaType} items.
                  </p>
                )
              ) : (
                <p className="text-xs text-destructive">
                  Blocked unsafe media source.
                </p>
              )}
            </div>

            {/* Thumbnail rail */}
            <div className="flex shrink-0 items-center gap-2 overflow-x-auto border-t border-border/70 bg-background px-3 py-2">
              {content.items.map((item) => {
                const isSelected = item.id === activeItem?.id;
                const safe = isSafeMediaSrc(item.src);
                return (
                  <div
                    className={cn(
                      "group relative flex w-24 shrink-0 flex-col overflow-hidden rounded-md border transition-colors",
                      isSelected
                        ? "border-foreground/50 ring-1 ring-foreground/20"
                        : "border-border/70 hover:border-foreground/30",
                    )}
                    key={item.id}
                  >
                    <button
                      className="flex h-14 w-full cursor-pointer items-center justify-center overflow-hidden bg-muted/40"
                      onClick={() => handleSelectItem(item.id)}
                      type="button"
                    >
                      {item.mediaType === "image" && safe ? (
                        <img
                          alt={item.title}
                          className="h-full w-full object-cover"
                          src={item.src}
                        />
                      ) : (
                        <FileTextIcon className="size-4 text-muted-foreground" />
                      )}
                    </button>
                    <div className="flex items-center justify-between gap-1 px-1.5 py-0.5 text-[10px]">
                      <span className="truncate">{item.title}</span>
                      <button
                        aria-label={`Remove ${item.title}`}
                        className="cursor-pointer opacity-50 hover:text-destructive hover:opacity-100"
                        onClick={() =>
                          onChangeContent(
                            applyMediaPatches(content, [
                              { op: "removeItem", itemId: item.id },
                            ]),
                          )
                        }
                        type="button"
                      >
                        <Trash2Icon className="size-2.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Side annotation drawer */}
          <aside className="hidden w-60 shrink-0 flex-col border-l border-border/70 bg-background sm:flex">
            <div className="border-b border-border/60 px-3 py-2 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
              Annotations ({activeItem?.annotations?.length ?? 0})
            </div>
            <div className="flex-1 space-y-2 overflow-y-auto p-2.5 text-xs">
              {pendingPin ? (
                <form
                  className="space-y-2 rounded-md border border-amber-500/40 bg-amber-500/5 p-2"
                  onSubmit={handleSavePin}
                >
                  <p className="text-[11px] font-medium">
                    New pin ({Math.round(pendingPin.x * 100)}%,{" "}
                    {Math.round(pendingPin.y * 100)}%)
                  </p>
                  <Input
                    autoFocus
                    className="h-7 text-xs"
                    onChange={(event) => setPinLabel(event.target.value)}
                    placeholder="Label"
                    value={pinLabel}
                  />
                  <Textarea
                    className="min-h-14 text-xs"
                    onChange={(event) => setPinNote(event.target.value)}
                    placeholder="Note…"
                    value={pinNote}
                  />
                  <div className="flex items-center gap-1">
                    <Button className="h-6 text-[11px]" size="xs" type="submit">
                      Save pin
                    </Button>
                    <Button
                      className="h-6 text-[11px]"
                      onClick={() => setPendingPin(null)}
                      size="xs"
                      type="button"
                      variant="ghost"
                    >
                      Cancel
                    </Button>
                  </div>
                </form>
              ) : null}

              {!activeItem?.annotations || activeItem.annotations.length === 0 ? (
                <p className="text-[11px] text-muted-foreground">
                  Click &ldquo;Add Annotation&rdquo; and tap the image to pin a visual note.
                </p>
              ) : (
                activeItem.annotations.map((ann, idx) => (
                  <div
                    className={cn(
                      "rounded-md border p-2 transition-colors",
                      selectedAnnotationId === ann.id
                        ? "border-amber-500/60 bg-amber-500/5"
                        : "border-border/70",
                    )}
                    key={ann.id}
                    onClick={() => setSelectedAnnotationId(ann.id)}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="flex min-w-0 items-center gap-1 font-medium">
                        <Badge className="px-1 py-0 text-[9px]" variant="secondary">
                          {idx + 1}
                        </Badge>
                        <span className="truncate">{ann.label}</span>
                      </span>
                      <button
                        aria-label="Delete annotation"
                        className="cursor-pointer text-muted-foreground hover:text-destructive"
                        onClick={(e) => {
                          e.stopPropagation();
                          onChangeContent(
                            applyMediaPatches(content, [
                              {
                                op: "deleteAnnotation",
                                itemId: activeItem.id,
                                annotationId: ann.id,
                              },
                            ]),
                          );
                        }}
                        type="button"
                      >
                        <Trash2Icon className="size-3" />
                      </button>
                    </div>
                    {ann.note ? (
                      <p className="mt-1 text-[11px] text-muted-foreground">
                        {ann.note}
                      </p>
                    ) : null}
                    {onAskEve ? (
                      <button
                        className="mt-1.5 inline-flex cursor-pointer items-center gap-1 text-[10px] font-medium text-sky-700 hover:underline dark:text-sky-400"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleAskAboutAnnotation(activeItem, ann);
                        }}
                        type="button"
                      >
                        <SparklesIcon className="size-2.5" />
                        Ask eve about this
                      </button>
                    ) : null}
                  </div>
                ))
              )}
            </div>
          </aside>
        </div>
      ) : content.mode === "compare" ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 bg-background px-3 py-2 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <Select
                onValueChange={(id) =>
                  onChangeContent(
                    applyMediaPatches(content, [
                      {
                        op: "setComparePair",
                        activeItemId: id,
                        compareItemId: compareItem?.id ?? null,
                      },
                    ]),
                  )
                }
                value={activeItem?.id ?? ""}
              >
                <SelectTrigger className="h-7 w-40 text-[11px]">
                  <SelectValue placeholder="Before item" />
                </SelectTrigger>
                <SelectContent>
                  {content.items.map((item) => (
                    <SelectItem key={item.id} value={item.id}>
                      Before: {item.title}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <span className="text-muted-foreground">vs</span>
              <Select
                onValueChange={(id) =>
                  onChangeContent(
                    applyMediaPatches(content, [
                      {
                        op: "setComparePair",
                        activeItemId: activeItem?.id ?? null,
                        compareItemId: id,
                      },
                    ]),
                  )
                }
                value={compareItem?.id ?? ""}
              >
                <SelectTrigger className="h-7 w-40 text-[11px]">
                  <SelectValue placeholder="After item" />
                </SelectTrigger>
                <SelectContent>
                  {content.items.map((item) => (
                    <SelectItem key={item.id} value={item.id}>
                      After: {item.title}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex items-center gap-0.5 rounded-md border border-border/70 p-0.5">
              <Button
                className="h-6 gap-1 text-[11px]"
                onClick={() => setCompareLayout("slider")}
                size="xs"
                type="button"
                variant={compareLayout === "slider" ? "secondary" : "ghost"}
              >
                <SlidersHorizontalIcon className="size-3" />
                Slider
              </Button>
              <Button
                className="h-6 gap-1 text-[11px]"
                onClick={() => setCompareLayout("side")}
                size="xs"
                type="button"
                variant={compareLayout === "side" ? "secondary" : "ghost"}
              >
                <Columns2Icon className="size-3" />
                Side-by-side
              </Button>
            </div>
          </div>

          <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 overflow-auto bg-muted/30 p-4">
            {!activeItem || !compareItem ? (
              <p className="text-xs text-muted-foreground">
                Add at least two images to compare before and after states.
              </p>
            ) : !isSafeMediaSrc(activeItem.src) || !isSafeMediaSrc(compareItem.src) ? (
              <p className="text-xs text-destructive">
                One of the selected items has an unsafe source URL.
              </p>
            ) : compareLayout === "slider" ? (
              <div className="w-full max-w-3xl space-y-2">
                <div className="relative overflow-hidden rounded-lg border border-border bg-black shadow-sm">
                  <img
                    alt={`After: ${compareItem.title}`}
                    className="block h-auto w-full select-none object-contain"
                    draggable={false}
                    src={compareItem.src}
                  />
                  <div
                    className="pointer-events-none absolute inset-0 overflow-hidden"
                    style={{ clipPath: `inset(0 ${100 - splitPct}% 0 0)` }}
                  >
                    <img
                      alt={`Before: ${activeItem.title}`}
                      className="block h-full w-full select-none object-contain"
                      draggable={false}
                      src={activeItem.src}
                    />
                  </div>
                  <div
                    className="pointer-events-none absolute inset-y-0 w-0.5 bg-white shadow"
                    style={{ left: `${splitPct}%` }}
                  />
                </div>
                <input
                  aria-label="Compare slider position"
                  className="w-full cursor-pointer accent-foreground"
                  max={100}
                  min={0}
                  onChange={(event) => setSplitPct(Number(event.target.value))}
                  type="range"
                  value={splitPct}
                />
                <div className="flex justify-between text-[11px] text-muted-foreground">
                  <span>Before: {activeItem.title}</span>
                  <span>{splitPct}%</span>
                  <span>After: {compareItem.title}</span>
                </div>
              </div>
            ) : (
              <div className="grid w-full max-w-5xl gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <p className="text-[11px] font-medium text-muted-foreground">
                    Before: {activeItem.title}
                  </p>
                  <img
                    alt={activeItem.title}
                    className="w-full rounded-lg border border-border bg-card object-contain"
                    src={activeItem.src}
                  />
                </div>
                <div className="space-y-1">
                  <p className="text-[11px] font-medium text-muted-foreground">
                    After: {compareItem.title}
                  </p>
                  <img
                    alt={compareItem.title}
                    className="w-full rounded-lg border border-border bg-card object-contain"
                    src={compareItem.src}
                  />
                </div>
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 overflow-hidden">
          {!activePdfItem || !isSafeMediaSrc(activePdfItem.src) ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center text-xs text-muted-foreground">
              <FileTextIcon className="size-6 opacity-60" />
              <p>No PDF source added yet. Click Add Media and choose PDF.</p>
            </div>
          ) : (
            <>
              <div className="flex min-h-0 flex-1 flex-col">
                <div className="flex items-center justify-between gap-2 border-b border-border/60 bg-background px-3 py-1.5 text-xs">
                  <span className="truncate font-medium">{activePdfItem.title}</span>
                  <div className="flex items-center gap-1">
                    <Button
                      disabled={pdfPage <= 1}
                      onClick={() => setPdfPage((p) => Math.max(1, p - 1))}
                      size="icon-xs"
                      type="button"
                      variant="ghost"
                    >
                      <ChevronLeftIcon className="size-3.5" />
                    </Button>
                    <Input
                      aria-label="PDF page number"
                      className="h-6 w-14 text-center font-mono text-[11px]"
                      min={1}
                      onChange={(event) => {
                        const n = Number.parseInt(event.target.value, 10);
                        if (Number.isFinite(n) && n >= 1) setPdfPage(n);
                      }}
                      type="number"
                      value={pdfPage}
                    />
                    <Button
                      onClick={() => setPdfPage((p) => p + 1)}
                      size="icon-xs"
                      type="button"
                      variant="ghost"
                    >
                      <ChevronRightIcon className="size-3.5" />
                    </Button>
                  </div>
                </div>
                <iframe
                  className="h-full min-h-[360px] w-full flex-1 border-0 bg-muted/20"
                  key={`${activePdfItem.src}#page=${pdfPage}`}
                  src={`${activePdfItem.src}#page=${pdfPage}`}
                  title={activePdfItem.title}
                />
              </div>

              <aside className="hidden w-64 shrink-0 flex-col border-l border-border/70 bg-background p-3 sm:flex">
                <p className="mb-2 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                  Page Citations
                </p>
                <form className="mb-3 space-y-1.5" onSubmit={handleSavePdfCitation}>
                  <Input
                    className="h-7 text-xs"
                    onChange={(event) => setPdfCiteLabel(event.target.value)}
                    placeholder={`Citation label (p. ${pdfPage})`}
                    value={pdfCiteLabel}
                  />
                  <Textarea
                    className="min-h-14 text-xs"
                    onChange={(event) => setPdfCiteNote(event.target.value)}
                    placeholder="Quote or note…"
                    value={pdfCiteNote}
                  />
                  <Button className="h-6 w-full text-[11px]" size="xs" type="submit">
                    Pin page {pdfPage} citation
                  </Button>
                </form>
                <div className="flex-1 space-y-2 overflow-y-auto text-xs">
                  {(activePdfItem.annotations ?? []).map((ann) => (
                    <div
                      className="rounded-md border border-border/70 p-2"
                      key={ann.id}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="font-medium">{ann.label}</span>
                        {ann.pageNumber ? (
                          <button
                            className="cursor-pointer font-mono text-[10px] text-sky-700 underline dark:text-sky-400"
                            onClick={() => setPdfPage(ann.pageNumber!)}
                            type="button"
                          >
                            p. {ann.pageNumber}
                          </button>
                        ) : null}
                      </div>
                      {ann.note ? (
                        <p className="mt-1 text-[11px] text-muted-foreground">
                          {ann.note}
                        </p>
                      ) : null}
                      {onAskEve ? (
                        <button
                          className="mt-1 inline-flex cursor-pointer items-center gap-1 text-[10px] font-medium text-sky-700 hover:underline dark:text-sky-400"
                          onClick={() => handleAskAboutAnnotation(activePdfItem, ann)}
                          type="button"
                        >
                          <SparklesIcon className="size-2.5" />
                          Ask eve about this
                        </button>
                      ) : null}
                    </div>
                  ))}
                </div>
              </aside>
            </>
          )}
        </div>
      )}

      {/* Add media dialog */}
      <Dialog onOpenChange={setAddDialogOpen} open={addDialogOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Add Media Item</DialogTitle>
            <DialogDescription>
              Upload a PNG/JPEG/WEBP image (max 5 MB) or add an https:// image or PDF URL.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 text-xs">
            <input
              accept="image/png,image/jpeg,image/webp"
              className="hidden"
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) {
                  handleFileUpload(file);
                  event.target.value = "";
                }
              }}
              ref={fileInputRef}
              type="file"
            />
            <Button
              className="w-full"
              onClick={() => fileInputRef.current?.click()}
              size="sm"
              type="button"
              variant="outline"
            >
              <UploadIcon className="size-3.5" />
              Upload local image (PNG / JPEG / WEBP)
            </Button>

            <form className="space-y-2 border-t border-border/60 pt-3" onSubmit={handleAddUrlSubmit}>
              <Select
                onValueChange={(v) => setAddType(v as MediaItemType)}
                value={addType}
              >
                <SelectTrigger className="h-8 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="image">Image (https://)</SelectItem>
                  <SelectItem value="pdf">PDF Document (https://)</SelectItem>
                </SelectContent>
              </Select>
              <Input
                className="h-8 text-xs"
                onChange={(event) => setAddTitle(event.target.value)}
                placeholder="Title"
                value={addTitle}
              />
              <Input
                className="h-8 font-mono text-xs"
                onChange={(event) => {
                  setAddUrl(event.target.value);
                  setAddError(null);
                }}
                placeholder="https://example.com/asset.png"
                value={addUrl}
              />
              {addError ? (
                <p className="text-[11px] text-destructive">{addError}</p>
              ) : null}
              <div className="flex justify-end">
                <Button size="xs" type="submit">
                  Add from URL
                </Button>
              </div>
            </form>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
