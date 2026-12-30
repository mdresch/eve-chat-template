import { NextResponse } from "next/server";
import { z } from "zod";
import { WORKSPACE_ARTIFACT_KINDS } from "@/lib/canvas/types";
import { copySandboxFileToVfs } from "@/lib/canvas/vfs-sandbox-server";
import { getServerViewer } from "@/lib/session";
import { getSetupStatus } from "@/lib/setup";

const requestSchema = z.object({
  sandboxPath: z.string().min(1).max(512),
  toPath: z.string().min(1).max(512),
  chatId: z.string().min(1).optional(),
  kind: z.enum(WORKSPACE_ARTIFACT_KINDS).optional(),
  conflict: z.enum(["rename", "overwrite"]).default("rename"),
});

export async function POST(request: Request) {
  const setupStatus = await getSetupStatus();
  if (!setupStatus.appReady) {
    return NextResponse.json({ error: "App setup incomplete." }, { status: 503 });
  }

  const viewer = await getServerViewer(setupStatus);
  if (!viewer) {
    return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  }

  const rawBody = await request.json().catch(() => null);
  const parsed = requestSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid request payload." }, { status: 400 });
  }

  try {
    const artifact = await copySandboxFileToVfs({
      userId: viewer.id,
      sandboxPath: parsed.data.sandboxPath,
      toPath: parsed.data.toPath,
      chatId: parsed.data.chatId,
      kind: parsed.data.kind,
      conflict: parsed.data.conflict,
      author: "user",
    });
    return NextResponse.json({ artifact });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to import file from sandbox.",
      },
      { status: 400 },
    );
  }
}
