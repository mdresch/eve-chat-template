import type {
  SlideBlock,
  SlideItem,
  SlideLayout,
  SlidesCanvasContent,
} from "./types.ts";

export const SLIDE_LAYOUTS = [
  "title",
  "content",
  "two-column",
  "metrics",
  "table",
  "quote",
] as const;

export type SlideThemeId = SlidesCanvasContent["theme"]["id"];

export type SlideThemePalette = {
  readonly id: SlideThemeId;
  readonly label: string;
  readonly bgHex: string;
  readonly surfaceHex: string;
  readonly textHex: string;
  readonly mutedHex: string;
  readonly accentHex: string;
  readonly borderHex: string;
  readonly stageClassName: string;
  readonly surfaceClassName: string;
  readonly mutedClassName: string;
  readonly accentClassName: string;
};

export const SLIDE_THEMES: Readonly<Record<SlideThemeId, SlideThemePalette>> = {
  "clean-light": {
    id: "clean-light",
    label: "Clean Light",
    bgHex: "FFFFFF",
    surfaceHex: "F4F4F5",
    textHex: "18181B",
    mutedHex: "71717A",
    accentHex: "18181B",
    borderHex: "E4E4E7",
    stageClassName: "bg-white text-zinc-900 border-zinc-200",
    surfaceClassName: "bg-zinc-100 border-zinc-200",
    mutedClassName: "text-zinc-500",
    accentClassName: "text-zinc-900",
  },
  "executive-dark": {
    id: "executive-dark",
    label: "Executive Dark",
    bgHex: "0F172A",
    surfaceHex: "1E293B",
    textHex: "F8FAFC",
    mutedHex: "94A3B8",
    accentHex: "34D399",
    borderHex: "334155",
    stageClassName: "bg-slate-900 text-slate-50 border-slate-700",
    surfaceClassName: "bg-slate-800 border-slate-700",
    mutedClassName: "text-slate-400",
    accentClassName: "text-emerald-400",
  },
  "accent-blue": {
    id: "accent-blue",
    label: "Accent Blue",
    bgHex: "F8FAFC",
    surfaceHex: "EFF6FF",
    textHex: "0F172A",
    mutedHex: "475569",
    accentHex: "2563EB",
    borderHex: "BFDBFE",
    stageClassName: "bg-slate-50 text-slate-900 border-blue-200",
    surfaceClassName: "bg-blue-50 border-blue-200",
    mutedClassName: "text-slate-600",
    accentClassName: "text-blue-600",
  },
};

export const SLIDE_THEME_LIST: readonly SlideThemePalette[] = [
  SLIDE_THEMES["clean-light"],
  SLIDE_THEMES["executive-dark"],
  SLIDE_THEMES["accent-blue"],
];

export function isSafeSlideImageSrc(src: unknown): boolean {
  if (typeof src !== "string") return false;
  const trimmed = src.trim();
  if (!trimmed) return false;

  if (/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=\s]+$/i.test(trimmed)) {
    return true;
  }

  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function asBlockText(value: unknown): string {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return "";
}

function asMetricItem(raw: Record<string, unknown>): {
  readonly label: string;
  readonly value: string;
  readonly delta?: string;
} {
  const label = asBlockText(raw.label ?? raw.name ?? raw.title);
  const value = asBlockText(raw.value ?? raw.metric ?? "");
  const delta = typeof raw.delta === "string" && raw.delta.length > 0 ? raw.delta : undefined;
  return {
    label,
    value,
    ...(delta !== undefined ? { delta } : {}),
  };
}

/**
 * Normalizes LLM-authored or legacy slide blocks into canonical `SlideBlock`
 * shapes so UI rendering and PPTX export never encounter missing fields.
 * Consecutive singular `metric` / `kpi` blocks are grouped into one `metrics` block.
 */
export function normalizeSlideBlocks(
  rawBlocks: readonly unknown[],
  slideIndex = 0,
): SlideBlock[] {
  const normalized: SlideBlock[] = [];
  let pendingMetrics: Array<{ readonly label: string; readonly value: string; readonly delta?: string }> = [];
  let pendingMetricsId: string | null = null;

  const flushMetrics = () => {
    if (pendingMetrics.length === 0) return;
    normalized.push({
      id: pendingMetricsId ?? `b-${slideIndex + 1}-${normalized.length + 1}`,
      type: "metrics",
      items: pendingMetrics,
    });
    pendingMetrics = [];
    pendingMetricsId = null;
  };

  for (let blockIdx = 0; blockIdx < rawBlocks.length; blockIdx += 1) {
    const raw = rawBlocks[blockIdx];
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      continue;
    }
    const rec = raw as Record<string, unknown>;
    const rawType = typeof rec.type === "string" ? rec.type.trim().toLowerCase() : "text";
    const id =
      typeof rec.id === "string" && rec.id.trim().length > 0
        ? rec.id.trim()
        : `b-${slideIndex + 1}-${blockIdx + 1}`;

    if (rawType === "metric" || rawType === "kpi") {
      if (pendingMetricsId === null) {
        pendingMetricsId = id;
      }
      pendingMetrics.push(asMetricItem(rec));
      continue;
    }

    flushMetrics();

    if (rawType === "metrics") {
      const items = Array.isArray(rec.items)
        ? rec.items
            .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object" && !Array.isArray(item)))
            .map(asMetricItem)
        : [];
      normalized.push({ id, type: "metrics", items });
    } else if (rawType === "bullets" || rawType === "list") {
      const items = Array.isArray(rec.items)
        ? rec.items.map((item) => asBlockText(item)).filter((item) => item.length > 0)
        : typeof rec.content === "string"
          ? rec.content
              .split(/\r?\n/)
              .map((line) => line.replace(/^[-*•]\s*/, "").trim())
              .filter(Boolean)
          : [];
      normalized.push({ id, type: "bullets", items });
    } else if (rawType === "table") {
      const headers = Array.isArray(rec.headers)
        ? rec.headers.map((h) => asBlockText(h))
        : [];
      const rows = Array.isArray(rec.rows)
        ? rec.rows.map((row) =>
            Array.isArray(row) ? row.map((cell) => asBlockText(cell)) : [],
          )
        : [];
      normalized.push({ id, type: "table", headers, rows });
    } else if (rawType === "image") {
      const safeSrc = isSafeSlideImageSrc(rec.src) ? (rec.src as string).trim() : "";
      normalized.push({
        id,
        type: "image",
        src: safeSrc,
        ...(typeof rec.alt === "string" ? { alt: rec.alt } : {}),
      });
    } else if (
      rawType === "text" ||
      rawType === "column" ||
      rawType === "paragraph" ||
      rawType === "body" ||
      rawType === "markdown" ||
      rawType === "quote" ||
      rawType === "callout"
    ) {
      normalized.push({
        id,
        type: "text",
        markdown: asBlockText(rec.markdown ?? rec.content ?? rec.text),
      });
    } else {
      const fallbackText = asBlockText(rec.markdown ?? rec.content ?? rec.text);
      const labelValueText =
        !fallbackText && (rec.label !== undefined || rec.value !== undefined)
          ? [asBlockText(rec.label), asBlockText(rec.value)].filter(Boolean).join(": ")
          : fallbackText;
      normalized.push({
        id,
        type: "text",
        markdown: labelValueText,
      });
    }
  }

  flushMetrics();
  return normalized;
}

export function normalizeSlidesCanvasContent(
  content: SlidesCanvasContent,
): SlidesCanvasContent {
  const slides = Array.isArray(content.slides)
    ? content.slides.map((slide, slideIdx) => ({
        ...slide,
        id:
          typeof slide.id === "string" && slide.id.trim().length > 0
            ? slide.id.trim()
            : `slide-${slideIdx + 1}`,
        title: typeof slide.title === "string" ? slide.title : "",
        blocks: normalizeSlideBlocks(
          Array.isArray(slide.blocks) ? slide.blocks : [],
          slideIdx,
        ),
      }))
    : [];
  const themeId =
    content.theme?.id && content.theme.id in SLIDE_THEMES
      ? content.theme.id
      : "clean-light";
  return {
    kind: "slides",
    theme: {
      id: themeId,
      ...(typeof content.theme?.font === "string" ? { font: content.theme.font } : {}),
    },
    slides,
  };
}

function sanitizeSlideBlocks(blocks: readonly SlideBlock[]): SlideBlock[] {
  return normalizeSlideBlocks(blocks);
}

function makeId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

export function createDefaultSlideBlock(
  type: SlideBlock["type"],
): SlideBlock {
  switch (type) {
    case "text":
      return {
        id: makeId("blk"),
        type: "text",
        markdown: "Add supporting narrative here.",
      };
    case "bullets":
      return {
        id: makeId("blk"),
        type: "bullets",
        items: ["Key point one", "Key point two", "Key point three"],
      };
    case "metrics":
      return {
        id: makeId("blk"),
        type: "metrics",
        items: [
          { label: "Metric A", value: "€1.2M", delta: "+18%" },
          { label: "Metric B", value: "94%", delta: "+4pp" },
          { label: "Metric C", value: "6 wks", delta: "-2 wks" },
        ],
      };
    case "table":
      return {
        id: makeId("blk"),
        type: "table",
        headers: ["Column 1", "Column 2", "Column 3"],
        rows: [
          ["Row 1", "Value", "Note"],
          ["Row 2", "Value", "Note"],
        ],
      };
    case "image":
      return {
        id: makeId("blk"),
        type: "image",
        src: "",
        alt: "Slide visual",
      };
  }
}

export function createDefaultSlide(
  layout: SlideLayout,
  index = 1,
): SlideItem {
  const id = makeId(`slide-${index}`);

  switch (layout) {
    case "title":
      return {
        id,
        layout,
        title: "Presentation Title",
        subtitle: "Subtitle or presenter name",
        blocks: [],
        speakerNotes: "",
      };
    case "two-column":
      return {
        id,
        layout,
        title: "Comparison",
        subtitle: "Evaluate two perspectives side by side",
        blocks: [
          createDefaultSlideBlock("bullets"),
          createDefaultSlideBlock("bullets"),
        ],
        speakerNotes: "",
      };
    case "metrics":
      return {
        id,
        layout,
        title: "Key Metrics",
        subtitle: "Snapshot of headline outcomes",
        blocks: [createDefaultSlideBlock("metrics")],
        speakerNotes: "",
      };
    case "table":
      return {
        id,
        layout,
        title: "Data Summary",
        blocks: [createDefaultSlideBlock("table")],
        speakerNotes: "",
      };
    case "quote":
      return {
        id,
        layout,
        title: "“Clear strategy turns complexity into decisive action.”",
        subtitle: "Attribution",
        blocks: [],
        speakerNotes: "",
      };
    case "content":
    default:
      return {
        id,
        layout: "content",
        title: `Slide ${index}`,
        subtitle: "Main takeaway",
        blocks: [createDefaultSlideBlock("bullets")],
        speakerNotes: "",
      };
  }
}

export type SlidePatchOp =
  | {
      readonly op: "addSlide";
      readonly slide: SlideItem;
      readonly afterIndex?: number;
    }
  | {
      readonly op: "updateSlide";
      readonly slideId: string;
      readonly patch: Partial<Omit<SlideItem, "id">>;
    }
  | {
      readonly op: "duplicateSlide";
      readonly slideId: string;
    }
  | {
      readonly op: "deleteSlide";
      readonly slideId: string;
    }
  | {
      readonly op: "reorderSlides";
      readonly slideIds: readonly string[];
    }
  | {
      readonly op: "setTheme";
      readonly theme: SlidesCanvasContent["theme"];
    };

export function applySlidesPatches(
  content: SlidesCanvasContent,
  ops: readonly SlidePatchOp[],
): SlidesCanvasContent {
  let theme = { ...content.theme };
  let slides: SlideItem[] = content.slides.map((slide) => ({
    ...slide,
    blocks: sanitizeSlideBlocks(slide.blocks),
  }));

  for (const op of ops) {
    switch (op.op) {
      case "addSlide": {
        const sanitized: SlideItem = {
          ...op.slide,
          id: op.slide.id || makeId("slide"),
          blocks: sanitizeSlideBlocks(op.slide.blocks),
        };
        if (
          typeof op.afterIndex === "number" &&
          op.afterIndex >= -1 &&
          op.afterIndex < slides.length
        ) {
          slides.splice(op.afterIndex + 1, 0, sanitized);
        } else {
          slides.push(sanitized);
        }
        break;
      }

      case "updateSlide": {
        slides = slides.map((slide) => {
          if (slide.id !== op.slideId) return slide;
          return {
            ...slide,
            ...op.patch,
            id: slide.id,
            blocks: op.patch.blocks
              ? sanitizeSlideBlocks(op.patch.blocks)
              : slide.blocks,
          };
        });
        break;
      }

      case "duplicateSlide": {
        const idx = slides.findIndex((s) => s.id === op.slideId);
        if (idx === -1) break;
        const source = slides[idx]!;
        const copy: SlideItem = {
          ...source,
          id: makeId("slide"),
          title: `${source.title} (Copy)`,
          blocks: source.blocks.map((blk) => ({ ...blk, id: makeId("blk") })),
        };
        slides.splice(idx + 1, 0, copy);
        break;
      }

      case "deleteSlide": {
        const filtered = slides.filter((s) => s.id !== op.slideId);
        slides =
          filtered.length > 0 ? filtered : [createDefaultSlide("title", 1)];
        break;
      }

      case "reorderSlides": {
        const byId = new Map(slides.map((s) => [s.id, s]));
        const next: SlideItem[] = [];
        const seen = new Set<string>();

        for (const id of op.slideIds) {
          const match = byId.get(id);
          if (match && !seen.has(id)) {
            next.push(match);
            seen.add(id);
          }
        }
        for (const slide of slides) {
          if (!seen.has(slide.id)) {
            next.push(slide);
          }
        }
        slides = next;
        break;
      }

      case "setTheme": {
        if (op.theme.id in SLIDE_THEMES) {
          theme = { ...op.theme };
        }
        break;
      }
    }
  }

  return {
    kind: "slides",
    theme,
    slides,
  };
}

export function summarizeSlideForContext(
  slide: SlideItem,
  slideIndex: number,
  totalSlides: number,
): string {
  const blockSummary = slide.blocks
    .map((block) => {
      switch (block.type) {
        case "text":
          return block.markdown;
        case "bullets":
          return block.items.map((item) => `- ${item}`).join("\n");
        case "metrics":
          return block.items
            .map((m) => `${m.label}: ${m.value}${m.delta ? ` (${m.delta})` : ""}`)
            .join(" | ");
        case "table":
          return [block.headers.join(" | "), ...block.rows.map((r) => r.join(" | "))].join("\n");
        case "image":
          return `[image: ${block.alt || block.src}]`;
      }
    })
    .filter(Boolean)
    .join("\n\n");

  return [
    `Slide ${slideIndex + 1} of ${totalSlides} (${slide.layout})`,
    `Title: ${slide.title}`,
    slide.subtitle ? `Subtitle: ${slide.subtitle}` : "",
    blockSummary,
    slide.speakerNotes ? `Notes: ${slide.speakerNotes}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}
