import { NextResponse } from "next/server";
import {
  isArtifactSchemaMissingError,
  listArtifactsByChat,
} from "@/lib/db/artifacts";
import { getServerViewer } from "@/lib/session";
import { getSetupStatus } from "@/lib/setup";

export async function GET(
  _request: Request,
  context: { readonly params: Promise<{ readonly id: string }> },
) {
  const { id: chatId } = await context.params;
  const setupStatus = await getSetupStatus();

  if (!setupStatus.appReady) {
    return NextResponse.json({ artifacts: [] }, { status: 503 });
  }

  const viewer = await getServerViewer(setupStatus);
  if (!viewer) {
    return NextResponse.json({ artifacts: [] }, { status: 401 });
  }

  try {
    const artifacts = await listArtifactsByChat(viewer.id, chatId);
    return NextResponse.json({ artifacts });
  } catch (error) {
    if (isArtifactSchemaMissingError(error)) {
      return NextResponse.json({ artifacts: [] });
    }
    if (error instanceof Error && error.message === "Chat not found.") {
      return NextResponse.json({ artifacts: [] }, { status: 404 });
    }
    throw error;
  }
}
