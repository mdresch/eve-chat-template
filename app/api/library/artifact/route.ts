import { NextResponse } from "next/server";
import { getArtifactWithVersions } from "@/lib/db/artifacts";
import { getArtifactByPath, isVfsSchemaMissingError } from "@/lib/db/vfs";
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
  const id = params.get("id")?.trim();
  const path = params.get("path")?.trim();

  if (!id && !path) {
    return NextResponse.json(
      { error: "Provide id or path query parameter." },
      { status: 400 },
    );
  }

  try {
    const artifact = id
      ? await getArtifactWithVersions(viewer.id, id)
      : await getArtifactByPath(viewer.id, path!);
    if (!artifact) {
      return NextResponse.json({ error: "Artifact not found." }, { status: 404 });
    }
    return NextResponse.json({ artifact });
  } catch (error) {
    if (isVfsSchemaMissingError(error)) {
      return NextResponse.json({ error: "Library migration not yet applied." }, { status: 503 });
    }
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to load artifact." },
      { status: 400 },
    );
  }
}
