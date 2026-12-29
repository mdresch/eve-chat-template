import { computeLineDiff, type DiffLine } from "../templates/docs.ts";
import { validateBrowserUrl } from "./browser-url.ts";
import { isSafeSlideImageSrc } from "./slides-schema.ts";
import type {
  BoardCanvasContent,
  BrowserCanvasContent,
  CanvasSelectionContext,
  DocumentCanvasContent,
  MediaCanvasContent,
  MediaItem,
  SheetCanvasContent,
  SlideItem,
  SlidesCanvasContent,
  WorkspaceArtifactContent,
  WorkspaceArtifactKind,
} from "./types.ts";

export type SheetCellDiffEntry = {
  readonly sheetName: string;
  readonly ref: string;
  readonly before: string;
  readonly after: string;
};

export type SlideDiffEntry = {
  readonly slideId: string;
  readonly index: number;
  readonly title: string;
  readonly status: "added" | "removed" | "updated";
};

export type ArtifactDiffResult =
  | {
      readonly kind: "document";
      readonly summary: string;
      readonly lines: readonly DiffLine[];
      readonly addedLines: number;
      readonly removedLines: number;
      readonly unchangedLines: number;
    }
  | {
      readonly kind: "sheet";
      readonly summary: string;
      readonly changedCells: readonly SheetCellDiffEntry[];
      readonly addedSheets: readonly string[];
      readonly removedSheets: readonly string[];
    }
  | {
      readonly kind: "slides";
      readonly summary: string;
      readonly themeChanged: boolean;
      readonly previousTheme: string;
      readonly nextTheme: string;
      readonly slides: readonly SlideDiffEntry[];
    }
  | {
      readonly kind: "browser";
      readonly summary: string;
      readonly urlChanged: boolean;
      readonly previousUrl: string;
      readonly nextUrl: string;
      readonly hasBeforeScreenshot: boolean;
      readonly hasAfterScreenshot: boolean;
      readonly excerptDiff: readonly DiffLine[];
    }
  | {
      readonly kind: "board";
      readonly summary: string;
      readonly addedItems: readonly string[];
      readonly removedItems: readonly string[];
      readonly updatedItems: readonly string[];
    }
  | {
      readonly kind: "media";
      readonly summary: string;
      readonly addedItems: readonly string[];
      readonly removedItems: readonly string[];
      readonly annotationDelta: number;
    };

function pluralize(count: number, singular: string, plural = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

function diffDocument(
  previous: DocumentCanvasContent,
  next: DocumentCanvasContent,
): ArtifactDiffResult {
  const lines = computeLineDiff(previous.markdown, next.markdown);
  let addedLines = 0;
  let removedLines = 0;
  let unchangedLines = 0;

  for (const line of lines) {
    if (line.kind === "added") addedLines += 1;
    else if (line.kind === "removed") removedLines += 1;
    else unchangedLines += 1;
  }

  const parts: string[] = [];
  if (addedLines > 0) parts.push(`+${addedLines} added`);
  if (removedLines > 0) parts.push(`−${removedLines} removed`);

  return {
    kind: "document",
    summary: parts.length > 0 ? parts.join(", ") : "No text changes",
    lines,
    addedLines,
    removedLines,
    unchangedLines,
  };
}

function diffSheet(
  previous: SheetCanvasContent,
  next: SheetCanvasContent,
): ArtifactDiffResult {
  const prevSheetsById = new Map(previous.sheets.map((s) => [s.id, s]));
  const nextSheetsById = new Map(next.sheets.map((s) => [s.id, s]));
  const addedSheets: string[] = [];
  const removedSheets: string[] = [];
  const changedCells: SheetCellDiffEntry[] = [];

  for (const nextSheet of next.sheets) {
    const prevSheet = prevSheetsById.get(nextSheet.id);
    if (!prevSheet) {
      addedSheets.push(nextSheet.name);
      for (const [ref, cell] of Object.entries(nextSheet.cells)) {
        const afterVal = cell.formula || cell.raw;
        if (afterVal) {
          changedCells.push({
            sheetName: nextSheet.name,
            ref,
            before: "",
            after: afterVal,
          });
        }
      }
      continue;
    }

    const refs = new Set([
      ...Object.keys(prevSheet.cells),
      ...Object.keys(nextSheet.cells),
    ]);
    for (const ref of refs) {
      const before =
        prevSheet.cells[ref]?.formula || prevSheet.cells[ref]?.raw || "";
      const after =
        nextSheet.cells[ref]?.formula || nextSheet.cells[ref]?.raw || "";
      if (before !== after) {
        changedCells.push({ sheetName: nextSheet.name, ref, before, after });
      }
    }
  }

  for (const prevSheet of previous.sheets) {
    if (!nextSheetsById.has(prevSheet.id)) {
      removedSheets.push(prevSheet.name);
    }
  }

  const parts: string[] = [];
  if (addedSheets.length > 0) parts.push(`+${pluralize(addedSheets.length, "sheet")}`);
  if (removedSheets.length > 0) parts.push(`−${pluralize(removedSheets.length, "sheet")}`);
  if (changedCells.length > 0) parts.push(`${pluralize(changedCells.length, "cell")} changed`);

  return {
    kind: "sheet",
    summary: parts.length > 0 ? parts.join(", ") : "No cell changes",
    changedCells,
    addedSheets,
    removedSheets,
  };
}

function diffSlides(
  previous: SlidesCanvasContent,
  next: SlidesCanvasContent,
): ArtifactDiffResult {
  const prevById = new Map(previous.slides.map((s) => [s.id, s]));
  const nextById = new Map(next.slides.map((s) => [s.id, s]));
  const slides: SlideDiffEntry[] = [];

  next.slides.forEach((slide, idx) => {
    const prevSlide = prevById.get(slide.id);
    if (!prevSlide) {
      slides.push({
        slideId: slide.id,
        index: idx,
        title: slide.title,
        status: "added",
      });
    } else if (JSON.stringify(prevSlide) !== JSON.stringify(slide)) {
      slides.push({
        slideId: slide.id,
        index: idx,
        title: slide.title,
        status: "updated",
      });
    }
  });

  previous.slides.forEach((slide, idx) => {
    if (!nextById.has(slide.id)) {
      slides.push({
        slideId: slide.id,
        index: idx,
        title: slide.title,
        status: "removed",
      });
    }
  });

  const themeChanged = previous.theme.id !== next.theme.id;
  const parts: string[] = [];
  if (themeChanged) {
    parts.push(`theme ${previous.theme.id} → ${next.theme.id}`);
  }
  const added = slides.filter((s) => s.status === "added").length;
  const updated = slides.filter((s) => s.status === "updated").length;
  const removed = slides.filter((s) => s.status === "removed").length;
  if (added > 0) parts.push(`+${pluralize(added, "slide")}`);
  if (updated > 0) parts.push(`${pluralize(updated, "slide")} updated`);
  if (removed > 0) parts.push(`−${pluralize(removed, "slide")}`);

  return {
    kind: "slides",
    summary: parts.length > 0 ? parts.join(", ") : "No slide changes",
    themeChanged,
    previousTheme: previous.theme.id,
    nextTheme: next.theme.id,
    slides,
  };
}

function diffBrowser(
  previous: BrowserCanvasContent,
  next: BrowserCanvasContent,
): ArtifactDiffResult {
  const urlChanged = previous.url !== next.url;
  const prevExcerpt = previous.snapshot?.excerptMarkdown ?? "";
  const nextExcerpt = next.snapshot?.excerptMarkdown ?? "";
  const excerptDiff =
    prevExcerpt || nextExcerpt ? computeLineDiff(prevExcerpt, nextExcerpt) : [];
  const hasBeforeScreenshot = Boolean(previous.snapshot?.screenshotDataUrl);
  const hasAfterScreenshot = Boolean(next.snapshot?.screenshotDataUrl);

  const parts: string[] = [];
  if (urlChanged) parts.push("URL changed");
  if (previous.snapshot?.screenshotDataUrl !== next.snapshot?.screenshotDataUrl) {
    parts.push("screenshot updated");
  }
  if (prevExcerpt !== nextExcerpt) parts.push("page excerpt updated");

  return {
    kind: "browser",
    summary: parts.length > 0 ? parts.join(", ") : "No browser changes",
    urlChanged,
    previousUrl: previous.url,
    nextUrl: next.url,
    hasBeforeScreenshot,
    hasAfterScreenshot,
    excerptDiff,
  };
}

function diffBoard(
  previous: BoardCanvasContent,
  next: BoardCanvasContent,
): ArtifactDiffResult {
  const prevById = new Map(previous.items.map((item) => [item.id, item]));
  const nextById = new Map(next.items.map((item) => [item.id, item]));
  const addedItems: string[] = [];
  const removedItems: string[] = [];
  const updatedItems: string[] = [];

  for (const item of next.items) {
    const prevItem = prevById.get(item.id);
    if (!prevItem) {
      addedItems.push(item.title);
    } else if (JSON.stringify(prevItem) !== JSON.stringify(item)) {
      updatedItems.push(item.title);
    }
  }

  for (const item of previous.items) {
    if (!nextById.has(item.id)) {
      removedItems.push(item.title);
    }
  }

  const parts: string[] = [];
  if (addedItems.length > 0) parts.push(`+${pluralize(addedItems.length, "card")}`);
  if (updatedItems.length > 0) parts.push(`${pluralize(updatedItems.length, "card")} updated`);
  if (removedItems.length > 0) parts.push(`−${pluralize(removedItems.length, "card")}`);

  return {
    kind: "board",
    summary: parts.length > 0 ? parts.join(", ") : "No board changes",
    addedItems,
    removedItems,
    updatedItems,
  };
}

function diffMedia(
  previous: MediaCanvasContent,
  next: MediaCanvasContent,
): ArtifactDiffResult {
  const prevById = new Map(previous.items.map((item) => [item.id, item]));
  const nextById = new Map(next.items.map((item) => [item.id, item]));
  const addedItems: string[] = [];
  const removedItems: string[] = [];

  for (const item of next.items) {
    if (!prevById.has(item.id)) addedItems.push(item.title);
  }
  for (const item of previous.items) {
    if (!nextById.has(item.id)) removedItems.push(item.title);
  }

  const prevAnnotations = previous.items.reduce(
    (sum, item) => sum + (item.annotations?.length ?? 0),
    0,
  );
  const nextAnnotations = next.items.reduce(
    (sum, item) => sum + (item.annotations?.length ?? 0),
    0,
  );
  const annotationDelta = nextAnnotations - prevAnnotations;

  const parts: string[] = [];
  if (addedItems.length > 0) parts.push(`+${pluralize(addedItems.length, "item")}`);
  if (removedItems.length > 0) parts.push(`−${pluralize(removedItems.length, "item")}`);
  if (annotationDelta !== 0) {
    parts.push(
      `${annotationDelta > 0 ? "+" : ""}${annotationDelta} annotation${Math.abs(annotationDelta) === 1 ? "" : "s"}`,
    );
  }

  return {
    kind: "media",
    summary: parts.length > 0 ? parts.join(", ") : "No media changes",
    addedItems,
    removedItems,
    annotationDelta,
  };
}

export function computeArtifactDiff(
  previous: WorkspaceArtifactContent,
  next: WorkspaceArtifactContent,
): ArtifactDiffResult {
  if (previous.kind === "document" && next.kind === "document") {
    return diffDocument(previous, next);
  }
  if (previous.kind === "sheet" && next.kind === "sheet") {
    return diffSheet(previous, next);
  }
  if (previous.kind === "slides" && next.kind === "slides") {
    return diffSlides(previous, next);
  }
  if (previous.kind === "browser" && next.kind === "browser") {
    return diffBrowser(previous, next);
  }
  if (previous.kind === "board" && next.kind === "board") {
    return diffBoard(previous, next);
  }
  if (previous.kind === "media" && next.kind === "media") {
    return diffMedia(previous, next);
  }

  return {
    kind: "document",
    summary: "Artifact schema changed",
    lines: [],
    addedLines: 0,
    removedLines: 0,
    unchangedLines: 0,
  };
}

function getSafeBrowserCitationUrl(rawUrl: string): string | null {
  if (!rawUrl.trim()) return null;
  const check = validateBrowserUrl(rawUrl, { allowLocalPreview: true });
  return check.ok ? check.url : null;
}

export function buildBrowserClipMarkdown(browser: BrowserCanvasContent): string {
  const safeUrl = getSafeBrowserCitationUrl(browser.url);
  const heading = browser.title?.trim() || safeUrl || "Browser Clip";
  const lines: string[] = [`## ${heading}`];

  const metaParts: string[] = [];
  if (safeUrl) {
    metaParts.push(`Source: [${safeUrl}](${safeUrl})`);
  }
  if (browser.snapshot?.capturedAt) {
    metaParts.push(`Captured: ${browser.snapshot.capturedAt}`);
  }
  if (metaParts.length > 0) {
    lines.push("", `> ${metaParts.join(" · ")}`);
  }

  const excerpt = browser.snapshot?.excerptMarkdown?.trim();
  if (excerpt) {
    lines.push("", excerpt);
  } else {
    lines.push("", "_No extracted text excerpt available yet._");
  }

  return lines.join("\n");
}

export function appendBrowserClipToDocument(
  doc: DocumentCanvasContent,
  browser: BrowserCanvasContent,
): DocumentCanvasContent {
  const clip = buildBrowserClipMarkdown(browser);
  const base = doc.markdown.trimEnd();
  return {
    ...doc,
    markdown: base ? `${base}\n\n---\n\n${clip}\n` : `${clip}\n`,
  };
}

function extractBulletsFromMarkdown(markdown: string, limit = 5): string[] {
  const bullets: string[] = [];
  for (const rawLine of markdown.split(/\r?\n/)) {
    const cleaned = rawLine
      .replace(/^\s*(?:[-*+]|\d+\.|#{1,6}|>)\s+/, "")
      .trim();
    if (cleaned.length < 4) continue;
    bullets.push(cleaned.length > 140 ? `${cleaned.slice(0, 137)}…` : cleaned);
    if (bullets.length >= limit) break;
  }
  return bullets;
}

export function buildSlideFromBrowserContent(
  browser: BrowserCanvasContent,
  slideId = `slide-${Date.now()}`,
): SlideItem {
  const safeUrl = getSafeBrowserCitationUrl(browser.url);
  const title = browser.title?.trim() || safeUrl || "Web Snapshot";
  const blocks: SlideItem["blocks"] extends readonly (infer T)[] ? T[] : never = [];

  const screenshot = browser.snapshot?.screenshotDataUrl;
  if (screenshot && isSafeSlideImageSrc(screenshot)) {
    blocks.push({
      id: `${slideId}-img`,
      type: "image",
      src: screenshot,
      alt: title,
    });
  }

  const bullets = browser.snapshot?.excerptMarkdown
    ? extractBulletsFromMarkdown(browser.snapshot.excerptMarkdown, 5)
    : [];
  if (bullets.length > 0) {
    blocks.push({
      id: `${slideId}-bullets`,
      type: "bullets",
      items: bullets,
    });
  } else if (blocks.length === 0) {
    blocks.push({
      id: `${slideId}-text`,
      type: "text",
      markdown: safeUrl ? `Captured from ${safeUrl}` : "Snapshot added from browser canvas.",
    });
  }

  return {
    id: slideId,
    layout: blocks.some((b) => b.type === "image") ? "two-column" : "content",
    title,
    ...(safeUrl ? { subtitle: safeUrl } : {}),
    blocks,
    speakerNotes: safeUrl ? `Source: ${safeUrl}` : "",
  };
}

export function buildDocumentFromSlidesContent(
  slides: SlidesCanvasContent,
  deckTitle: string,
): DocumentCanvasContent {
  const sections: string[] = [`# ${deckTitle.trim() || "Executive Memo"}`];

  slides.slides.forEach((slide, idx) => {
    sections.push("", `## ${idx + 1}. ${slide.title || `Slide ${idx + 1}`}`);
    if (slide.subtitle?.trim()) {
      sections.push("", `*${slide.subtitle.trim()}*`);
    }
    for (const block of slide.blocks) {
      if (block.type === "text" && block.markdown.trim()) {
        sections.push("", block.markdown.trim());
      } else if (block.type === "bullets" && block.items.length > 0) {
        sections.push("", ...block.items.map((item) => `- ${item}`));
      } else if (block.type === "metrics" && block.items.length > 0) {
        sections.push(
          "",
          ...block.items.map(
            (m) => `- **${m.label}**: ${m.value}${m.delta ? ` (${m.delta})` : ""}`,
          ),
        );
      } else if (block.type === "table" && block.headers.length > 0) {
        sections.push(
          "",
          `| ${block.headers.join(" | ")} |`,
          `| ${block.headers.map(() => "---").join(" | ")} |`,
          ...block.rows.map((row) => `| ${row.join(" | ")} |`),
        );
      }
    }
    if (slide.speakerNotes?.trim()) {
      sections.push("", `> Notes: ${slide.speakerNotes.trim()}`);
    }
  });

  return {
    kind: "document",
    markdown: `${sections.join("\n")}\n`,
  };
}

export function buildMediaItemFromBrowserContent(
  browser: BrowserCanvasContent,
  itemId = `media-${Date.now()}`,
): MediaItem | null {
  const screenshot = browser.snapshot?.screenshotDataUrl;
  if (!screenshot || !isSafeSlideImageSrc(screenshot)) {
    return null;
  }
  const safeUrl = getSafeBrowserCitationUrl(browser.url);
  return {
    id: itemId,
    mediaType: "image",
    title: browser.title?.trim() || safeUrl || "Browser Screenshot",
    src: screenshot,
    ...(safeUrl ? { sourceUrl: safeUrl } : {}),
    ...(browser.sandboxId ? { sandboxId: browser.sandboxId } : {}),
    capturedAt: browser.snapshot?.capturedAt ?? new Date().toISOString(),
  };
}

const KIND_SHORT_LABELS: Readonly<Record<WorkspaceArtifactKind, string>> = {
  document: "Doc",
  sheet: "Sheet",
  slides: "Slides",
  board: "Board",
  media: "Media",
  browser: "Browser",
};

export function formatSelectionChipLabel(
  kind: WorkspaceArtifactKind,
  title: string,
  selection?: CanvasSelectionContext,
): string {
  const prefix = KIND_SHORT_LABELS[kind];
  if (selection?.range) {
    return `${prefix} · ${selection.range}`;
  }
  if (typeof selection?.slideIndex === "number") {
    return `${prefix} · Slide ${selection.slideIndex + 1}`;
  }
  if (selection?.url) {
    try {
      const host = new URL(selection.url).hostname;
      if (host) return `${prefix} · ${host}`;
    } catch {
      // fall through
    }
  }
  if (selection?.text?.trim()) {
    const snippet = selection.text.trim().replace(/\s+/g, " ");
    const short = snippet.length > 28 ? `${snippet.slice(0, 27)}…` : snippet;
    return `${prefix} · "${short}"`;
  }
  if (selection?.summary?.trim()) {
    const short =
      selection.summary.length > 32
        ? `${selection.summary.slice(0, 31)}…`
        : selection.summary;
    return `${prefix} · ${short}`;
  }
  const safeTitle = title.trim() || "Untitled";
  const shortTitle = safeTitle.length > 28 ? `${safeTitle.slice(0, 27)}…` : safeTitle;
  return `${prefix} · ${shortTitle}`;
}
