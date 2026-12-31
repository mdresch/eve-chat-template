import { NextResponse } from "next/server";
import { z } from "zod";
import {
  createWorkspaceJob,
  isJobsSchemaMissingError,
  listWorkspaceJobs,
} from "@/lib/db/jobs";
import {
  JOB_APPROVAL_GATES,
  WORKSPACE_JOB_KINDS,
  WORKSPACE_JOB_STATUSES,
} from "@/lib/jobs/types";
import { ISOLATION_CLASSES } from "@/lib/execution/types";
import { getServerViewer } from "@/lib/session";
import { getSetupStatus } from "@/lib/setup";

const createJobSchema = z.object({
  workspaceId: z.string().min(1).nullable().optional(),
  chatId: z.string().min(1).nullable().optional(),
  kind: z.enum(WORKSPACE_JOB_KINDS),
  title: z.string().trim().min(1).max(160),
  cronExpression: z.string().trim().max(100).nullable().optional(),
  idempotencyKey: z.string().trim().max(200).nullable().optional(),
  progressTotal: z.number().int().min(0).max(1000).optional(),
  runContract: z.object({
    workspaceScope: z.string().nullable().optional(),
    allowedConnections: z.array(z.string()).optional(),
    isolationClass: z.enum(ISOLATION_CLASSES).optional(),
    maxTokens: z.number().positive().optional(),
    maxCostUsd: z.number().positive().optional(),
    maxIterations: z.number().int().positive().optional(),
    approvalGates: z.array(z.enum(JOB_APPROVAL_GATES)).optional(),
  }),
});

export async function GET(request: Request) {
  const setupStatus = await getSetupStatus();
  if (!setupStatus.appReady) {
    return NextResponse.json({ jobs: [] }, { status: 503 });
  }
  const viewer = await getServerViewer(setupStatus);
  if (!viewer) {
    return NextResponse.json({ jobs: [] }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const workspaceId = searchParams.get("workspaceId") || undefined;
  const statusParam = searchParams.get("status") || undefined;
  const kindParam = searchParams.get("kind") || undefined;

  const status = WORKSPACE_JOB_STATUSES.includes(statusParam as never)
    ? (statusParam as (typeof WORKSPACE_JOB_STATUSES)[number])
    : undefined;
  const kind = WORKSPACE_JOB_KINDS.includes(kindParam as never)
    ? (kindParam as (typeof WORKSPACE_JOB_KINDS)[number])
    : undefined;

  try {
    const jobs = await listWorkspaceJobs(viewer.id, {
      workspaceId,
      status,
      kind,
    });
    return NextResponse.json({ jobs });
  } catch (error) {
    if (isJobsSchemaMissingError(error)) {
      return NextResponse.json({ jobs: [] });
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

  const parsed = createJobSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid job payload." },
      { status: 400 },
    );
  }

  try {
    const job = await createWorkspaceJob(viewer.id, parsed.data);
    return NextResponse.json({ job }, { status: 201 });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to create job.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
