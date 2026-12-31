import { createHash } from "node:crypto";
import { get } from "@vercel/blob";
import { NextResponse } from "next/server";
import { z } from "zod";
import { parseAttachmentBytes } from "@/lib/attachments/parser";
import {
  MAX_BLOB_UPLOAD_BYTES,
  isAllowedAttachmentMimeType,
} from "@/lib/chat/attachments";
import {
  createAttachmentRecord,
  isAttachmentSchemaMissingError,
  replaceAttachmentChunks,
} from "@/lib/db/attachments";
import { getServerViewer } from "@/lib/session";
import { getSetupStatus } from "@/lib/setup";

const completeSchema = z.object({
  blobPathname: z.string().min(1).max(500),
  blobUrl: z.string().max(1000).optional(),
  filename: z.string().min(1).max(240),
  mimeType: z.string().min(1).max(160),
  sizeBytes: z.number().int().nonnegative().max(MAX_BLOB_UPLOAD_BYTES),
  workspaceId: z.string().min(1).nullable().optional(),
  chatId: z.string().min(1).nullable().optional(),
  folderPath: z.string().min(1).max(240).optional(),
});

async function readStreamBytes(
  stream: ReadableStream<Uint8Array>,
  maxBytes: number,
): Promise<Uint8Array> {
  const reader = stream.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new Error("Uploaded blob exceeds maximum allowed size.");
    }
    parts.push(value);
  }
  return new Uint8Array(Buffer.concat(parts));
}

export async function POST(request: Request) {
  const setupStatus = await getSetupStatus();
  if (!setupStatus.appReady) {
    return NextResponse.json({ error: "App not ready." }, { status: 503 });
  }
  const viewer = await getServerViewer(setupStatus);
  if (!viewer) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = completeSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid payload." },
      { status: 400 },
    );
  }

  const data = parsed.data;
  const safeUserPrefix = `attachments/${viewer.id.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 64)}/`;
  if (!data.blobPathname.startsWith(safeUserPrefix)) {
    return NextResponse.json(
      { error: "Forbidden blob pathname." },
      { status: 403 },
    );
  }

  if (!isAllowedAttachmentMimeType(data.mimeType, data.filename)) {
    return NextResponse.json(
      { error: "Unsupported attachment file type." },
      { status: 400 },
    );
  }

  let sha256: string | null = null;
  let parseStatus: "pending" | "ready" | "truncated" | "failed" = "pending";
  let parserName: string | null = null;
  let pageOrRowCount: number | null = null;
  let extractedPreview: string | null = null;
  let errorSummary: string | null = null;
  let parsedChunks: Awaited<ReturnType<typeof parseAttachmentBytes>>["chunks"] = [];

  try {
    const blobResult = await get(data.blobPathname, { access: "private" });
    if (!blobResult || blobResult.statusCode !== 200 || !blobResult.stream) {
      return NextResponse.json(
        { error: "Uploaded blob could not be found in private storage." },
        { status: 404 },
      );
    }

    const bytes = await readStreamBytes(
      blobResult.stream as ReadableStream<Uint8Array>,
      MAX_BLOB_UPLOAD_BYTES,
    );
    sha256 = createHash("sha256").update(bytes).digest("hex");

    const parsedResult = await parseAttachmentBytes({
      bytes,
      filename: data.filename,
      mimeType: data.mimeType,
      workspaceId: data.workspaceId ?? null,
    });
    parseStatus =
      parsedResult.parseStatus === "uploading" ||
      parsedResult.parseStatus === "processing"
        ? "pending"
        : parsedResult.parseStatus;
    parserName = parsedResult.parserName;
    pageOrRowCount = parsedResult.pageOrRowCount;
    extractedPreview = parsedResult.preview || null;
    errorSummary = parsedResult.errorSummary ?? null;
    parsedChunks = parsedResult.chunks;
  } catch (error) {
    parseStatus = "failed";
    errorSummary =
      error instanceof Error ? error.message.slice(0, 400) : "Blob processing failed.";
  }

  try {
    const attachment = await createAttachmentRecord(viewer.id, {
      workspaceId: data.workspaceId ?? null,
      chatId: data.chatId ?? null,
      folderPath: data.folderPath ?? "/attachments",
      blobPathname: data.blobPathname,
      blobUrl: data.blobUrl ?? null,
      filename: data.filename,
      mimeType: data.mimeType,
      sizeBytes: data.sizeBytes,
      sha256,
      parseStatus,
      pageOrRowCount,
      parserName,
      extractedPreview,
      errorSummary,
    });

    if (parsedChunks.length > 0) {
      await replaceAttachmentChunks(
        viewer.id,
        attachment.id,
        attachment.workspaceId,
        parsedChunks,
      );
    }

    return NextResponse.json({ attachment }, { status: 201 });
  } catch (error) {
    if (isAttachmentSchemaMissingError(error)) {
      return NextResponse.json(
        { error: "Attachment schema migration (0011) has not been applied." },
        { status: 503 },
      );
    }
    throw error;
  }
}
