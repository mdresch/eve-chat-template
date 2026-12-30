import { NextResponse } from "next/server";
import { boardToCsv } from "@/lib/canvas/board-schema";
import { sheetToCsv } from "@/lib/canvas/sheet-engine";
import type { BoardCanvasContent, SheetCanvasContent } from "@/lib/canvas/types";
import { normalizeFolderPath, serializeArtifactForFile } from "@/lib/canvas/vfs";
import {
  buildDownloadContentDisposition,
  createStoredZip,
  planFolderExportEntries,
} from "@/lib/canvas/vfs-transfer";
import { getArtifactWithVersions } from "@/lib/db/artifacts";
import { listVfsTree } from "@/lib/db/vfs";
import { getServerViewer } from "@/lib/session";
import { getSetupStatus } from "@/lib/setup";

export async function GET(request: Request) {
  const setupStatus = await getSetupStatus();
  if (!setupStatus.appReady) {
    return NextResponse.json({ error: "App setup incomplete." }, { status: 503 });
  }

  const viewer = await getServerViewer(setupStatus);
  if (!viewer) {
    return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  }

  const params = new URL(request.url).searchParams;
  const artifactId = params.get("artifactId")?.trim();
  const folderPathRaw = params.get("path")?.trim();
  const format = params.get("format")?.trim() ?? "native";

  // Single file export
  if (artifactId) {
    const artifact = await getArtifactWithVersions(viewer.id, artifactId);
    if (!artifact) {
      return NextResponse.json({ error: "Artifact not found." }, { status: 404 });
    }
    const activeVer =
      artifact.versions.find((v) => v.id === artifact.activeVersionId) ??
      artifact.versions[0];
    if (!activeVer) {
      return NextResponse.json({ error: "Artifact has no version." }, { status: 404 });
    }

    if (format === "csv" && activeVer.content.kind === "sheet") {
      const sheetContent = activeVer.content as SheetCanvasContent;
      const firstSheet = sheetContent.sheets[0];
      const csv = firstSheet ? sheetToCsv(firstSheet) : "";
      const name = (artifact.fileName ?? `${artifact.title}.csv`).replace(
        /\.sheet\.json$/i,
        ".csv",
      );
      return new Response(csv, {
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": buildDownloadContentDisposition(name),
        },
      });
    }

    if (format === "csv" && activeVer.content.kind === "board") {
      const csv = boardToCsv(activeVer.content as BoardCanvasContent);
      const name = (artifact.fileName ?? `${artifact.title}.csv`).replace(
        /\.board\.json$/i,
        ".csv",
      );
      return new Response(csv, {
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": buildDownloadContentDisposition(name),
        },
      });
    }

    const serialized = serializeArtifactForFile(
      artifact.title,
      activeVer.content,
      artifact.fileName,
    );
    return new Response(serialized.text, {
      headers: {
        "Content-Type": serialized.mimeType,
        "Content-Disposition": buildDownloadContentDisposition(serialized.fileName),
      },
    });
  }

  // Folder subtree .zip export
  const folderRes = normalizeFolderPath(folderPathRaw ?? "/");
  if (!folderRes.ok) {
    return NextResponse.json({ error: folderRes.error }, { status: 400 });
  }

  const tree = await listVfsTree(viewer.id, {
    folderPath: folderRes.path,
    recursive: true,
  });

  const encoder = new TextEncoder();
  const payloads = new Map<string, Uint8Array>();
  const planInputs: Array<{
    id: string;
    folderPath: string;
    fileName: string;
    sizeBytes: number;
  }> = [];

  for (const file of tree.files) {
    const loaded = await getArtifactWithVersions(viewer.id, file.id);
    const activeVer = loaded
      ? loaded.versions.find((v) => v.id === loaded.activeVersionId) ??
        loaded.versions[0]
      : null;
    if (!loaded || !activeVer) continue;

    const serialized = serializeArtifactForFile(
      loaded.title,
      activeVer.content,
      loaded.fileName,
    );
    const bytes = encoder.encode(serialized.text);
    payloads.set(loaded.id, bytes);
    planInputs.push({
      id: loaded.id,
      folderPath: loaded.folderPath ?? "/",
      fileName: serialized.fileName,
      sizeBytes: bytes.byteLength,
    });
  }

  const plan = planFolderExportEntries(planInputs, folderRes.path);
  if (!plan.ok) {
    return NextResponse.json({ error: plan.error }, { status: 400 });
  }

  const zipEntries = plan.entries.map((entry) => ({
    path: entry.archivePath,
    data: payloads.get(entry.id) ?? new Uint8Array(),
  }));
  const zipBytes = createStoredZip(zipEntries);
  const archiveName =
    folderRes.path === "/"
      ? "library-export.zip"
      : `${folderRes.path.slice(1).replace(/\//g, "-")}.zip`;

  return new Response(Buffer.from(zipBytes), {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": buildDownloadContentDisposition(archiveName),
      "Content-Length": String(zipBytes.byteLength),
    },
  });
}
