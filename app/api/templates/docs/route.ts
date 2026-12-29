import { NextResponse } from "next/server";
import { listPublishedTemplatesByUser } from "@/lib/db/templates";
import { getServerViewer } from "@/lib/session";
import { getSetupStatus } from "@/lib/setup";
import { generateTemplatesDocumentation } from "@/lib/templates/docs";

export async function GET(request: Request) {
  const setupStatus = await getSetupStatus();

  if (!setupStatus.appReady) {
    return NextResponse.json({ error: "App setup is not complete." }, { status: 503 });
  }

  const viewer = await getServerViewer(setupStatus);

  if (!viewer) {
    return NextResponse.json({ error: "Sign in to access template docs." }, { status: 401 });
  }

  const entries = await listPublishedTemplatesByUser(viewer.id);
  const docs = generateTemplatesDocumentation(entries);

  const { searchParams } = new URL(request.url);
  if (searchParams.get("format") === "json") {
    return NextResponse.json(docs);
  }

  const download = searchParams.get("download") === "1";
  const headers: Record<string, string> = {
    "content-type": "text/markdown; charset=utf-8",
    "cache-control": "no-store",
  };

  if (download) {
    headers["content-disposition"] = 'attachment; filename="eve-chat-templates.md"';
  }

  return new Response(docs.markdown, { headers });
}
