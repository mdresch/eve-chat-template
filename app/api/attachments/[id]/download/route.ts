import { get } from "@vercel/blob";
import { NextResponse } from "next/server";
import { getAttachmentById } from "@/lib/db/attachments";
import { getServerViewer } from "@/lib/session";
import { getSetupStatus } from "@/lib/setup";

type RouteContext = {
  params: Promise<{ id: string }>;
};

export async function GET(_request: Request, context: RouteContext) {
  const setupStatus = await getSetupStatus();
  if (!setupStatus.appReady) {
    return NextResponse.json({ error: "App not ready." }, { status: 503 });
  }
  const viewer = await getServerViewer(setupStatus);
  if (!viewer) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const { id } = await context.params;
  const attachment = await getAttachmentById(viewer.id, id);
  if (!attachment) {
    return NextResponse.json({ error: "Attachment not found." }, { status: 404 });
  }

  const result = await get(attachment.blobPathname, { access: "private" });
  if (!result || result.statusCode !== 200 || !result.stream) {
    return NextResponse.json({ error: "Blob not found." }, { status: 404 });
  }

  const safeName = attachment.filename.replace(/["\r\n\\]/g, "_");
  return new Response(result.stream, {
    status: 200,
    headers: {
      "content-type": attachment.mimeType || "application/octet-stream",
      "content-disposition": `attachment; filename="${safeName}"`,
      "cache-control": "private, no-store",
    },
  });
}
