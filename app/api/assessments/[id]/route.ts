import { NextResponse } from "next/server";
import { z } from "zod";
import { CONTROL_VERDICTS } from "@/lib/assessment/types";
import {
  appendAssessmentFindingOverride,
  getAssessmentRunDetail,
  isAssessmentSchemaMissingError,
} from "@/lib/db/assessments";
import { getServerViewer } from "@/lib/session";
import { getSetupStatus } from "@/lib/setup";

const overrideSchema = z.object({
  findingId: z.string().min(1),
  overrideVerdict: z.enum(CONTROL_VERDICTS),
  applicabilityRationale: z.string().trim().min(3).max(2000),
});

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const setupStatus = await getSetupStatus();
  if (!setupStatus.appReady) {
    return NextResponse.json({ error: "App not ready." }, { status: 503 });
  }
  const viewer = await getServerViewer(setupStatus);
  if (!viewer) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const { id } = await context.params;
  try {
    const detail = await getAssessmentRunDetail(viewer.id, id);
    if (!detail) {
      return NextResponse.json({ error: "Assessment not found." }, { status: 404 });
    }
    return NextResponse.json(detail);
  } catch (error) {
    if (isAssessmentSchemaMissingError(error)) {
      return NextResponse.json({ error: "Assessment schema not ready." }, { status: 503 });
    }
    throw error;
  }
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const setupStatus = await getSetupStatus();
  if (!setupStatus.appReady) {
    return NextResponse.json({ error: "App not ready." }, { status: 503 });
  }
  const viewer = await getServerViewer(setupStatus);
  if (!viewer) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const { id } = await context.params;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = overrideSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid override payload." },
      { status: 400 },
    );
  }

  try {
    const detail = await appendAssessmentFindingOverride(
      viewer.id,
      id,
      parsed.data,
    );
    return NextResponse.json(detail);
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to override finding.";
    const status = /not found/i.test(message) ? 404 : 400;
    return NextResponse.json({ error: message }, { status });
  }
}
