import { NextResponse } from "next/server";
import { z } from "zod";
import { validateRemoteBrowserInput } from "@/lib/canvas/remote-browser";
import {
  checkRemoteBrowserRateLimit,
  dispatchRemoteBrowserInput,
} from "@/lib/canvas/remote-browser-server";
import { getArtifactWithVersions } from "@/lib/db/artifacts";
import { getServerViewer } from "@/lib/session";
import { getSetupStatus } from "@/lib/setup";

const requestSchema = z.object({
  artifactId: z.string().min(1),
  event: z.unknown(),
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
    return NextResponse.json({ error: "Invalid input payload." }, { status: 400 });
  }

  const artifact = await getArtifactWithVersions(viewer.id, parsed.data.artifactId);
  if (!artifact || artifact.kind !== "browser") {
    return NextResponse.json({ error: "Browser artifact not found." }, { status: 404 });
  }

  if (!checkRemoteBrowserRateLimit(viewer.id, artifact.id)) {
    return NextResponse.json(
      { error: "Too many remote browser input events." },
      { status: 429 },
    );
  }

  const validated = validateRemoteBrowserInput(parsed.data.event);
  if (!validated.ok) {
    return NextResponse.json({ error: validated.error }, { status: 400 });
  }

  const dispatched = await dispatchRemoteBrowserInput({
    userId: viewer.id,
    artifactId: artifact.id,
    actor: "user",
    event: validated.event,
  });

  if (!dispatched.ok) {
    return NextResponse.json(
      { error: dispatched.error },
      { status: dispatched.status },
    );
  }

  return NextResponse.json({ session: dispatched.session });
}
