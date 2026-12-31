import { NextResponse } from "next/server";
import { z } from "zod";
import {
  createSyncSubscription,
  deleteSyncSubscription,
  isSyncEvalsSchemaMissingError,
  listSyncSubscriptions,
  runWatermarkSyncForSubscription,
  toggleSyncSubscription,
} from "@/lib/db/sync-evals";
import { SYNC_EXTERNAL_SYSTEMS } from "@/lib/sync/bidirectional";
import { getServerViewer } from "@/lib/session";
import { getSetupStatus } from "@/lib/setup";

const createSubSchema = z.object({
  workspaceId: z.string().min(1).nullable().optional(),
  artifactId: z.string().min(1),
  externalSystem: z.enum(SYNC_EXTERNAL_SYSTEMS),
  externalScope: z.string().trim().min(1).max(200),
});

const patchSubSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("toggle"),
    subscriptionId: z.string().min(1),
    enabled: z.boolean(),
  }),
  z.object({
    action: z.literal("sync_now"),
    subscriptionId: z.string().min(1),
  }),
]);

export async function GET() {
  const setupStatus = await getSetupStatus();
  if (!setupStatus.appReady) {
    return NextResponse.json({ subscriptions: [] }, { status: 503 });
  }
  const viewer = await getServerViewer(setupStatus);
  if (!viewer) {
    return NextResponse.json({ subscriptions: [] }, { status: 401 });
  }
  try {
    const subscriptions = await listSyncSubscriptions(viewer.id);
    return NextResponse.json({ subscriptions });
  } catch (error) {
    if (isSyncEvalsSchemaMissingError(error)) {
      return NextResponse.json({ subscriptions: [] });
    }
    throw error;
  }
}

export async function POST(request: Request) {
  const setupStatus = await getSetupStatus();
  if (!setupStatus.appReady) {
    return NextResponse.json({ error: "App not ready." }, { status: 503 });
  }
  const viewer = await getServerViewer(setupStatus);
  if (!viewer) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = createSubSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid subscription payload." },
      { status: 400 },
    );
  }

  try {
    const subscription = await createSyncSubscription(viewer.id, parsed.data);
    return NextResponse.json({ subscription }, { status: 201 });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to create sync subscription.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}

export async function PATCH(request: Request) {
  const setupStatus = await getSetupStatus();
  if (!setupStatus.appReady) {
    return NextResponse.json({ error: "App not ready." }, { status: 503 });
  }
  const viewer = await getServerViewer(setupStatus);
  if (!viewer) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = patchSubSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid patch payload." },
      { status: 400 },
    );
  }

  try {
    if (parsed.data.action === "toggle") {
      const subscription = await toggleSyncSubscription(
        viewer.id,
        parsed.data.subscriptionId,
        parsed.data.enabled,
      );
      return NextResponse.json({ subscription });
    }
    const result = await runWatermarkSyncForSubscription(
      viewer.id,
      parsed.data.subscriptionId,
    );
    return NextResponse.json({ result });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Sync update failed.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}

export async function DELETE(request: Request) {
  const setupStatus = await getSetupStatus();
  if (!setupStatus.appReady) {
    return NextResponse.json({ error: "App not ready." }, { status: 503 });
  }
  const viewer = await getServerViewer(setupStatus);
  if (!viewer) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const id = new URL(request.url).searchParams.get("id")?.trim();
  if (!id) {
    return NextResponse.json({ error: "Query param id is required." }, { status: 400 });
  }

  await deleteSyncSubscription(viewer.id, id);
  return NextResponse.json({ deleted: true });
}
