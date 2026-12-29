import { NextResponse } from "next/server";
import {
  isArtifactSchemaMissingError,
  listRecentArtifactsByUser,
} from "@/lib/db/artifacts";
import { getServerViewer } from "@/lib/session";
import { getSetupStatus } from "@/lib/setup";

export async function GET(request: Request) {
  const setupStatus = await getSetupStatus();
  if (!setupStatus.appReady) {
    return NextResponse.json({ artifacts: [] }, { status: 503 });
  }

  const viewer = await getServerViewer(setupStatus);
  if (!viewer) {
    return NextResponse.json({ artifacts: [] }, { status: 401 });
  }

  const rawLimit = new URL(request.url).searchParams.get("limit");
  const parsedLimit = rawLimit ? Number.parseInt(rawLimit, 10) : 8;
  const limit = Number.isFinite(parsedLimit) ? parsedLimit : 8;

  try {
    const artifacts = await listRecentArtifactsByUser(viewer.id, limit);
    return NextResponse.json({ artifacts });
  } catch (error) {
    if (isArtifactSchemaMissingError(error)) {
      return NextResponse.json({ artifacts: [] });
    }
    throw error;
  }
}
