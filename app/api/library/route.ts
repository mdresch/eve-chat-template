import { NextResponse } from "next/server";
import { isWorkspaceArtifactKind } from "@/lib/canvas/types";
import { isVfsSchemaMissingError, listVfsTree } from "@/lib/db/vfs";
import { getServerViewer } from "@/lib/session";
import { getSetupStatus } from "@/lib/setup";

export async function GET(request: Request) {
  const setupStatus = await getSetupStatus();
  if (!setupStatus.appReady) {
    return NextResponse.json(
      { rootPath: "/", folders: [], files: [] },
      { status: 503 },
    );
  }

  const viewer = await getServerViewer(setupStatus);
  if (!viewer) {
    return NextResponse.json(
      { rootPath: "/", folders: [], files: [] },
      { status: 401 },
    );
  }

  const params = new URL(request.url).searchParams;
  const folderPath = params.get("path") ?? "/";
  const recursive = params.get("recursive") === "true";
  const rawKind = params.get("kind");
  const kind = rawKind && isWorkspaceArtifactKind(rawKind) ? rawKind : undefined;
  const query = params.get("q") ?? undefined;
  const starred = params.get("starred") === "true";

  try {
    const tree = await listVfsTree(viewer.id, {
      folderPath,
      recursive,
      kind,
      query,
      starred,
    });
    return NextResponse.json(tree);
  } catch (error) {
    if (isVfsSchemaMissingError(error)) {
      return NextResponse.json({ rootPath: "/", folders: [], files: [] });
    }
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to load library." },
      { status: 400 },
    );
  }
}
