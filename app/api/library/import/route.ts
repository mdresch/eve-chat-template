import { NextResponse } from "next/server";
import { isSafeMediaSrc } from "@/lib/canvas/media-schema";
import { importXlsxBufferToWorkbook } from "@/lib/canvas/sheet-xlsx";
import type {
  WorkspaceArtifactContent,
  WorkspaceArtifactKind,
} from "@/lib/canvas/types";
import { parseFileToArtifactContent } from "@/lib/canvas/vfs";
import {
  MAX_IMPORT_FILE_BYTES,
  MAX_TRANSFER_BATCH_FILES,
  mapLocalRelativePathToVfs,
} from "@/lib/canvas/vfs-transfer";
import { checkpointArtifactVersion, createArtifact } from "@/lib/db/artifacts";
import { ensureFolderPath, getArtifactByPath } from "@/lib/db/vfs";
import { getServerViewer } from "@/lib/session";
import { getSetupStatus } from "@/lib/setup";

export async function POST(request: Request) {
  const setupStatus = await getSetupStatus();
  if (!setupStatus.appReady) {
    return NextResponse.json({ error: "App setup incomplete." }, { status: 503 });
  }

  const viewer = await getServerViewer(setupStatus);
  if (!viewer) {
    return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  }

  const formData = await request.formData().catch(() => null);
  if (!formData) {
    return NextResponse.json({ error: "Expected multipart/form-data." }, { status: 400 });
  }

  const targetFolder = String(formData.get("targetFolder") ?? "/");
  const conflict =
    String(formData.get("conflict") ?? "rename") === "overwrite"
      ? "overwrite"
      : "rename";
  const rawFiles = formData
    .getAll("files")
    .filter((entry): entry is File => entry instanceof File);
  const relativePaths = formData
    .getAll("relativePaths")
    .map((entry) => String(entry));

  if (rawFiles.length === 0) {
    return NextResponse.json({ error: "No files uploaded." }, { status: 400 });
  }
  if (rawFiles.length > MAX_TRANSFER_BATCH_FILES) {
    return NextResponse.json(
      { error: `Maximum ${MAX_TRANSFER_BATCH_FILES} files per import.` },
      { status: 400 },
    );
  }

  const imported: Array<{ id: string; fullPath: string; kind: WorkspaceArtifactKind }> = [];
  const skipped: string[] = [];
  const errors: string[] = [];

  for (let i = 0; i < rawFiles.length; i += 1) {
    const file = rawFiles[i]!;
    const relPath = relativePaths[i]?.trim() || file.name;

    if (file.size > MAX_IMPORT_FILE_BYTES) {
      errors.push(`${relPath}: exceeds 10 MB limit.`);
      continue;
    }

    const mapped = mapLocalRelativePathToVfs(targetFolder, relPath);
    if (!mapped.ok) {
      errors.push(`${relPath}: ${mapped.error}`);
      continue;
    }

    const lower = mapped.fileName.toLowerCase();
    let kind: WorkspaceArtifactKind;
    let title = mapped.fileName.replace(/\.[^.]+$/, "") || "Imported";
    let content: WorkspaceArtifactContent;

    try {
      if (
        lower.endsWith(".png") ||
        lower.endsWith(".jpg") ||
        lower.endsWith(".jpeg") ||
        lower.endsWith(".webp")
      ) {
        const mime = lower.endsWith(".png")
          ? "image/png"
          : lower.endsWith(".webp")
            ? "image/webp"
            : "image/jpeg";
        const buf = Buffer.from(await file.arrayBuffer());
        const dataUrl = `data:${mime};base64,${buf.toString("base64")}`;
        if (!isSafeMediaSrc(dataUrl)) {
          errors.push(`${relPath}: image exceeds inline 5 MB limit or failed safety check.`);
          continue;
        }
        kind = "media";
        const itemId = `imp-${Date.now()}-${i}`;
        content = {
          kind: "media",
          mode: "gallery",
          activeItemId: itemId,
          compareItemId: null,
          items: [
            {
              id: itemId,
              mediaType: "image",
              title,
              src: dataUrl,
              capturedAt: new Date().toISOString(),
            },
          ],
        };
      } else if (lower.endsWith(".xlsx")) {
        const buffer = await file.arrayBuffer();
        content = await importXlsxBufferToWorkbook(buffer);
        kind = "sheet";
      } else {
        const text = await file.text();
        const parsed = parseFileToArtifactContent(mapped.fileName, text);
        if (!parsed.ok) {
          skipped.push(`${relPath}: ${parsed.error}`);
          continue;
        }
        kind = parsed.kind;
        title = parsed.title;
        content = parsed.content;
      }

      if (conflict === "overwrite") {
        const existing = await getArtifactByPath(viewer.id, mapped.fullPath);
        if (existing) {
          if (existing.kind !== kind) {
            errors.push(
              `${relPath}: cannot overwrite existing ${existing.kind} with ${kind}.`,
            );
            continue;
          }
          const updated = await checkpointArtifactVersion(viewer.id, {
            artifactId: existing.id,
            content,
            author: "user",
            summary: `Imported from local file ${file.name}`,
          });
          imported.push({ id: updated.id, fullPath: mapped.fullPath, kind });
          continue;
        }
      }

      await ensureFolderPath(viewer.id, mapped.folderPath);
      const created = await createArtifact(viewer.id, {
        chatId: null,
        folderPath: mapped.folderPath,
        fileName: mapped.fileName,
        kind,
        title,
        content,
        author: "user",
        summary: `Imported from local file ${file.name}`,
      });
      imported.push({
        id: created.id,
        fullPath:
          created.folderPath === "/"
            ? `/${created.fileName}`
            : `${created.folderPath}/${created.fileName}`,
        kind,
      });
    } catch (err) {
      errors.push(
        `${relPath}: ${err instanceof Error ? err.message : "Failed to import."}`,
      );
    }
  }

  return NextResponse.json({ imported, skipped, errors });
}
