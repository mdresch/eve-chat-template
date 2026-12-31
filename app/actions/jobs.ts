"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import {
  cancelWorkspaceJob,
  createWorkspaceJob,
  deleteWorkspaceJob,
  recordIdempotentExternalPublish,
  resolveJobApproval,
  toggleWorkspaceSchedule,
} from "@/lib/db/jobs";
import { ISOLATION_CLASSES, CONTAINMENT_STATES } from "@/lib/execution/types";
import {
  JOB_APPROVAL_GATES,
  WORKSPACE_JOB_KINDS,
  computeDeterministicIdempotencyKey,
} from "@/lib/jobs/types";
import { computeMcpActionDigest } from "@/lib/mcp/gateway-policy";
import { getServerViewer } from "@/lib/session";

const createJobActionSchema = z.object({
  workspaceId: z.string().min(1).nullable().optional(),
  kind: z.enum(WORKSPACE_JOB_KINDS),
  title: z.string().trim().min(1).max(160),
  cronExpression: z.string().trim().max(100).nullable().optional(),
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

const publishSnapshotSchema = z.object({
  artifactId: z.string().min(1),
  versionId: z.string().min(1).nullable().optional(),
  workspaceId: z.string().min(1).nullable().optional(),
  targetSystem: z.string().trim().min(1).max(60),
  externalUrl: z.string().trim().min(1).max(500),
  note: z.string().trim().max(300).nullable().optional(),
  idempotencyKey: z.string().trim().max(200).optional(),
});

async function requireViewer() {
  const viewer = await getServerViewer();
  if (!viewer) {
    throw new Error("Sign in to manage jobs and publishes.");
  }
  return viewer;
}

export async function createJobAction(
  rawInput: z.input<typeof createJobActionSchema>,
) {
  const viewer = await requireViewer();
  const input = createJobActionSchema.parse(rawInput);
  const job = await createWorkspaceJob(viewer.id, input);
  revalidatePath("/jobs");
  return job;
}

export async function resolveJobApprovalAction(input: {
  readonly jobId: string;
  readonly decision: "approve" | "deny";
  readonly actionDigest: string;
  readonly editedArgs?: Readonly<Record<string, unknown>>;
}) {
  const viewer = await requireViewer();
  const job = await resolveJobApproval(viewer.id, input.jobId, {
    decision: input.decision,
    actionDigest: input.actionDigest,
    editedArgs: input.editedArgs,
  });
  revalidatePath("/jobs");
  return job;
}

export async function cancelJobAction(
  jobId: string,
  containment?: {
    readonly credentialRevoked?: (typeof CONTAINMENT_STATES)[number];
    readonly sandboxDeleted?: (typeof CONTAINMENT_STATES)[number];
  },
) {
  const viewer = await requireViewer();
  const res = await cancelWorkspaceJob(viewer.id, jobId, containment);
  revalidatePath("/jobs");
  return res;
}

export async function toggleScheduleAction(
  jobId: string,
  action: "pause" | "resume" | "run_now",
) {
  const viewer = await requireViewer();
  const job = await toggleWorkspaceSchedule(viewer.id, jobId, action);
  revalidatePath("/jobs");
  return job;
}

export async function deleteJobAction(jobId: string) {
  const viewer = await requireViewer();
  await deleteWorkspaceJob(viewer.id, jobId);
  revalidatePath("/jobs");
}

export async function publishArtifactSnapshotAction(
  rawInput: z.input<typeof publishSnapshotSchema>,
) {
  const viewer = await requireViewer();
  const input = publishSnapshotSchema.parse(rawInput);

  const actionDigest = computeMcpActionDigest({
    serverId: input.targetSystem,
    toolName: "publish_snapshot",
    args: {
      artifactId: input.artifactId,
      versionId: input.versionId ?? null,
      externalUrl: input.externalUrl,
    },
  });

  const idempotencyKey =
    input.idempotencyKey ||
    computeDeterministicIdempotencyKey({
      tenantId: viewer.id,
      jobId: input.artifactId,
      stepKey: "publish_snapshot",
      targetSystem: input.targetSystem,
      actionDigest,
    });

  const res = await recordIdempotentExternalPublish(viewer.id, {
    artifactId: input.artifactId,
    versionId: input.versionId,
    workspaceId: input.workspaceId,
    targetSystem: input.targetSystem,
    externalUrl: input.externalUrl,
    idempotencyKey,
    note: input.note,
  });
  revalidatePath("/jobs");
  return res;
}
