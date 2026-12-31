import { NextResponse } from "next/server";
import { z } from "zod";
import { cancelWorkspaceJob } from "@/lib/db/jobs";
import { CONTAINMENT_STATES } from "@/lib/execution/types";
import { getServerViewer } from "@/lib/session";
import { getSetupStatus } from "@/lib/setup";

const cancelSchema = z
  .object({
    credentialRevoked: z.enum(CONTAINMENT_STATES).optional(),
    sandboxDeleted: z.enum(CONTAINMENT_STATES).optional(),
  })
  .optional();

type RouteContext = {
  params: Promise<{ id: string }>;
};

export async function POST(request: Request, context: RouteContext) {
  const setupStatus = await getSetupStatus();
  if (!setupStatus.appReady) {
    return NextResponse.json({ error: "App not ready." }, { status: 503 });
  }
  const viewer = await getServerViewer(setupStatus);
  if (!viewer) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  let body: unknown = undefined;
  try {
    const text = await request.text();
    if (text.trim()) body = JSON.parse(text);
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = cancelSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid cancel payload." },
      { status: 400 },
    );
  }

  const { id } = await context.params;
  try {
    const result = await cancelWorkspaceJob(viewer.id, id, parsed.data);
    return NextResponse.json(result);
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to cancel job.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
