import { NextResponse } from "next/server";
import { promoteAttachmentToArtifact } from "@/lib/db/attachments";
import { getServerViewer } from "@/lib/session";
import { getSetupStatus } from "@/lib/setup";

type RouteContext = {
  params: Promise<{ id: string }>;
};

export async function POST(_request: Request, context: RouteContext) {
  const setupStatus = await getSetupStatus();
  if (!setupStatus.appReady) {
    return NextResponse.json({ error: "App not ready." }, { status: 503 });
  }
  const viewer = await getServerViewer(setupStatus);
  if (!viewer) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const { id } = await context.params;
  try {
    const promoted = await promoteAttachmentToArtifact(viewer.id, id);
    return NextResponse.json(promoted);
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to promote attachment.";
    return NextResponse.json({ error: message }, { status: 404 });
  }
}
