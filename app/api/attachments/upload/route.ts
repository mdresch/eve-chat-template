import { handleUpload, type HandleUploadBody } from "@vercel/blob/client";
import { NextResponse } from "next/server";
import {
  ALLOWED_ATTACHMENT_MIME_TYPES,
  MAX_BLOB_UPLOAD_BYTES,
  isAllowedAttachmentMimeType,
} from "@/lib/chat/attachments";
import { getServerViewer } from "@/lib/session";
import { getSetupStatus } from "@/lib/setup";

export async function POST(request: Request) {
  const setupStatus = await getSetupStatus();
  if (!setupStatus.appReady) {
    return NextResponse.json({ error: "App not ready." }, { status: 503 });
  }
  const viewer = await getServerViewer(setupStatus);
  if (!viewer) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  let body: HandleUploadBody;
  try {
    body = (await request.json()) as HandleUploadBody;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  try {
    const safeUserPrefix = `attachments/${viewer.id.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 64)}/`;
    const jsonResponse = await handleUpload({
      body,
      request,
      onBeforeGenerateToken: async (pathname, clientPayload) => {
        if (!pathname.startsWith(safeUserPrefix)) {
          throw new Error("Invalid tenant upload pathname.");
        }

        let mimeType: string | undefined;
        let filename: string | undefined;
        if (clientPayload) {
          try {
            const meta = JSON.parse(clientPayload) as {
              mimeType?: string;
              filename?: string;
            };
            mimeType = meta.mimeType;
            filename = meta.filename;
          } catch {
            // Ignore malformed metadata; MIME check falls back to pathname extension.
          }
        }

        if (!isAllowedAttachmentMimeType(mimeType, filename ?? pathname)) {
          throw new Error("File type is not allowed for workspace attachments.");
        }

        return {
          allowedContentTypes: [...ALLOWED_ATTACHMENT_MIME_TYPES, "application/octet-stream"],
          maximumSizeInBytes: MAX_BLOB_UPLOAD_BYTES,
          addRandomSuffix: false,
          tokenPayload: JSON.stringify({
            userId: viewer.id,
          }),
        };
      },
      // Note: localhost cannot receive Vercel Blob webhooks; completion &
      // parsing run via authenticated POST /api/attachments/complete.
      onUploadCompleted: async () => {},
    });

    return NextResponse.json(jsonResponse);
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to issue Blob upload token.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
