import { NextResponse } from "next/server";
import { z } from "zod";
import {
  executeTemplateAgentRun,
  isTemplateAgentSchemaMissingError,
  listTemplateAgentRuns,
} from "@/lib/db/template-agents";
import { getServerViewer } from "@/lib/session";
import { getSetupStatus } from "@/lib/setup";

const runAgentSchema = z.object({
  versionId: z.string().min(1).nullable().optional(),
  workspaceId: z.string().min(1).nullable().optional(),
  title: z.string().trim().min(1).max(200).nullable().optional(),
  params: z.record(z.string(), z.unknown()).optional(),
  packageSlugs: z.array(z.string().min(1)).max(20).optional(),
  packageIds: z.array(z.string().min(1)).max(20).optional(),
  allowProceedWithGaps: z.boolean().optional(),
  trackJob: z.boolean().optional(),
});

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const setupStatus = await getSetupStatus();
  if (!setupStatus.appReady) {
    return NextResponse.json({ runs: [] }, { status: 503 });
  }
  const viewer = await getServerViewer(setupStatus);
  if (!viewer) {
    return NextResponse.json({ runs: [] }, { status: 401 });
  }

  const { id } = await context.params;
  try {
    const runs = await listTemplateAgentRuns(viewer.id, {
      templateId: id,
      limit: 25,
    });
    return NextResponse.json({ runs });
  } catch (error) {
    if (isTemplateAgentSchemaMissingError(error)) {
      return NextResponse.json({ runs: [] });
    }
    throw error;
  }
}

export async function POST(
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
  let body: unknown = {};
  try {
    const text = await request.text();
    if (text.trim()) {
      body = JSON.parse(text);
    }
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = runAgentSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid run-agent payload." },
      { status: 400 },
    );
  }

  try {
    const result = await executeTemplateAgentRun(viewer.id, {
      templateId: id,
      ...parsed.data,
    });
    return NextResponse.json(result, { status: 201 });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to run template agent.";
    const status = /not found/i.test(message) ? 404 : 400;
    return NextResponse.json({ error: message }, { status });
  }
}
