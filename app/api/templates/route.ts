import { NextResponse } from "next/server";
import {
  isTemplateSchemaMissingError,
  listPublishedTemplatesWithVersionsByUser,
} from "@/lib/db/templates";
import { getServerViewer } from "@/lib/session";
import { getSetupStatus } from "@/lib/setup";

export async function GET() {
  const setupStatus = await getSetupStatus();

  if (!setupStatus.appReady) {
    return NextResponse.json({ templates: [] }, { status: 503 });
  }

  const viewer = await getServerViewer(setupStatus);

  if (!viewer) {
    return NextResponse.json({ templates: [] }, { status: 401 });
  }

  try {
    const templates = await listPublishedTemplatesWithVersionsByUser(viewer.id);
    return NextResponse.json({ templates });
  } catch (error) {
    if (isTemplateSchemaMissingError(error)) {
      return NextResponse.json({ templates: [] });
    }
    throw error;
  }
}
