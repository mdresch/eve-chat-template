import { NextResponse } from "next/server";
import { z } from "zod";
import {
  isSyncEvalsSchemaMissingError,
  listAgentEvalRuns,
  runAndRecordResearchBenchmark,
} from "@/lib/db/sync-evals";
import { getServerViewer } from "@/lib/session";
import { getSetupStatus } from "@/lib/setup";

const runEvalSchema = z
  .object({
    workspaceId: z.string().min(1).nullable().optional(),
  })
  .optional();

export async function GET() {
  const setupStatus = await getSetupStatus();
  if (!setupStatus.appReady) {
    return NextResponse.json({ runs: [] }, { status: 503 });
  }
  const viewer = await getServerViewer(setupStatus);
  if (!viewer) {
    return NextResponse.json({ runs: [] }, { status: 401 });
  }
  try {
    const runs = await listAgentEvalRuns(viewer.id);
    return NextResponse.json({ runs });
  } catch (error) {
    if (isSyncEvalsSchemaMissingError(error)) {
      return NextResponse.json({ runs: [] });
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

  let body: unknown = undefined;
  try {
    const text = await request.text();
    if (text.trim()) body = JSON.parse(text);
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = runEvalSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid eval payload." }, { status: 400 });
  }

  try {
    const result = await runAndRecordResearchBenchmark(
      viewer.id,
      parsed.data?.workspaceId ?? null,
    );
    return NextResponse.json(result, { status: 201 });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to run evaluation.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
