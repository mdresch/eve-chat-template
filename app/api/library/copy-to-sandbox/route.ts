import { NextResponse } from "next/server";
import { z } from "zod";
import { copyVfsToSandbox } from "@/lib/canvas/vfs-sandbox-server";
import { getServerViewer } from "@/lib/session";
import { getSetupStatus } from "@/lib/setup";

const requestSchema = z.object({
  fromPath: z.string().min(1).max(512),
  sandboxPath: z.string().max(512).optional(),
  chatId: z.string().min(1).optional(),
  recursive: z.boolean().optional(),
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
    const result = await copyVfsToSandbox({
      userId: viewer.id,
      fromPath: parsed.data.fromPath,
      sandboxPath: parsed.data.sandboxPath,
      chatId: parsed.data.chatId,
      recursive: parsed.data.recursive,
    });
    return NextResponse.json(result);
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to copy files to sandbox.",
      },
      { status: 400 },
    );
  }
}
