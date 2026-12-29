"use client";

import dynamic from "next/dynamic";
import {
  FileTextIcon,
  GlobeIcon,
  ImagesIcon,
  KanbanIcon,
  PresentationIcon,
  TableIcon,
  type LucideIcon,
} from "lucide-react";
import { createElement, type ComponentType } from "react";
import {
  createDefaultArtifactContent,
  type BrowserCanvasContent,
  type CanvasSelectionContext,
  type DocumentCanvasContent,
  type MediaAnnotation,
  type MediaItem,
  type SlidesCanvasContent,
  type WorkspaceArtifactContent,
  type WorkspaceArtifactKind,
  type WorkspaceArtifactVersionDto,
  type WorkspaceArtifactWithVersionsDto,
} from "@/lib/canvas/types";

export type CanvasCrossArtifactAction =
  | {
      readonly type: "browser_clip_to_document";
      readonly browser: BrowserCanvasContent;
    }
  | {
      readonly type: "browser_extract_to_sheet";
      readonly browser: BrowserCanvasContent;
      readonly artifactTitle: string;
    }
  | {
      readonly type: "browser_add_to_slides";
      readonly browser: BrowserCanvasContent;
    }
  | {
      readonly type: "browser_send_to_media";
      readonly browser: BrowserCanvasContent;
    }
  | {
      readonly type: "pin_browser_snapshot";
      readonly artifactId: string;
      readonly content: BrowserCanvasContent;
      readonly summary: string;
    }
  | {
      readonly type: "slides_to_document";
      readonly slides: SlidesCanvasContent;
      readonly deckTitle: string;
    }
  | {
      readonly type: "document_to_board";
      readonly artifactId: string;
      readonly title: string;
      readonly doc: DocumentCanvasContent;
    }
  | {
      readonly type: "board_to_document";
      readonly title: string;
      readonly markdown: string;
    }
  | {
      readonly type: "media_clip_to_document";
      readonly item: MediaItem;
      readonly annotation?: MediaAnnotation;
    }
  | {
      readonly type: "media_add_to_slides";
      readonly item: MediaItem;
    };

export type CanvasEditorProps = {
  readonly artifact: WorkspaceArtifactWithVersionsDto;
  readonly activeVersion: WorkspaceArtifactVersionDto;
  readonly onChangeContent: (
    nextContent: WorkspaceArtifactContent,
    summary?: string,
  ) => void;
  readonly onSelectionChange?: (
    selection: CanvasSelectionContext | undefined,
  ) => void;
  readonly onAskEve?: (promptHint?: string) => void;
  readonly onCrossArtifactAction?: (
    action: CanvasCrossArtifactAction,
  ) => void | Promise<void>;
};

export type CanvasKindRegistration = {
  readonly kind: WorkspaceArtifactKind;
  readonly label: string;
  readonly shortLabel: string;
  readonly description: string;
  readonly icon: LucideIcon;
  readonly createDefaultContent: (title?: string) => WorkspaceArtifactContent;
  readonly EditorComponent: ComponentType<CanvasEditorProps>;
};

const BoardCanvas = dynamic<CanvasEditorProps>(
  () => import("@/components/canvas/board-canvas"),
  {
    ssr: false,
    loading: () =>
      createElement(
        "div",
        {
          className:
            "flex flex-1 items-center justify-center p-6 text-xs text-muted-foreground",
        },
        "Loading board canvas…",
      ),
  },
);

const MediaCanvas = dynamic<CanvasEditorProps>(
  () => import("@/components/canvas/media-canvas"),
  {
    ssr: false,
    loading: () =>
      createElement(
        "div",
        {
          className:
            "flex flex-1 items-center justify-center p-6 text-xs text-muted-foreground",
        },
        "Loading media canvas…",
      ),
  },
);

const DocumentEditor = dynamic<CanvasEditorProps>(
  () => import("@/components/canvas/document-editor"),
  {
    ssr: false,
    loading: () =>
      createElement(
        "div",
        {
          className:
            "flex flex-1 items-center justify-center p-6 text-xs text-muted-foreground",
        },
        "Loading document editor…",
      ),
  },
);

const SheetEditor = dynamic<CanvasEditorProps>(
  () => import("@/components/canvas/sheet-editor"),
  {
    ssr: false,
    loading: () =>
      createElement(
        "div",
        {
          className:
            "flex flex-1 items-center justify-center p-6 text-xs text-muted-foreground",
        },
        "Loading spreadsheet editor…",
      ),
  },
);

const SlidesEditor = dynamic<CanvasEditorProps>(
  () => import("@/components/canvas/slides-editor"),
  {
    ssr: false,
    loading: () =>
      createElement(
        "div",
        {
          className:
            "flex flex-1 items-center justify-center p-6 text-xs text-muted-foreground",
        },
        "Loading slides editor…",
      ),
  },
);

const BrowserCanvas = dynamic<CanvasEditorProps>(
  () => import("@/components/canvas/browser-canvas"),
  {
    ssr: false,
    loading: () =>
      createElement(
        "div",
        {
          className:
            "flex flex-1 items-center justify-center p-6 text-xs text-muted-foreground",
        },
        "Loading browser canvas…",
      ),
  },
);

export const CANVAS_KIND_REGISTRY: Readonly<
  Record<WorkspaceArtifactKind, CanvasKindRegistration>
> = {
  document: {
    kind: "document",
    label: "Document",
    shortLabel: "Doc",
    description: "Rich text document, spec, or PMBOK deliverable",
    icon: FileTextIcon,
    createDefaultContent: (title) => createDefaultArtifactContent("document", title),
    EditorComponent: DocumentEditor,
  },
  sheet: {
    kind: "sheet",
    label: "Spreadsheet",
    shortLabel: "Sheet",
    description: "Structured workbook with formulas and tables",
    icon: TableIcon,
    createDefaultContent: (title) => createDefaultArtifactContent("sheet", title),
    EditorComponent: SheetEditor,
  },
  slides: {
    kind: "slides",
    label: "Slides",
    shortLabel: "Slides",
    description: "16:9 structured presentation deck",
    icon: PresentationIcon,
    createDefaultContent: (title) => createDefaultArtifactContent("slides", title),
    EditorComponent: SlidesEditor,
  },
  board: {
    kind: "board",
    label: "Board",
    shortLabel: "Board",
    description: "Kanban, table, or timeline for tasks & registers",
    icon: KanbanIcon,
    createDefaultContent: (title) => createDefaultArtifactContent("board", title),
    EditorComponent: BoardCanvas,
  },
  media: {
    kind: "media",
    label: "Media",
    shortLabel: "Media",
    description: "Image gallery, compare slider, and PDF reader",
    icon: ImagesIcon,
    createDefaultContent: (title) => createDefaultArtifactContent("media", title),
    EditorComponent: MediaCanvas,
  },
  browser: {
    kind: "browser",
    label: "Browser",
    shortLabel: "Browser",
    description: "Live preview, snapshot reader, or remote browser",
    icon: GlobeIcon,
    createDefaultContent: (title) => createDefaultArtifactContent("browser", title),
    EditorComponent: BrowserCanvas,
  },
};

export const CANVAS_KIND_LIST: readonly CanvasKindRegistration[] = [
  CANVAS_KIND_REGISTRY.document,
  CANVAS_KIND_REGISTRY.sheet,
  CANVAS_KIND_REGISTRY.slides,
  CANVAS_KIND_REGISTRY.board,
  CANVAS_KIND_REGISTRY.media,
  CANVAS_KIND_REGISTRY.browser,
];
