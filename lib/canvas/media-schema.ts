import type {
  CanvasSelectionContext,
  MediaAnnotation,
  MediaCanvasContent,
  MediaItem,
  MediaViewMode,
} from "./types.ts";

export const DEFAULT_MAX_INLINE_IMAGE_BYTES = 5 * 1024 * 1024;
const ALLOWED_DATA_IMAGE_REGEX =
  /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/i;

export type MediaPatchOp =
  | { readonly op: "addItem"; readonly item: MediaItem }
  | { readonly op: "removeItem"; readonly itemId: string }
  | {
      readonly op: "addAnnotation";
      readonly itemId: string;
      readonly annotation: MediaAnnotation;
    }
  | {
      readonly op: "updateAnnotation";
      readonly itemId: string;
      readonly annotationId: string;
      readonly patch: Partial<Omit<MediaAnnotation, "id" | "createdAt">>;
    }
  | {
      readonly op: "deleteAnnotation";
      readonly itemId: string;
      readonly annotationId: string;
    }
  | { readonly op: "setMode"; readonly mode: MediaViewMode }
  | {
      readonly op: "setComparePair";
      readonly activeItemId: string | null;
      readonly compareItemId: string | null;
    };

/**
 * Validates media item URLs and inline image payloads:
 * - Allows https:// URLs
 * - Allows app-scoped /api/canvas/media/... paths (without traversal)
 * - Allows bounded inline data:image/(png|jpeg|webp);base64,...
 * - Explicitly blocks data:image/svg+xml, javascript:, file:, blob:, and http:
 */
export function isSafeMediaSrc(
  src: unknown,
  options?: { readonly maxInlineBytes?: number },
): boolean {
  if (typeof src !== "string") return false;
  const trimmed = src.trim();
  if (!trimmed) return false;

  const maxInlineBytes =
    options?.maxInlineBytes ?? DEFAULT_MAX_INLINE_IMAGE_BYTES;

  if (/^data:/i.test(trimmed)) {
    const match = trimmed.match(ALLOWED_DATA_IMAGE_REGEX);
    if (!match) return false;
    const base64Body = match[2] ?? "";
    const padding = base64Body.endsWith("==")
      ? 2
      : base64Body.endsWith("=")
        ? 1
        : 0;
    const byteLength = Math.floor((base64Body.length * 3) / 4) - padding;
    return byteLength > 0 && byteLength <= maxInlineBytes;
  }

  if (trimmed.startsWith("/api/canvas/media/")) {
    if (trimmed.includes("..") || trimmed.includes("\\") || trimmed.startsWith("//")) {
      return false;
    }
    return true;
  }

  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:" && Boolean(parsed.hostname);
  } catch {
    return false;
  }
}

function clampUnit(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

export function sanitizeMediaAnnotation(
  annotation: MediaAnnotation,
): MediaAnnotation {
  return {
    ...annotation,
    label: (typeof annotation.label === "string" ? annotation.label.trim() : "") || "Note",
    note: typeof annotation.note === "string" ? annotation.note.trim() : "",
    ...(annotation.x !== undefined ? { x: clampUnit(annotation.x) } : {}),
    ...(annotation.y !== undefined ? { y: clampUnit(annotation.y) } : {}),
    ...(annotation.width !== undefined
      ? { width: clampUnit(annotation.width) }
      : {}),
    ...(annotation.height !== undefined
      ? { height: clampUnit(annotation.height) }
      : {}),
    ...(annotation.pageNumber !== undefined
      ? {
          pageNumber: Math.max(
            1,
            Math.floor(Number.isFinite(annotation.pageNumber) ? annotation.pageNumber : 1),
          ),
        }
      : {}),
  };
}

export function applyMediaPatches(
  content: MediaCanvasContent,
  ops: readonly MediaPatchOp[],
): MediaCanvasContent {
  let mode: MediaViewMode = content.mode;
  let activeItemId: string | null = content.activeItemId;
  let compareItemId: string | null = content.compareItemId ?? null;
  let items: MediaItem[] = [...content.items];

  for (const op of ops) {
    switch (op.op) {
      case "setMode": {
        mode = op.mode;
        break;
      }
      case "setComparePair": {
        activeItemId =
          op.activeItemId && items.some((i) => i.id === op.activeItemId)
            ? op.activeItemId
            : activeItemId;
        compareItemId =
          op.compareItemId && items.some((i) => i.id === op.compareItemId)
            ? op.compareItemId
            : null;
        break;
      }
      case "addItem": {
        if (!isSafeMediaSrc(op.item.src)) {
          throw new Error(
            `Blocked unsafe or oversized media source for "${op.item.title}".`,
          );
        }
        const safeItem: MediaItem = {
          ...op.item,
          ...(op.item.sourceUrl && isSafeMediaSrc(op.item.sourceUrl)
            ? { sourceUrl: op.item.sourceUrl }
            : op.item.sourceUrl
              ? { sourceUrl: undefined }
              : {}),
          annotations: (op.item.annotations ?? []).map(sanitizeMediaAnnotation),
        };
        const withoutDup = items.filter((i) => i.id !== safeItem.id);
        items = [...withoutDup, safeItem];
        if (!activeItemId) {
          activeItemId = safeItem.id;
        } else if (!compareItemId && activeItemId !== safeItem.id) {
          compareItemId = safeItem.id;
        }
        break;
      }
      case "removeItem": {
        items = items.filter((i) => i.id !== op.itemId);
        if (activeItemId === op.itemId) {
          activeItemId = items[0]?.id ?? null;
        }
        if (compareItemId === op.itemId || compareItemId === activeItemId) {
          compareItemId =
            items.find((i) => i.id !== activeItemId)?.id ?? null;
        }
        break;
      }
      case "addAnnotation": {
        const clean = sanitizeMediaAnnotation(op.annotation);
        items = items.map((item) =>
          item.id === op.itemId
            ? {
                ...item,
                annotations: [...(item.annotations ?? []), clean],
              }
            : item,
        );
        break;
      }
      case "updateAnnotation": {
        items = items.map((item) => {
          if (item.id !== op.itemId) return item;
          return {
            ...item,
            annotations: (item.annotations ?? []).map((ann) =>
              ann.id === op.annotationId
                ? sanitizeMediaAnnotation({
                    ...ann,
                    ...op.patch,
                    id: ann.id,
                    createdAt: ann.createdAt,
                  })
                : ann,
            ),
          };
        });
        break;
      }
      case "deleteAnnotation": {
        items = items.map((item) =>
          item.id === op.itemId
            ? {
                ...item,
                annotations: (item.annotations ?? []).filter(
                  (ann) => ann.id !== op.annotationId,
                ),
              }
            : item,
        );
        break;
      }
    }
  }

  return {
    kind: "media",
    mode,
    activeItemId,
    compareItemId,
    items,
  };
}

export function buildMediaCitationMarkdown(
  item: MediaItem,
  annotation?: MediaAnnotation,
): string {
  const safeSource =
    item.sourceUrl && isSafeMediaSrc(item.sourceUrl) ? item.sourceUrl : null;
  const header = annotation
    ? `## ${item.title} — ${annotation.label}`
    : `## ${item.title}`;

  const meta: string[] = [`Type: ${item.mediaType}`];
  if (annotation?.pageNumber) {
    meta.push(`Page: ${annotation.pageNumber}`);
  }
  if (annotation?.x !== undefined && annotation?.y !== undefined) {
    meta.push(
      `Pin: (${Math.round(annotation.x * 100)}%, ${Math.round(annotation.y * 100)}%)`,
    );
  }
  if (item.sandboxId) meta.push(`Sandbox: ${item.sandboxId}`);
  if (safeSource) meta.push(`Source: [${safeSource}](${safeSource})`);
  if (item.capturedAt) meta.push(`Captured: ${item.capturedAt}`);

  const lines = [header, "", `> ${meta.join(" · ")}`];
  if (annotation?.note) {
    lines.push("", annotation.note);
  } else if (item.caption) {
    lines.push("", item.caption);
  }
  return lines.join("\n");
}

/**
 * Builds compact metadata for canvasContext without ever including raw base64 blobs.
 */
export function summarizeMediaSelection(
  content: MediaCanvasContent,
  selectedAnnotationId?: string | null,
): CanvasSelectionContext {
  const activeItem =
    content.items.find((i) => i.id === content.activeItemId) ??
    content.items[0] ??
    null;
  const compareItem = content.compareItemId
    ? content.items.find((i) => i.id === content.compareItemId) ?? null
    : null;

  if (!activeItem) {
    return {
      summary: `${content.mode} · 0 items`,
    };
  }

  const annotation = selectedAnnotationId
    ? (activeItem.annotations ?? []).find((a) => a.id === selectedAnnotationId)
    : undefined;

  const parts: string[] = [
    `Item: ${activeItem.title} (${activeItem.mediaType})`,
    activeItem.sandboxId ? `Sandbox: ${activeItem.sandboxId}` : "",
    content.mode === "compare" && compareItem
      ? `Comparing with: ${compareItem.title}`
      : "",
    annotation
      ? `Annotation "${annotation.label}"${annotation.pageNumber ? ` (p. ${annotation.pageNumber})` : ""}${annotation.x !== undefined && annotation.y !== undefined ? ` @ (${Math.round(annotation.x * 100)}%, ${Math.round(annotation.y * 100)}%)` : ""}: ${annotation.note}`
      : `Annotations: ${activeItem.annotations?.length ?? 0}`,
  ].filter(Boolean);

  return {
    summary:
      content.mode === "compare" && compareItem
        ? `Compare · ${activeItem.title} vs ${compareItem.title}`
        : annotation
          ? `${activeItem.title} · ${annotation.label}`
          : `${content.mode} · ${activeItem.title}`,
    text: parts.join("\n"),
    url:
      activeItem.sourceUrl && isSafeMediaSrc(activeItem.sourceUrl)
        ? activeItem.sourceUrl
        : undefined,
  };
}
