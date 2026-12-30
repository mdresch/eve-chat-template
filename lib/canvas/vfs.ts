import { isSafeMediaSrc } from "./media-schema.ts";
import { parseCsvToSheet } from "./sheet-engine.ts";
import {
  isValidArtifactContent,
  type MediaCanvasContent,
  type WorkspaceArtifactContent,
  type WorkspaceArtifactKind,
} from "./types.ts";

export const VFS_MAX_PATH_LENGTH = 512;
export const VFS_MAX_SEGMENT_LENGTH = 120;
export const VFS_MAX_DEPTH = 12;

export const CANONICAL_EXTENSIONS: Readonly<Record<WorkspaceArtifactKind, string>> = {
  document: ".md",
  sheet: ".sheet.json",
  slides: ".slides.json",
  board: ".board.json",
  media: ".media.json",
  browser: ".browser.json",
};

const MULTI_PART_EXTENSIONS = [
  ".sheet.json",
  ".slides.json",
  ".board.json",
  ".media.json",
  ".browser.json",
] as const;

const FORBIDDEN_SEGMENT_CHARS = /[\x00-\x1f\x7f:*?"<>|]/;

export type VfsFolderPathResult =
  | { readonly ok: true; readonly path: string }
  | { readonly ok: false; readonly error: string };

export type VfsFilePathResult =
  | {
      readonly ok: true;
      readonly folderPath: string;
      readonly fileName: string;
      readonly fullPath: string;
    }
  | { readonly ok: false; readonly error: string };

function validateSegment(segment: string): string | null {
  if (!segment) {
    return "Path segment cannot be empty.";
  }
  if (segment === "." || segment === "..") {
    return `Relative segment "${segment}" is not allowed in virtual paths.`;
  }
  if (segment.includes("\0") || FORBIDDEN_SEGMENT_CHARS.test(segment)) {
    return `Path segment "${segment}" contains invalid characters.`;
  }
  if (segment.length > VFS_MAX_SEGMENT_LENGTH) {
    return `Path segment "${segment.slice(0, 24)}…" exceeds ${VFS_MAX_SEGMENT_LENGTH} characters.`;
  }
  return null;
}

export function normalizeFolderPath(raw: string): VfsFolderPathResult {
  if (typeof raw !== "string") {
    return { ok: false, error: "Folder path must be a string." };
  }
  if (raw.includes("\0")) {
    return { ok: false, error: "Folder path cannot contain null bytes." };
  }

  let normalized = raw.trim().replace(/\\/g, "/");
  if (!normalized || normalized === "/") {
    return { ok: true, path: "/" };
  }
  if (!normalized.startsWith("/")) {
    normalized = `/${normalized}`;
  }
  // Collapse duplicate slashes and trim trailing slashes
  normalized = normalized.replace(/\/+/g, "/").replace(/\/+$/, "");
  if (!normalized) {
    return { ok: true, path: "/" };
  }

  const segments = normalized.slice(1).split("/");
  if (segments.length > VFS_MAX_DEPTH) {
    return {
      ok: false,
      error: `Folder nesting exceeds maximum depth of ${VFS_MAX_DEPTH}.`,
    };
  }
  for (const segment of segments) {
    const err = validateSegment(segment);
    if (err) {
      return { ok: false, error: err };
    }
  }

  const result = `/${segments.join("/")}`;
  if (result.length > VFS_MAX_PATH_LENGTH) {
    return {
      ok: false,
      error: `Folder path exceeds maximum length of ${VFS_MAX_PATH_LENGTH} characters.`,
    };
  }

  return { ok: true, path: result };
}

export function normalizeFilePath(raw: string): VfsFilePathResult {
  if (typeof raw !== "string") {
    return { ok: false, error: "File path must be a string." };
  }
  if (raw.includes("\0")) {
    return { ok: false, error: "File path cannot contain null bytes." };
  }

  let cleaned = raw.trim().replace(/\\/g, "/");
  if (!cleaned || cleaned === "/" || cleaned.endsWith("/")) {
    return { ok: false, error: "File path must include a file name." };
  }
  if (!cleaned.startsWith("/")) {
    cleaned = `/${cleaned}`;
  }
  cleaned = cleaned.replace(/\/+/g, "/");

  const lastSlash = cleaned.lastIndexOf("/");
  const rawFolder = lastSlash <= 0 ? "/" : cleaned.slice(0, lastSlash);
  const fileName = cleaned.slice(lastSlash + 1).trim();

  const segErr = validateSegment(fileName);
  if (segErr) {
    return { ok: false, error: segErr };
  }

  const folderRes = normalizeFolderPath(rawFolder);
  if (!folderRes.ok) {
    return folderRes;
  }

  const fullPath = joinVfsPath(folderRes.path, fileName);
  if (fullPath.length > VFS_MAX_PATH_LENGTH) {
    return {
      ok: false,
      error: `File path exceeds maximum length of ${VFS_MAX_PATH_LENGTH} characters.`,
    };
  }

  return {
    ok: true,
    folderPath: folderRes.path,
    fileName,
    fullPath,
  };
}

export function splitFilePath(fullPath: string): {
  readonly folderPath: string;
  readonly fileName: string;
} {
  const res = normalizeFilePath(fullPath);
  if (!res.ok) {
    throw new Error(res.error);
  }
  return { folderPath: res.folderPath, fileName: res.fileName };
}

export function joinVfsPath(folderPath: string, fileName: string): string {
  const folder = folderPath === "/" ? "" : folderPath.replace(/\/+$/, "");
  const cleanName = fileName.replace(/^\/+/, "");
  return `${folder}/${cleanName}`;
}

export function getAncestorFolderPaths(folderPath: string): string[] {
  const res = normalizeFolderPath(folderPath);
  if (!res.ok || res.path === "/") {
    return [];
  }
  const segments = res.path.slice(1).split("/");
  const ancestors: string[] = [];
  for (let i = 0; i < segments.length; i += 1) {
    ancestors.push(`/${segments.slice(0, i + 1).join("/")}`);
  }
  return ancestors;
}

export function isDescendantFolderPath(
  candidate: string,
  ancestor: string,
): boolean {
  if (ancestor === "/") {
    return candidate.startsWith("/");
  }
  return candidate === ancestor || candidate.startsWith(`${ancestor}/`);
}

export function rewriteFolderPrefix(
  path: string,
  fromPrefix: string,
  toPrefix: string,
): string {
  if (path === fromPrefix) {
    return toPrefix;
  }
  const prefix = fromPrefix === "/" ? "/" : `${fromPrefix}/`;
  if (!path.startsWith(prefix)) {
    return path;
  }
  const tail = path.slice(fromPrefix === "/" ? 0 : fromPrefix.length);
  if (toPrefix === "/") {
    return tail.startsWith("/") ? tail : `/${tail}`;
  }
  return `${toPrefix}${tail.startsWith("/") ? tail : `/${tail}`}`;
}

export function splitExtension(fileName: string): {
  readonly stem: string;
  readonly ext: string;
} {
  const lower = fileName.toLowerCase();
  for (const multi of MULTI_PART_EXTENSIONS) {
    if (lower.endsWith(multi) && fileName.length > multi.length) {
      return {
        stem: fileName.slice(0, fileName.length - multi.length),
        ext: fileName.slice(fileName.length - multi.length),
      };
    }
  }
  const lastDot = fileName.lastIndexOf(".");
  if (lastDot <= 0) {
    return { stem: fileName, ext: "" };
  }
  return {
    stem: fileName.slice(0, lastDot),
    ext: fileName.slice(lastDot),
  };
}

export function slugifyFileName(
  title: string,
  kind: WorkspaceArtifactKind,
): string {
  const slug = title
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
  return `${slug || "untitled"}${CANONICAL_EXTENSIONS[kind]}`;
}

export function resolveCollisionFileName(
  desiredName: string,
  existingNames: ReadonlySet<string>,
): string {
  const lowerSet = new Set<string>();
  for (const name of existingNames) {
    lowerSet.add(name.toLowerCase());
  }
  if (!lowerSet.has(desiredName.toLowerCase())) {
    return desiredName;
  }
  const { stem, ext } = splitExtension(desiredName);
  for (let i = 2; i < 10_000; i += 1) {
    const candidate = `${stem} (${i})${ext}`;
    if (!lowerSet.has(candidate.toLowerCase())) {
      return candidate;
    }
  }
  return `${stem}-${Date.now()}${ext}`;
}

export function inferArtifactKindFromFileName(
  fileName: string,
): WorkspaceArtifactKind | null {
  const lower = fileName.trim().toLowerCase();
  if (lower.endsWith(".sheet.json") || lower.endsWith(".csv") || lower.endsWith(".xlsx")) {
    return "sheet";
  }
  if (lower.endsWith(".slides.json")) {
    return "slides";
  }
  if (lower.endsWith(".board.json")) {
    return "board";
  }
  if (
    lower.endsWith(".media.json") ||
    lower.endsWith(".png") ||
    lower.endsWith(".jpg") ||
    lower.endsWith(".jpeg") ||
    lower.endsWith(".webp") ||
    lower.endsWith(".pdf")
  ) {
    return "media";
  }
  if (lower.endsWith(".browser.json")) {
    return "browser";
  }
  if (
    lower.endsWith(".md") ||
    lower.endsWith(".markdown") ||
    lower.endsWith(".txt")
  ) {
    return "document";
  }
  return null;
}

export function serializeArtifactForFile(
  title: string,
  content: WorkspaceArtifactContent,
  existingFileName?: string,
): {
  readonly fileName: string;
  readonly mimeType: string;
  readonly text: string;
} {
  const fileName = existingFileName?.trim() || slugifyFileName(title, content.kind);
  if (content.kind === "document") {
    return {
      fileName,
      mimeType: "text/markdown; charset=utf-8",
      text: content.markdown,
    };
  }
  return {
    fileName,
    mimeType: "application/json; charset=utf-8",
    text: JSON.stringify(content, null, 2),
  };
}

function titleFromFileName(fileName: string): string {
  const { stem } = splitExtension(fileName);
  const cleaned = stem.replace(/[-_]+/g, " ").trim();
  if (!cleaned) return "Untitled";
  return cleaned.replace(/\b\w/g, (ch) => ch.toUpperCase());
}

export function parseFileToArtifactContent(
  fileName: string,
  text: string,
):
  | {
      readonly ok: true;
      readonly kind: WorkspaceArtifactKind;
      readonly title: string;
      readonly content: WorkspaceArtifactContent;
    }
  | { readonly ok: false; readonly error: string } {
  const lower = fileName.trim().toLowerCase();
  const title = titleFromFileName(fileName);

  if (lower.endsWith(".md") || lower.endsWith(".markdown") || lower.endsWith(".txt")) {
    return {
      ok: true,
      kind: "document",
      title,
      content: { kind: "document", markdown: text },
    };
  }

  if (lower.endsWith(".csv")) {
    const sheet = parseCsvToSheet(text, title);
    return {
      ok: true,
      kind: "sheet",
      title,
      content: { kind: "sheet", sheets: [sheet] },
    };
  }

  const inferredKind = inferArtifactKindFromFileName(lower);
  if (
    inferredKind &&
    MULTI_PART_EXTENSIONS.some((ext) => lower.endsWith(ext))
  ) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return { ok: false, error: `Invalid JSON in "${fileName}".` };
    }
    if (!isValidArtifactContent(parsed, inferredKind)) {
      return {
        ok: false,
        error: `File "${fileName}" does not match the "${inferredKind}" canvas schema.`,
      };
    }
    if (parsed.kind === "media") {
      const media = parsed as MediaCanvasContent;
      for (const item of media.items) {
        if (!isSafeMediaSrc(item.src)) {
          return {
            ok: false,
            error: `Media item "${item.title}" in "${fileName}" has an unsafe or oversized source.`,
          };
        }
      }
    }
    return {
      ok: true,
      kind: inferredKind,
      title,
      content: parsed,
    };
  }

  return {
    ok: false,
    error: `Unsupported file type for "${fileName}".`,
  };
}

/**
 * Strips inline base64 data URLs before returning artifact content to the model
 * so multi-megabyte media payloads never bloat prompt context.
 */
export function redactArtifactContentForPrompt(
  content: WorkspaceArtifactContent,
): WorkspaceArtifactContent {
  if (content.kind === "media") {
    return {
      ...content,
      items: content.items.map((item) => {
        if (/^data:image\//i.test(item.src)) {
          return { ...item, src: "[inline-image-omitted]" };
        }
        if (/^data:/i.test(item.src)) {
          return { ...item, src: "[inline-media-omitted]" };
        }
        return item;
      }),
    };
  }

  if (
    content.kind === "browser" &&
    content.snapshot?.screenshotDataUrl &&
    /^data:/i.test(content.snapshot.screenshotDataUrl)
  ) {
    return {
      ...content,
      snapshot: {
        ...content.snapshot,
        screenshotDataUrl: "[inline-screenshot-omitted]",
      },
    };
  }

  return content;
}
