import { NextResponse } from "next/server";
import { z } from "zod";
import {
  deleteWorkspaceJob,
  getWorkspaceJob,
  isJobsSchemaMissingError,
  listAuditReceiptsForJob,
  resolveJobApproval,
  toggleWorkspaceSchedule,
} from "@/lib/db/jobs";
import { getServerViewer } from "@/lib/session";
import { getSetupStatus } from "@/lib/setup";

const patchJobSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.enum(["approve", "deny"]),
    actionDigest: z.string().min(1),
    editedArgs: z.record(z.string(), z.unknown()).optional(),
  }),
  z.object({
    action: z.enum(["pause", "resume", "run_now"]),
  }),
]);

type RouteContext = {
  params: Promise<{ id: string }>;
};

export async function GET(_request: Request, context: RouteContext) {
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
    const job = await getWorkspaceJob(viewer.id, id);
    if (!job) {
      return NextResponse.json({ error: "Job not found." }, { status: 404 });
    }
    const auditReceipts = await listAuditReceiptsForJob(viewer.id, id);
    return NextResponse.json({ job, auditReceipts });
  } catch (error) {
    if (isJobsSchemaMissingError(error)) {
      return NextResponse.json({ error: "Job not found." }, { status: 404 });
    }
    throw error;
  }
}

export async function PATCH(request: Request, context: RouteContext) {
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

  const parsed = patchJobSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid patch payload." },
      { status: 400 },
    );
  }

  const { id } = await context.params;
  try {
    if (parsed.data.action === "approve" || parsed.data.action === "deny") {
      const job = await resolveJobApproval(viewer.id, id, {
        decision: parsed.data.action,
        actionDigest: parsed.data.actionDigest,
        editedArgs: parsed.data.editedArgs,
      });
      return NextResponse.json({ job });
    }
    const job = await toggleWorkspaceSchedule(viewer.id, id, parsed.data.action);
    return NextResponse.json({ job });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to update job.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}

export async function DELETE(_request: Request, context: RouteContext) {
  const setupStatus = await getSetupStatus();
  if (!setupStatus.appReady) {
    return NextResponse.json({ error: "App not ready." }, { status: 503 });
  }
  const viewer = await getServerViewer(setupStatus);
  if (!viewer) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const { id } = await context.params;
  await deleteWorkspaceJob(viewer.id, id);
  return NextResponse.json({ deleted: true });
}
