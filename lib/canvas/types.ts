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
  readonly createdAt: string;
};

export type WorkspaceArtifactWithVersionsDto = {
  readonly id: string;
  readonly chatId: string | null;
  readonly userId: string;
  readonly kind: WorkspaceArtifactKind;
  readonly title: string;
  readonly folderPath?: string;
  readonly fileName?: string;
  readonly starred?: boolean;
  readonly tags?: readonly string[];
  readonly activeVersionId: string | null;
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
