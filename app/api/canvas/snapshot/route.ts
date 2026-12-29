import { NextResponse } from "next/server";
import { z } from "zod";
import { fetchSafePageSnapshot } from "@/lib/canvas/snapshot-fetch";
import { getServerViewer } from "@/lib/session";
import { getSetupStatus } from "@/lib/setup";

const requestSchema = z.object({
  url: z.string().min(1).max(2_048),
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
    return NextResponse.json({ error: "Provide a valid URL." }, { status: 400 });
  }

  const result = await fetchSafePageSnapshot(parsed.data.url);
  if (!result.ok) {
    return NextResponse.json(
      {
        error: result.error,
        ...(result.frameBlocked !== undefined
          ? { frameBlocked: result.frameBlocked }
          : {}),
      },
      { status: result.status },
    );
  }

  return NextResponse.json({
    url: result.url,
    title: result.title,
    excerptMarkdown: result.excerptMarkdown,
    links: result.links,
    frameBlocked: result.frameBlocked,
    capturedAt: result.capturedAt,
  });
}
