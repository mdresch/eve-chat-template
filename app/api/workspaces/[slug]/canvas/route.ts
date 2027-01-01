import { NextResponse } from "next/server";
import { loadWorkspaceIntelligenceSnapshot } from "@/lib/db/workspace-canvas";
import { isWorkspaceSchemaMissingError } from "@/lib/db/workspaces";
import { getServerViewer } from "@/lib/session";
import { getSetupStatus } from "@/lib/setup";

export async function GET(
  request: Request,
  context: { params: Promise<{ slug: string }> },
) {
  const setupStatus = await getSetupStatus();
  if (!setupStatus.appReady) {
    return NextResponse.json({ error: "App not ready." }, { status: 503 });
  }
  const viewer = await getServerViewer(setupStatus);
  if (!viewer) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const { slug } = await context.params;
  const compact = new URL(request.url).searchParams.get("compact") === "1";

  try {
    const loaded = await loadWorkspaceIntelligenceSnapshot(viewer.id, slug, {
      by: "slug",
      compact,
    });
    if (!loaded) {
      return NextResponse.json({ error: "Workspace not found." }, { status: 404 });
    }
    return NextResponse.json(loaded);
  } catch (error) {
    if (isWorkspaceSchemaMissingError(error)) {
      return NextResponse.json(
        { error: "Workspace schema not ready." },
        { status: 503 },
      );
    }
    throw error;
  }
}
