import type { WorkspaceArtifactKind } from "../canvas/types.ts";

export const ATTACHMENT_PARSE_STATUSES = [
  "uploading",
  "pending",
  "processing",
  "ready",
  "truncated",
  "failed",
] as const;

export type AttachmentParseStatus = (typeof ATTACHMENT_PARSE_STATUSES)[number];

export type ComposerAttachment = {
  readonly id: string;
  readonly attachmentId?: string;
  readonly artifactId?: string;
  readonly fullPath?: string;
  readonly title: string;
  readonly kind?: WorkspaceArtifactKind;
  readonly mimeType?: string;
  readonly versionNumber?: number;
  readonly sizeBytes?: number;
  readonly pageOrRowCount?: number | null;
  readonly parseStatus: AttachmentParseStatus;
  readonly source: "library" | "upload" | "paste";
  readonly blobPathname?: string;
  readonly preview?: string;
  readonly error?: string;
};

export const ATTACHMENTS_CONTEXT_HEADER = "[chat_attachments]";
export const LARGE_PASTE_THRESHOLD_CHARS = 20_000;
export const MAX_ATTACHMENTS_PER_MESSAGE = 12;
export const MAX_ATTACHMENT_PREVIEW_CHARS = 400;
export const MAX_ATTACHMENTS_CONTEXT_CHARS = 8_000;
export const MAX_BLOB_UPLOAD_BYTES = 50 * 1024 * 1024; // 50 MB

export const ALLOWED_ATTACHMENT_MIME_TYPES: readonly string[] = [
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "text/plain",
  "text/markdown",
  "text/csv",
  "application/json",
  "image/png",
  "image/jpeg",
  "image/webp",
];

const ALLOWED_EXTENSIONS = new Set([
  ".pdf",
  ".docx",
  ".xlsx",
  ".pptx",
  ".txt",
  ".md",
  ".markdown",
  ".csv",
  ".json",
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
]);

export function isAllowedAttachmentMimeType(
  mimeType: string | undefined,
  filename?: string,
): boolean {
  const normalized = (mimeType ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
  if (normalized && ALLOWED_ATTACHMENT_MIME_TYPES.includes(normalized)) {
    return true;
  }
  if (filename) {
    const dot = filename.lastIndexOf(".");
    if (dot !== -1) {
      const ext = filename.slice(dot).toLowerCase();
      if (ALLOWED_EXTENSIONS.has(ext)) {
        return true;
      }
    }
  }
  return false;
}

export function sanitizeBlobFilename(filename: string): string {
  const base = filename
    .trim()
    .replace(/^.*[\\/]/, "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "");
  const dot = base.lastIndexOf(".");
  const rawStem = dot > 0 ? base.slice(0, dot) : base;
  const rawExt = dot > 0 ? base.slice(dot).toLowerCase().replace(/[^.a-z0-9]/g, "") : "";
  const safeStem =
    rawStem
      .replace(/[^a-zA-Z0-9._-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 80) || "attachment";
  const safeExt = rawExt.slice(0, 12);
  return `${safeStem}${safeExt}`;
}

export function buildTenantBlobPathname(
  userId: string,
  workspaceId: string | null | undefined,
  filename: string,
  nonce: string,
): string {
  const safeUser = userId.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 64) || "user";
  const safeScope = workspaceId
    ? `ws-${workspaceId.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 64)}`
    : "personal";
  const safeNonce = nonce.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 32) || "file";
  const safeName = sanitizeBlobFilename(filename);
  return `attachments/${safeUser}/${safeScope}/${safeNonce}-${safeName}`;
}

export function formatAttachmentSize(bytes: number | undefined): string {
  if (bytes === undefined || !Number.isFinite(bytes) || bytes < 0) {
    return "";
  }
  if (bytes < 1024) {
    return `${Math.round(bytes)} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`;
}

export function getAttachmentDedupeKey(item: ComposerAttachment): string {
  if (item.attachmentId) return `att:${item.attachmentId}`;
  if (item.artifactId) return `art:${item.artifactId}`;
  if (item.blobPathname) return `blob:${item.blobPathname}`;
  return `id:${item.id}`;
}

export function dedupeAttachments(
  items: readonly ComposerAttachment[],
  maxItems: number = MAX_ATTACHMENTS_PER_MESSAGE,
): ComposerAttachment[] {
  const seen = new Set<string>();
  const out: ComposerAttachment[] = [];
  for (const item of items) {
    const key = getAttachmentDedupeKey(item);
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    out.push(item);
    if (out.length >= maxItems) {
      break;
    }
  }
  return out;
}

export function buildAttachmentsClientContext(
  attachments: readonly ComposerAttachment[] | null | undefined,
): string | null {
  if (!attachments || attachments.length === 0) {
    return null;
  }

  const bounded = dedupeAttachments(attachments).filter(
    (item) =>
      item.parseStatus !== "uploading" &&
      item.parseStatus !== "failed",
  );
  if (bounded.length === 0) {
    return null;
  }

  const serializedItems: Array<Record<string, unknown>> = [];
  let budgetUsed = 2; // []

  for (const item of bounded) {
    const entry: Record<string, unknown> = {
      title: item.title,
      source: item.source,
      parseStatus: item.parseStatus,
      ...(item.attachmentId ? { attachmentId: item.attachmentId } : {}),
      ...(item.artifactId ? { artifactId: item.artifactId } : {}),
      ...(item.fullPath ? { fullPath: item.fullPath } : {}),
      ...(item.kind ? { kind: item.kind } : {}),
      ...(item.versionNumber !== undefined ? { versionNumber: item.versionNumber } : {}),
      ...(item.sizeBytes !== undefined ? { sizeBytes: item.sizeBytes } : {}),
      ...(item.pageOrRowCount !== undefined && item.pageOrRowCount !== null
        ? { pageOrRowCount: item.pageOrRowCount }
        : {}),
      ...(item.preview
        ? { preview: item.preview.slice(0, MAX_ATTACHMENT_PREVIEW_CHARS) }
        : {}),
    };

    const encoded = JSON.stringify(entry);
    if (budgetUsed + encoded.length + 1 > MAX_ATTACHMENTS_CONTEXT_CHARS) {
      break;
    }
    serializedItems.push(entry);
    budgetUsed += encoded.length + 1;
  }

  if (serializedItems.length === 0) {
    return null;
  }

  return `${ATTACHMENTS_CONTEXT_HEADER}\n${JSON.stringify(serializedItems)}`;
}
