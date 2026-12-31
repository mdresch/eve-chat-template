import { NextResponse } from "next/server";
import {
  isAttachmentSchemaMissingError,
  searchWorkspaceChunksHybrid,
} from "@/lib/db/attachments";
import { getServerViewer } from "@/lib/session";
import { getSetupStatus } from "@/lib/setup";

export async function GET(request: Request) {
  const setupStatus = await getSetupStatus();
  if (!setupStatus.appReady) {
    return NextResponse.json({ hits: [], retrievalDocIds: [] }, { status: 503 });
  }
  const viewer = await getServerViewer(setupStatus);
  if (!viewer) {
    return NextResponse.json({ hits: [], retrievalDocIds: [] }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const query = searchParams.get("q")?.trim() ?? "";
  const workspaceId = searchParams.get("workspaceId")?.trim() || undefined;
  const attachmentId = searchParams.get("attachmentId")?.trim() || undefined;
  const limit = Number(searchParams.get("limit") ?? 8);

  if (!query) {
    return NextResponse.json({ hits: [], retrievalDocIds: [] });
  }

  try {
    const result = await searchWorkspaceChunksHybrid(viewer.id, {
      query,
      workspaceId,
      attachmentIds: attachmentId ? [attachmentId] : undefined,
      limit: Number.isFinite(limit) ? limit : 8,
    });
    return NextResponse.json(result);
  } catch (error) {
    if (isAttachmentSchemaMissingError(error)) {
      return NextResponse.json({ hits: [], retrievalDocIds: [] });
    }
    throw error;
  }
}
