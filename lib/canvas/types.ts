import type { ArtifactActorType, ArtifactStaleReason } from "./lineage.ts";
import { normalizeSlideBlocks } from "./slides-schema.ts";

export const WORKSPACE_ARTIFACT_KINDS = [
  "document",
  "sheet",
  "slides",
  "board",
  "media",
  "browser",
] as const;

export type WorkspaceArtifactKind = (typeof WORKSPACE_ARTIFACT_KINDS)[number];
export type WorkspaceArtifactAuthor = "user" | "eve";

export type DocumentCanvasContent = {
  readonly kind: "document";
  readonly markdown: string;
  readonly tiptapJson?: Record<string, unknown>;
  readonly schemaVersion?: number;
};

export type SheetCellFormat = "text" | "number" | "currency" | "percent" | "date";

export type SheetColumnDef = {
  readonly key: string;
  readonly width?: number;
  readonly format?: SheetCellFormat;
};

export type SheetCellData = {
  readonly raw: string;
  readonly formula?: string;
  readonly style?: {
    readonly bold?: boolean;
    readonly italic?: boolean;
    readonly align?: "left" | "center" | "right";
  };
};

export type SheetTab = {
  readonly id: string;
  readonly name: string;
  readonly columns: readonly SheetColumnDef[];
  readonly cells: Readonly<Record<string, SheetCellData>>;
};

export type SheetCanvasContent = {
  readonly kind: "sheet";
  readonly sheets: readonly SheetTab[];
};

export type SlideLayout =
  | "title"
  | "content"
  | "two-column"
  | "metrics"
  | "table"
  | "quote";

export type SlideBlock =
  | { readonly id: string; readonly type: "text"; readonly markdown: string }
  | { readonly id: string; readonly type: "bullets"; readonly items: readonly string[] }
  | {
      readonly id: string;
      readonly type: "metrics";
      readonly items: readonly {
        readonly label: string;
        readonly value: string;
        readonly delta?: string;
      }[];
    }
  | {
      readonly id: string;
      readonly type: "table";
      readonly headers: readonly string[];
      readonly rows: readonly (readonly string[])[];
    }
  | {
      readonly id: string;
      readonly type: "image";
      readonly src: string;
      readonly alt?: string;
    };

export type SlideItem = {
  readonly id: string;
  readonly layout: SlideLayout;
  readonly title: string;
  readonly subtitle?: string;
  readonly blocks: readonly SlideBlock[];
  readonly speakerNotes?: string;
};

export type SlidesCanvasContent = {
  readonly kind: "slides";
  readonly theme: {
    readonly id: "clean-light" | "executive-dark" | "accent-blue";
    readonly font?: string;
  };
  readonly slides: readonly SlideItem[];
};

export type BoardViewMode = "kanban" | "table" | "timeline";
export type BoardItemPriority = "low" | "medium" | "high" | "urgent";
export type BoardRiskLevel = "low" | "medium" | "high";

export type BoardColumn = {
  readonly id: string;
  readonly title: string;
  readonly color?: string;
  readonly wipLimit?: number;
};

export type BoardExternalRef = {
  readonly provider: "linear" | "shortcut" | "notion";
  readonly id: string;
  readonly url: string;
};

export type BoardItem = {
  readonly id: string;
  readonly columnId: string;
  readonly title: string;
  readonly description?: string;
  readonly owner?: string;
  readonly priority?: BoardItemPriority;
  readonly tags?: readonly string[];
  readonly startDate?: string;
  readonly dueDate?: string;
  readonly riskLevel?: BoardRiskLevel;
  readonly dependencies?: readonly string[];
  readonly externalRef?: BoardExternalRef;
};

export type BoardCanvasContent = {
  readonly kind: "board";
  readonly view: BoardViewMode;
  readonly columns: readonly BoardColumn[];
  readonly items: readonly BoardItem[];
};

export type MediaViewMode = "gallery" | "compare" | "pdf";
export type MediaItemType = "image" | "pdf" | "video" | "audio";

export type MediaAnnotation = {
  readonly id: string;
  readonly label: string;
  readonly note: string;
  readonly author: WorkspaceArtifactAuthor;
  readonly x?: number;
  readonly y?: number;
  readonly width?: number;
  readonly height?: number;
  readonly pageNumber?: number;
  readonly createdAt: string;
};

export type MediaItem = {
  readonly id: string;
  readonly mediaType: MediaItemType;
  readonly title: string;
  readonly src: string;
  readonly caption?: string;
  readonly sourceUrl?: string;
  readonly capturedAt?: string;
  readonly sandboxId?: string;
  readonly annotations?: readonly MediaAnnotation[];
};

export type MediaCanvasContent = {
  readonly kind: "media";
  readonly mode: MediaViewMode;
  readonly activeItemId: string | null;
  readonly compareItemId?: string | null;
  readonly items: readonly MediaItem[];
};

export type BrowserCanvasContent = {
  readonly kind: "browser";
  readonly mode: "embed" | "remote" | "snapshot";
  readonly url: string;
  readonly title?: string;
  readonly history: readonly string[];
  readonly historyIndex: number;
  readonly viewport: "desktop" | "tablet" | "mobile";
  readonly html?: string;
  readonly sandboxId?: string;
  readonly snapshot?: {
    readonly capturedAt: string;
    readonly screenshotDataUrl?: string;
    readonly excerptMarkdown?: string;
    readonly consoleErrors?: readonly string[];
  };
};

export type WorkspaceArtifactContent =
  | DocumentCanvasContent
  | SheetCanvasContent
  | SlidesCanvasContent
  | BoardCanvasContent
  | MediaCanvasContent
  | BrowserCanvasContent;

export type WorkspaceArtifactVersionDto = {
  readonly id: string;
  readonly artifactId: string;
  readonly versionNumber: number;
  readonly author: WorkspaceArtifactAuthor;
  readonly content: WorkspaceArtifactContent;
  readonly summary: string | null;
  readonly sourceChatId?: string | null;
  readonly sourceTurnId?: string | null;
  readonly sourceToolCallId?: string | null;
  readonly runId?: string | null;
  readonly actorType?: ArtifactActorType;
  readonly actorId?: string | null;
  readonly contentHash?: string | null;
  readonly inputsHash?: string | null;
  readonly schemaVersion?: number;
  readonly createdAt: string;
};

export type WorkspaceArtifactWithVersionsDto = {
  readonly id: string;
  readonly chatId: string | null;
  readonly workspaceId?: string | null;
  readonly userId: string;
  readonly kind: WorkspaceArtifactKind;
  readonly title: string;
  readonly folderPath?: string;
  readonly fileName?: string;
  readonly starred?: boolean;
  readonly tags?: readonly string[];
  readonly activeVersionId: string | null;
  readonly isStale?: boolean;
  readonly staleReason?: ArtifactStaleReason | null;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly versions: readonly WorkspaceArtifactVersionDto[];
};

export type CanvasSelectionContext = {
  readonly summary?: string;
  readonly text?: string;
  readonly range?: string;
  readonly slideIndex?: number;
  readonly url?: string;
  readonly excerpt?: string;
};

export type CanvasClientContextPayload = {
  readonly chatId: string;
  readonly activeArtifact?: {
    readonly artifactId: string;
    readonly kind: WorkspaceArtifactKind;
    readonly title: string;
    readonly versionNumber: number;
    readonly selection?: CanvasSelectionContext;
  };
  readonly artifacts?: readonly {
    readonly id: string;
    readonly kind: WorkspaceArtifactKind;
    readonly title: string;
  }[];
};

export type CanvasArtifactCardData = {
  readonly artifactId: string;
  readonly kind: WorkspaceArtifactKind;
  readonly title: string;
  readonly versionNumber: number;
  readonly summary?: string;
};

const KIND_SET = new Set<string>(WORKSPACE_ARTIFACT_KINDS);
const MAX_SELECTION_CHARS = 2_000;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function truncateText(value: string, maxChars: number): string {
  if (value.length <= maxChars) {
    return value;
  }
  return `${value.slice(0, maxChars)}…`;
}

export function isWorkspaceArtifactKind(
  value: unknown,
): value is WorkspaceArtifactKind {
  return typeof value === "string" && KIND_SET.has(value);
}

export function isValidArtifactContent(
  content: unknown,
  expectedKind?: WorkspaceArtifactKind,
): content is WorkspaceArtifactContent {
  if (!isPlainObject(content) || !isWorkspaceArtifactKind(content.kind)) {
    return false;
  }
  if (expectedKind && content.kind !== expectedKind) {
    return false;
  }

  switch (content.kind) {
    case "document":
      return typeof content.markdown === "string";
    case "sheet":
      return Array.isArray(content.sheets);
    case "slides":
      return (
        isPlainObject(content.theme) &&
        typeof content.theme.id === "string" &&
        Array.isArray(content.slides)
      );
    case "board":
      return (
        (content.view === "kanban" ||
          content.view === "table" ||
          content.view === "timeline") &&
        Array.isArray(content.columns) &&
        Array.isArray(content.items)
      );
    case "media":
      return (
        (content.mode === "gallery" ||
          content.mode === "compare" ||
          content.mode === "pdf") &&
        (content.activeItemId === null ||
          typeof content.activeItemId === "string") &&
        Array.isArray(content.items)
      );
    case "browser":
      return (
        (content.mode === "embed" ||
          content.mode === "remote" ||
          content.mode === "snapshot") &&
        typeof content.url === "string" &&
        Array.isArray(content.history) &&
        typeof content.historyIndex === "number" &&
        (content.viewport === "desktop" ||
          content.viewport === "tablet" ||
          content.viewport === "mobile")
      );
  }
}

export function createDefaultArtifactContent(
  kind: WorkspaceArtifactKind,
  title?: string,
): WorkspaceArtifactContent {
  const safeTitle = title?.trim() || "Untitled";

  switch (kind) {
    case "document":
      return {
        kind: "document",
        markdown: `# ${safeTitle}\n\nStart writing here or ask eve to draft sections for you.\n`,
      };
    case "sheet":
      return {
        kind: "sheet",
        sheets: [
          {
            id: "sheet-1",
            name: "Sheet 1",
            columns: [
              { key: "A", width: 160, format: "text" },
              { key: "B", width: 140, format: "number" },
              { key: "C", width: 140, format: "currency" },
            ],
            cells: {
              A1: { raw: "Item", style: { bold: true } },
              B1: { raw: "Quantity", style: { bold: true } },
              C1: { raw: "Estimate", style: { bold: true } },
            },
          },
        ],
      };
    case "slides":
      return {
        kind: "slides",
        theme: { id: "clean-light" },
        slides: [
          {
            id: "slide-1",
            layout: "title",
            title: safeTitle,
            subtitle: "Created in workspace canvas",
            blocks: [],
            speakerNotes: "",
          },
        ],
      };
    case "board":
      return {
        kind: "board",
        view: "kanban",
        columns: [
          { id: "backlog", title: "Backlog" },
          { id: "in-progress", title: "In Progress" },
          { id: "review", title: "Review" },
          { id: "done", title: "Done" },
        ],
        items: [],
      };
    case "media":
      return {
        kind: "media",
        mode: "gallery",
        activeItemId: null,
        compareItemId: null,
        items: [],
      };
    case "browser":
      return {
        kind: "browser",
        mode: "embed",
        url: "",
        title: safeTitle,
        history: [],
        historyIndex: -1,
        viewport: "desktop",
      };
  }
}

export function buildCanvasClientContext(
  payload: CanvasClientContextPayload,
): string {
  const sanitizedSelection: Record<string, unknown> = {};
  const rawSelection = payload.activeArtifact?.selection;

  if (rawSelection) {
    if (rawSelection.summary) {
      sanitizedSelection.summary = truncateText(rawSelection.summary, 400);
    }
    if (rawSelection.text) {
      sanitizedSelection.text = truncateText(rawSelection.text, MAX_SELECTION_CHARS);
    }
    if (rawSelection.range) {
      sanitizedSelection.range = truncateText(rawSelection.range, 80);
    }
    if (typeof rawSelection.slideIndex === "number") {
      sanitizedSelection.slideIndex = rawSelection.slideIndex;
    }
    if (rawSelection.url) {
      sanitizedSelection.url = truncateText(rawSelection.url, 500);
    }
    if (rawSelection.excerpt) {
      sanitizedSelection.excerpt = truncateText(
        rawSelection.excerpt,
        MAX_SELECTION_CHARS,
      );
    }
  }

  const contextObject: Record<string, unknown> = {
    type: "workspace_canvas",
    chatId: payload.chatId,
  };

  if (payload.activeArtifact) {
    contextObject.activeArtifact = {
      artifactId: payload.activeArtifact.artifactId,
      kind: payload.activeArtifact.kind,
      title: payload.activeArtifact.title,
      versionNumber: payload.activeArtifact.versionNumber,
      ...(Object.keys(sanitizedSelection).length > 0
        ? { selection: sanitizedSelection }
        : {}),
    };
  }

  if (payload.artifacts && payload.artifacts.length > 0) {
    contextObject.artifacts = payload.artifacts.slice(0, 20).map((item) => ({
      id: item.id,
      kind: item.kind,
      title: item.title,
    }));
  }

  return `[workspace_canvas_context]\n${JSON.stringify(contextObject)}`;
}

export function describeArtifactContentSchema(
  kind: WorkspaceArtifactKind,
): string {
  switch (kind) {
    case "document":
      return '{"kind":"document","markdown":"# Title\\n\\nBody text"}';
    case "sheet":
      return '{"kind":"sheet","sheets":[{"id":"sheet-1","name":"Sheet 1","columns":[{"key":"A","format":"text"},{"key":"B","format":"number"}],"cells":{"A1":{"raw":"Metric","style":{"bold":true}},"B1":{"raw":"Value","style":{"bold":true}},"A2":{"raw":"Revenue"},"B2":{"raw":"100"}}}]}';
    case "slides":
      return '{"kind":"slides","theme":{"id":"clean-light"},"slides":[{"id":"slide-1","layout":"title","title":"Deck Title","subtitle":"Subtitle","blocks":[]}]}';
    case "board":
      return '{"kind":"board","view":"kanban","columns":[{"id":"todo","title":"To Do"},{"id":"done","title":"Done"}],"items":[{"id":"item-1","columnId":"todo","title":"Task"}]}';
    case "media":
      return '{"kind":"media","mode":"gallery","activeItemId":null,"items":[]}';
    case "browser":
      return '{"kind":"browser","mode":"snapshot","url":"https://example.com","history":["https://example.com"],"historyIndex":0,"viewport":"desktop"}';
  }
}

function colIndexToLetters(col: number): string {
  let index = col;
  let result = "";
  while (index >= 0) {
    result = String.fromCharCode((index % 26) + 65) + result;
    index = Math.floor(index / 26) - 1;
  }
  return result;
}

function colLettersToIndex(letters: string): number {
  let index = 0;
  const upper = letters.toUpperCase();
  for (let i = 0; i < upper.length; i += 1) {
    index = index * 26 + (upper.charCodeAt(i) - 64);
  }
  return index - 1;
}

function normalizeSheetCell(rawInput: unknown): SheetCellData | null {
  if (rawInput === null || rawInput === undefined) {
    return null;
  }
  if (
    typeof rawInput === "string" ||
    typeof rawInput === "number" ||
    typeof rawInput === "boolean"
  ) {
    const raw = String(rawInput);
    return raw.startsWith("=") ? { raw, formula: raw } : { raw };
  }
  if (isPlainObject(rawInput)) {
    const source =
      rawInput.raw !== undefined
        ? rawInput.raw
        : rawInput.value !== undefined
          ? rawInput.value
          : undefined;
    if (
      source === undefined &&
      typeof rawInput.formula !== "string"
    ) {
      return null;
    }
    const raw = source !== undefined ? String(source) : String(rawInput.formula);
    const formula =
      typeof rawInput.formula === "string"
        ? rawInput.formula
        : raw.startsWith("=")
          ? raw
          : undefined;
    let style: SheetCellData["style"];
    if (isPlainObject(rawInput.style)) {
      const nextStyle: {
        bold?: boolean;
        italic?: boolean;
        align?: "left" | "center" | "right";
      } = {};
      if (typeof rawInput.style.bold === "boolean") {
        nextStyle.bold = rawInput.style.bold;
      }
      if (typeof rawInput.style.italic === "boolean") {
        nextStyle.italic = rawInput.style.italic;
      }
      if (
        rawInput.style.align === "left" ||
        rawInput.style.align === "center" ||
        rawInput.style.align === "right"
      ) {
        nextStyle.align = rawInput.style.align;
      }
      if (Object.keys(nextStyle).length > 0) {
        style = nextStyle;
      }
    }
    return {
      raw,
      ...(formula ? { formula } : {}),
      ...(style ? { style } : {}),
    };
  }
  return null;
}

const VALID_SHEET_FORMATS = new Set<SheetCellFormat>([
  "text",
  "number",
  "currency",
  "percent",
  "date",
]);

function normalizeSheetTab(rawTab: unknown, index: number): SheetTab | null {
  if (!isPlainObject(rawTab)) {
    return null;
  }

  const id =
    typeof rawTab.id === "string" && rawTab.id.trim().length > 0
      ? rawTab.id.trim()
      : `sheet-${index + 1}`;
  const name =
    typeof rawTab.name === "string" && rawTab.name.trim().length > 0
      ? rawTab.name.trim()
      : typeof rawTab.title === "string" && rawTab.title.trim().length > 0
        ? rawTab.title.trim()
        : `Sheet ${index + 1}`;

  const cells: Record<string, SheetCellData> = {};
  const headers: string[] = Array.isArray(rawTab.headers)
    ? rawTab.headers.map((h) => String(h ?? ""))
    : [];

  if (isPlainObject(rawTab.cells)) {
    for (const [ref, cellVal] of Object.entries(rawTab.cells)) {
      const normalized = normalizeSheetCell(cellVal);
      if (normalized) {
        cells[ref.trim().toUpperCase()] = normalized;
      }
    }
  } else if (Array.isArray(rawTab.rows)) {
    let headerNames = headers;
    if (headerNames.length === 0 && rawTab.rows.length > 0) {
      const firstRow = rawTab.rows[0];
      if (isPlainObject(firstRow)) {
        headerNames = Object.keys(firstRow);
      } else if (
        Array.isArray(rawTab.columns) &&
        rawTab.columns.every((c) => typeof c === "string" || isPlainObject(c))
      ) {
        const maybeLabels = rawTab.columns
          .map((c) =>
            typeof c === "string"
              ? c
              : isPlainObject(c) && typeof c.label === "string"
                ? c.label
                : isPlainObject(c) && typeof c.header === "string"
                  ? c.header
                  : "",
          )
          .filter((s) => s.length > 0);
        if (maybeLabels.length > 0) {
          headerNames = maybeLabels;
        }
      }
    }

    let dataStartRow = 1;
    if (headerNames.length > 0) {
      for (let c = 0; c < headerNames.length; c += 1) {
        cells[`${colIndexToLetters(c)}1`] = {
          raw: headerNames[c]!,
          style: { bold: true },
        };
      }
      dataStartRow = 2;
    }

    for (let r = 0; r < rawTab.rows.length; r += 1) {
      const row = rawTab.rows[r];
      const rowNum = dataStartRow + r;
      if (Array.isArray(row)) {
        for (let c = 0; c < row.length; c += 1) {
          const normalized = normalizeSheetCell(row[c]);
          if (normalized) {
            cells[`${colIndexToLetters(c)}${rowNum}`] = normalized;
          }
        }
      } else if (isPlainObject(row)) {
        for (let c = 0; c < headerNames.length; c += 1) {
          const headerKey = headerNames[c]!;
          const normalized = normalizeSheetCell(row[headerKey]);
          if (normalized) {
            cells[`${colIndexToLetters(c)}${rowNum}`] = normalized;
          }
        }
      }
    }
  }

  let columns: SheetColumnDef[] = [];
  if (Array.isArray(rawTab.columns) && rawTab.columns.length > 0) {
    columns = rawTab.columns
      .map((col, colIdx): SheetColumnDef | null => {
        if (typeof col === "string" && col.trim().length > 0) {
          const key = /^[A-Za-z]+$/.test(col.trim())
            ? col.trim().toUpperCase()
            : colIndexToLetters(colIdx);
          return { key };
        }
        if (isPlainObject(col)) {
          const rawKey = typeof col.key === "string" ? col.key.trim() : "";
          const key =
            rawKey && /^[A-Za-z]+$/.test(rawKey)
              ? rawKey.toUpperCase()
              : colIndexToLetters(colIdx);
          const format =
            typeof col.format === "string" &&
            VALID_SHEET_FORMATS.has(col.format as SheetCellFormat)
              ? (col.format as SheetCellFormat)
              : undefined;
          const width =
            typeof col.width === "number" && Number.isFinite(col.width)
              ? col.width
              : undefined;
          return {
            key,
            ...(width !== undefined ? { width } : {}),
            ...(format ? { format } : {}),
          };
        }
        return null;
      })
      .filter((col): col is SheetColumnDef => col !== null);
  }

  if (columns.length === 0) {
    const colIndices = new Set<number>();
    for (const ref of Object.keys(cells)) {
      const match = /^([A-Z]+)\d+$/.exec(ref);
      if (match?.[1]) {
        colIndices.add(colLettersToIndex(match[1]));
      }
    }
    const maxCol = colIndices.size > 0 ? Math.max(...colIndices) : 2;
    columns = Array.from({ length: maxCol + 1 }, (_, colIdx) => ({
      key: colIndexToLetters(colIdx),
      width: 140,
      format: "text" as const,
    }));
  }

  return { id, name, columns, cells };
}

const VALID_SLIDE_THEMES = new Set<SlidesCanvasContent["theme"]["id"]>([
  "clean-light",
  "executive-dark",
  "accent-blue",
]);
const VALID_SLIDE_LAYOUTS = new Set<SlideLayout>([
  "title",
  "content",
  "two-column",
  "metrics",
  "table",
  "quote",
]);

/**
 * Normalizes LLM-authored artifact content payloads by injecting missing
 * `kind`, mapping common shorthands (e.g., `rows`/`headers`, `{ value }` cells,
 * string slide themes), and defaulting optional IDs. Returns `null` when the
 * payload cannot be safely coerced or declares a conflicting `kind`.
 */
export function normalizeArtifactContentInput(
  input: unknown,
  expectedKind: WorkspaceArtifactKind,
): WorkspaceArtifactContent | null {
  if (!isPlainObject(input)) {
    return null;
  }
  if (input.kind !== undefined && input.kind !== expectedKind) {
    return null;
  }

  let candidate: Record<string, unknown> = { ...input, kind: expectedKind };

  switch (expectedKind) {
    case "document": {
      if (typeof candidate.markdown !== "string") {
        if (typeof candidate.text === "string") {
          candidate.markdown = candidate.text;
        } else if (typeof candidate.body === "string") {
          candidate.markdown = candidate.body;
        }
      }
      break;
    }
    case "sheet": {
      const rawTabs: unknown[] | null = Array.isArray(candidate.sheets)
        ? candidate.sheets
        : Array.isArray(candidate.tabs)
          ? candidate.tabs
          : Array.isArray(candidate.rows) || isPlainObject(candidate.cells)
            ? [candidate]
            : null;
      if (!rawTabs) {
        return null;
      }
      const sheets = rawTabs
        .map((tab, idx) => normalizeSheetTab(tab, idx))
        .filter((tab): tab is SheetTab => tab !== null);
      if (sheets.length === 0) {
        return null;
      }
      candidate = { kind: "sheet", sheets };
      break;
    }
    case "slides": {
      const rawTheme = candidate.theme;
      let theme: SlidesCanvasContent["theme"] = { id: "clean-light" };
      if (
        typeof rawTheme === "string" &&
        VALID_SLIDE_THEMES.has(rawTheme as SlidesCanvasContent["theme"]["id"])
      ) {
        theme = { id: rawTheme as SlidesCanvasContent["theme"]["id"] };
      } else if (isPlainObject(rawTheme)) {
        const themeId =
          typeof rawTheme.id === "string" &&
          VALID_SLIDE_THEMES.has(rawTheme.id as SlidesCanvasContent["theme"]["id"])
            ? (rawTheme.id as SlidesCanvasContent["theme"]["id"])
            : "clean-light";
        theme = {
          id: themeId,
          ...(typeof rawTheme.font === "string" ? { font: rawTheme.font } : {}),
        };
      }

      if (!Array.isArray(candidate.slides)) {
        return null;
      }
      const slides = candidate.slides
        .map((rawSlide, slideIdx) => {
          if (!isPlainObject(rawSlide)) {
            return null;
          }
          const layout =
            typeof rawSlide.layout === "string" &&
            VALID_SLIDE_LAYOUTS.has(rawSlide.layout as SlideLayout)
              ? (rawSlide.layout as SlideLayout)
              : "content";
          const blocks = Array.isArray(rawSlide.blocks)
            ? normalizeSlideBlocks(rawSlide.blocks, slideIdx)
            : [];
          return {
            ...rawSlide,
            id:
              typeof rawSlide.id === "string" && rawSlide.id.trim().length > 0
                ? rawSlide.id.trim()
                : `slide-${slideIdx + 1}`,
            layout,
            title: typeof rawSlide.title === "string" ? rawSlide.title : "",
            blocks,
          };
        })
        .filter((s) => s !== null);
      candidate = { kind: "slides", theme, slides };
      break;
    }
    case "board": {
      const view =
        candidate.view === "kanban" ||
        candidate.view === "table" ||
        candidate.view === "timeline"
          ? candidate.view
          : "kanban";
      const columns = Array.isArray(candidate.columns) ? candidate.columns : [];
      const items = Array.isArray(candidate.items) ? candidate.items : [];
      candidate = { kind: "board", view, columns, items };
      break;
    }
    case "media": {
      const mode =
        candidate.mode === "gallery" ||
        candidate.mode === "compare" ||
        candidate.mode === "pdf"
          ? candidate.mode
          : "gallery";
      const items = Array.isArray(candidate.items) ? candidate.items : [];
      const firstId =
        items.length > 0 &&
        isPlainObject(items[0]) &&
        typeof items[0].id === "string"
          ? items[0].id
          : null;
      const activeItemId =
        candidate.activeItemId === null || typeof candidate.activeItemId === "string"
          ? candidate.activeItemId
          : firstId;
      candidate = {
        ...candidate,
        kind: "media",
        mode,
        activeItemId,
        items,
      };
      break;
    }
    case "browser": {
      const url = typeof candidate.url === "string" ? candidate.url : "";
      const mode =
        candidate.mode === "embed" ||
        candidate.mode === "remote" ||
        candidate.mode === "snapshot"
          ? candidate.mode
          : "snapshot";
      const viewport =
        candidate.viewport === "desktop" ||
        candidate.viewport === "tablet" ||
        candidate.viewport === "mobile"
          ? candidate.viewport
          : "desktop";
      const history = Array.isArray(candidate.history)
        ? candidate.history
        : url
          ? [url]
          : [];
      const historyIndex =
        typeof candidate.historyIndex === "number"
          ? candidate.historyIndex
          : url
            ? 0
            : -1;
      candidate = {
        ...candidate,
        kind: "browser",
        mode,
        url,
        history,
        historyIndex,
        viewport,
      };
      break;
    }
  }

  return isValidArtifactContent(candidate, expectedKind) ? candidate : null;
}

export function extractCanvasArtifactCard(
  output: unknown,
): CanvasArtifactCardData | null {
  if (!isPlainObject(output)) {
    return null;
  }

  const artifactId = output.artifactId;
  const kind = output.kind;
  const title = output.title;
  const versionNumber = output.versionNumber;
  const summary = output.summary;

  if (
    typeof artifactId !== "string" ||
    artifactId.length === 0 ||
    !isWorkspaceArtifactKind(kind) ||
    typeof title !== "string" ||
    title.length === 0 ||
    typeof versionNumber !== "number" ||
    !Number.isFinite(versionNumber)
  ) {
    return null;
  }

  return {
    artifactId,
    kind,
    title,
    versionNumber,
    ...(typeof summary === "string" && summary.trim().length > 0
      ? { summary: summary.trim() }
      : {}),
  };
}
