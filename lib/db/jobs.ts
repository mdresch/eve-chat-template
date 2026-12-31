import { createHash, randomUUID } from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import {
  isStrictHttpsUrl,
  toOpenLineageEvent,
} from "@/lib/canvas/lineage";
import {
  appendExecutionAuditEvent,
  isAuditSchemaMissingError,
  listExecutionAuditEvents,
} from "@/lib/db/audit";
import { db } from "@/lib/db/client";
import { createArtifactLink } from "@/lib/db/lineage";
import {
  workspaceArtifact,
  workspaceArtifactVersion,
  workspaceExternalPublish,
  workspaceJob,
  type WorkspaceExternalPublish,
  type WorkspaceJob,
} from "@/lib/db/schema";
import type { ContainmentState } from "@/lib/execution/types";
import {
  computeNextCronRunAt,
  evaluateCancellationContainment,
  validateCronExpression,
  validateRunContract,
  type ExternalPublishRecordDto,
  type JobCheckpointStep,
  type JobContainmentReport,
  type JobFailureClass,
  type JobPendingApproval,
  type JobRunContract,
  type JobTokenUsageByModel,
  type WorkspaceJobDto,
  type WorkspaceJobKind,
  type WorkspaceJobStatus,
} from "@/lib/jobs/types";

export function isJobsSchemaMissingError(error: unknown): boolean {
  if (!error || typeof error !== "object") {
    return false;
  }
  const err = error as { code?: unknown; message?: unknown; cause?: unknown };
  if (err.code === "42P01" || err.code === "42703") {
    return true;
  }
  const message = typeof err.message === "string" ? err.message : "";
  if (
    /relation "(?:workspace_job|workspace_external_publish)" does not exist/i.test(
      message,
    )
  ) {
    return true;
  }
  if (err.cause && err.cause !== error) {
    return isJobsSchemaMissingError(err.cause);
  }
  return false;
}

function toJobDto(row: WorkspaceJob): WorkspaceJobDto {
  return {
    id: row.id,
    userId: row.userId,
    workspaceId: row.workspaceId ?? null,
    chatId: row.chatId ?? null,
    eveSessionId: row.eveSessionId ?? null,
    workflowRunId: row.workflowRunId ?? null,
    kind: row.kind,
    title: row.title,
    status: row.status,
    runContract: row.runContract,
    progressCurrent: row.progressCurrent,
    progressTotal: row.progressTotal,
    failureClass: row.failureClass ?? null,
    idempotencyKey: row.idempotencyKey ?? null,
    costUsdEstimated: Number(row.costUsdEstimated ?? 0),
    tokenUsage: row.tokenUsage ?? null,
    pendingApproval: row.pendingApproval ?? null,
    checkpoints: Array.isArray(row.checkpoints) ? row.checkpoints : [],
    outputArtifactIds: Array.isArray(row.outputArtifactIds)
      ? row.outputArtifactIds
      : [],
    credentialRevoked: row.credentialRevoked ?? null,
    sandboxDeleted: row.sandboxDeleted ?? null,
    cronExpression: row.cronExpression ?? null,
    nextRunAt: row.nextRunAt ? row.nextRunAt.toISOString() : null,
    lastRunAt: row.lastRunAt ? row.lastRunAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toPublishDto(row: WorkspaceExternalPublish): ExternalPublishRecordDto {
  return {
    id: row.id,
    userId: row.userId,
    workspaceId: row.workspaceId ?? null,
    artifactId: row.artifactId,
    versionId: row.versionId ?? null,
    jobId: row.jobId ?? null,
    targetSystem: row.targetSystem,
    idempotencyKey: row.idempotencyKey,
    externalUrl: row.externalUrl ?? null,
    externalId: row.externalId ?? null,
    status: row.status,
    lineageEdgeId: row.lineageEdgeId ?? null,
    openlineageEvent: row.openlineageEvent ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

async function safeAuditJobEvent(input: {
  readonly tenantId: string;
  readonly workspaceId?: string | null;
  readonly runId?: string | null;
  readonly eventName: string;
  readonly verdict: "allow" | "deny" | "challenge";
  readonly toolOrCmd: string;
  readonly target?: string | null;
  readonly status: string;
  readonly approvalId?: string | null;
  readonly approverId?: string | null;
  readonly credentialRevoked?: ContainmentState;
  readonly sandboxDeleted?: ContainmentState;
  readonly affectedResources?: readonly unknown[];
}): Promise<void> {
  try {
    const actionDigest = createHash("sha256")
      .update(
        JSON.stringify({
          tenantId: input.tenantId,
          eventName: input.eventName,
          toolOrCmd: input.toolOrCmd,
          target: input.target ?? null,
          approvalId: input.approvalId ?? null,
        }),
      )
      .digest("hex");

    await appendExecutionAuditEvent({
      eventName: input.eventName,
      tenantId: input.tenantId,
      workspaceId: input.workspaceId ?? null,
      runId: input.runId ?? null,
      actorType: "human",
      actorId: input.tenantId,
      policyId: "workspace-jobs-governance",
      policyVersion: "1",
      verdict: input.verdict,
      riskClass: "workspace_write",
      approvalId: input.approvalId ?? null,
      approverId: input.approverId ?? null,
      actionDigest,
      provider: "policy",
      isolationClass: "trusted_internal",
      toolOrCmd: input.toolOrCmd,
      target: input.target ?? null,
      affectedResources: input.affectedResources ? [...input.affectedResources] : [],
      status: input.status,
      credentialRevoked: input.credentialRevoked ?? "confirmed",
      sandboxDeleted: input.sandboxDeleted ?? "confirmed",
    });
  } catch (error) {
    if (isAuditSchemaMissingError(error)) return;
    console.warn("Failed to record job audit receipt:", error);
  }
}

export async function listWorkspaceJobs(
  userId: string,
  opts?: {
    readonly workspaceId?: string;
    readonly status?: WorkspaceJobStatus;
    readonly kind?: WorkspaceJobKind;
    readonly limit?: number;
  },
): Promise<WorkspaceJobDto[]> {
  const conditions = [eq(workspaceJob.userId, userId)];
  if (opts?.workspaceId) {
    conditions.push(eq(workspaceJob.workspaceId, opts.workspaceId));
  }
  if (opts?.status) {
    conditions.push(eq(workspaceJob.status, opts.status));
  }
  if (opts?.kind) {
    conditions.push(eq(workspaceJob.kind, opts.kind));
  }

  const limit = Math.min(100, Math.max(1, opts?.limit ?? 50));
  const rows = await db
    .select()
    .from(workspaceJob)
    .where(and(...conditions))
    .orderBy(desc(workspaceJob.updatedAt))
    .limit(limit);

  return rows.map(toJobDto);
}

export async function getWorkspaceJob(
  userId: string,
  jobId: string,
): Promise<WorkspaceJobDto | null> {
  const [row] = await db
    .select()
    .from(workspaceJob)
    .where(and(eq(workspaceJob.userId, userId), eq(workspaceJob.id, jobId)))
    .limit(1);
  return row ? toJobDto(row) : null;
}

export async function listAuditReceiptsForJob(userId: string, jobId: string) {
  try {
    const events = await listExecutionAuditEvents(userId, { limit: 100 });
    return events.filter((event) => event.runId === jobId).slice(0, 30);
  } catch (error) {
    if (isAuditSchemaMissingError(error)) return [];
    throw error;
  }
}

export async function createWorkspaceJob(
  userId: string,
  input: {
    readonly workspaceId?: string | null;
    readonly chatId?: string | null;
    readonly kind: WorkspaceJobKind;
    readonly title: string;
    readonly runContract: Partial<JobRunContract>;
    readonly progressTotal?: number;
    readonly idempotencyKey?: string | null;
    readonly cronExpression?: string | null;
    readonly pendingApproval?: JobPendingApproval | null;
  },
): Promise<WorkspaceJobDto> {
  const title = input.title.trim();
  if (!title) throw new Error("Job title is required.");

  const contractResult = validateRunContract({
    ...input.runContract,
    workspaceScope: input.workspaceId ?? input.runContract.workspaceScope ?? null,
  });
  if (!contractResult.ok) {
    throw new Error(contractResult.error);
  }

  let normalizedCron: string | null = null;
  let nextRunAt: Date | null = null;
  if (input.kind === "schedule" || input.cronExpression) {
    const cronRes = validateCronExpression(input.cronExpression ?? "");
    if (!cronRes.ok) {
      throw new Error(cronRes.error);
    }
    normalizedCron = cronRes.normalized;
    nextRunAt = computeNextCronRunAt(normalizedCron);
  }

  if (input.idempotencyKey) {
    const [existing] = await db
      .select()
      .from(workspaceJob)
      .where(
        and(
          eq(workspaceJob.userId, userId),
          eq(workspaceJob.idempotencyKey, input.idempotencyKey),
        ),
      )
      .limit(1);
    if (existing) {
      return toJobDto(existing);
    }
  }

  const id = randomUUID();
  const status: WorkspaceJobStatus = input.pendingApproval
    ? "waiting_approval"
    : "queued";

  const [created] = await db
    .insert(workspaceJob)
    .values({
      id,
      userId,
      workspaceId: input.workspaceId ?? null,
      chatId: input.chatId ?? null,
      kind: input.kind,
      title,
      status,
      runContract: contractResult.contract,
      progressCurrent: 0,
      progressTotal: Math.max(0, Math.floor(input.progressTotal ?? 0)),
      idempotencyKey: input.idempotencyKey ?? null,
      pendingApproval: input.pendingApproval ?? null,
      cronExpression: normalizedCron,
      nextRunAt,
    })
    .returning();

  await safeAuditJobEvent({
    tenantId: userId,
    workspaceId: created.workspaceId,
    runId: created.id,
    eventName: "job.created",
    verdict: "allow",
    toolOrCmd: `job:${created.kind}`,
    target: created.id,
    status,
    affectedResources: [{ jobId: created.id, cronExpression: normalizedCron }],
  });

  return toJobDto(created);
}

export async function updateWorkspaceJobProgress(
  userId: string,
  jobId: string,
  patch: {
    readonly status?: WorkspaceJobStatus;
    readonly progressCurrent?: number;
    readonly progressTotal?: number;
    readonly failureClass?: JobFailureClass | null;
    readonly costUsdEstimated?: number;
    readonly tokenUsage?: JobTokenUsageByModel | null;
    readonly checkpoints?: readonly JobCheckpointStep[];
    readonly outputArtifactIds?: readonly string[];
  },
): Promise<WorkspaceJobDto> {
  const updates: Partial<typeof workspaceJob.$inferInsert> = {
    updatedAt: new Date(),
  };
  if (patch.status !== undefined) updates.status = patch.status;
  if (patch.progressCurrent !== undefined) updates.progressCurrent = patch.progressCurrent;
  if (patch.progressTotal !== undefined) updates.progressTotal = patch.progressTotal;
  if (patch.failureClass !== undefined) updates.failureClass = patch.failureClass;
  if (patch.costUsdEstimated !== undefined) {
    updates.costUsdEstimated = patch.costUsdEstimated.toFixed(6);
  }
  if (patch.tokenUsage !== undefined) updates.tokenUsage = patch.tokenUsage;
  if (patch.checkpoints !== undefined) updates.checkpoints = [...patch.checkpoints];
  if (patch.outputArtifactIds !== undefined) {
    updates.outputArtifactIds = [...patch.outputArtifactIds];
  }

  const [updated] = await db
    .update(workspaceJob)
    .set(updates)
    .where(and(eq(workspaceJob.userId, userId), eq(workspaceJob.id, jobId)))
    .returning();

  if (!updated) throw new Error("Job not found.");
  return toJobDto(updated);
}

export async function requestJobApproval(
  userId: string,
  jobId: string,
  approval: JobPendingApproval,
): Promise<WorkspaceJobDto> {
  const [updated] = await db
    .update(workspaceJob)
    .set({
      status: "waiting_approval",
      pendingApproval: approval,
      updatedAt: new Date(),
    })
    .where(and(eq(workspaceJob.userId, userId), eq(workspaceJob.id, jobId)))
    .returning();

  if (!updated) throw new Error("Job not found.");

  await safeAuditJobEvent({
    tenantId: userId,
    workspaceId: updated.workspaceId,
    runId: updated.id,
    eventName: "job.approval_requested",
    verdict: "challenge",
    toolOrCmd: approval.toolOrAction,
    target: approval.targetSystem,
    approvalId: approval.approvalId,
    status: "challenge",
  });

  return toJobDto(updated);
}

export async function resolveJobApproval(
  userId: string,
  jobId: string,
  input: {
    readonly decision: "approve" | "deny";
    readonly actionDigest: string;
    readonly editedArgs?: Readonly<Record<string, unknown>>;
  },
): Promise<WorkspaceJobDto> {
  const existing = await getWorkspaceJob(userId, jobId);
  if (!existing) throw new Error("Job not found.");
  if (!existing.pendingApproval) {
    throw new Error("Job has no pending approval request.");
  }

  const expectedDigest = existing.pendingApproval.actionDigest;
  if (input.actionDigest !== expectedDigest) {
    throw new Error("Approval actionDigest mismatch; refresh and review the latest request.");
  }

  const nextStatus: WorkspaceJobStatus =
    input.decision === "approve" ? "running" : "cancelled";

  const [updated] = await db
    .update(workspaceJob)
    .set({
      status: nextStatus,
      pendingApproval: null,
      updatedAt: new Date(),
    })
    .where(and(eq(workspaceJob.userId, userId), eq(workspaceJob.id, jobId)))
    .returning();

  await safeAuditJobEvent({
    tenantId: userId,
    workspaceId: updated.workspaceId,
    runId: updated.id,
    eventName:
      input.decision === "approve" ? "job.approval_granted" : "job.approval_denied",
    verdict: input.decision === "approve" ? "allow" : "deny",
    toolOrCmd: existing.pendingApproval.toolOrAction,
    target: existing.pendingApproval.targetSystem,
    approvalId: existing.pendingApproval.approvalId,
    approverId: userId,
    status: nextStatus,
    affectedResources: input.editedArgs ? [{ editedArgs: input.editedArgs }] : [],
  });

  return toJobDto(updated);
}

export async function cancelWorkspaceJob(
  userId: string,
  jobId: string,
  containment?: {
    readonly credentialRevoked?: ContainmentState;
    readonly sandboxDeleted?: ContainmentState;
  },
): Promise<{
  readonly job: WorkspaceJobDto;
  readonly containment: JobContainmentReport;
}> {
  const credentialRevoked = containment?.credentialRevoked ?? "confirmed";
  const sandboxDeleted = containment?.sandboxDeleted ?? "confirmed";
  const report = evaluateCancellationContainment({
    credentialRevoked,
    sandboxDeleted,
  });

  const [updated] = await db
    .update(workspaceJob)
    .set({
      status: "cancelled",
      pendingApproval: null,
      credentialRevoked,
      sandboxDeleted,
      updatedAt: new Date(),
    })
    .where(and(eq(workspaceJob.userId, userId), eq(workspaceJob.id, jobId)))
    .returning();

  if (!updated) throw new Error("Job not found.");

  await safeAuditJobEvent({
    tenantId: userId,
    workspaceId: updated.workspaceId,
    runId: updated.id,
    eventName: report.alertRequired
      ? "job.cancelled_containment_alert"
      : "job.cancelled",
    verdict: "allow",
    toolOrCmd: `cancel:${updated.kind}`,
    target: updated.id,
    status: report.fullyContained ? "cancelled" : "containment_incomplete",
    credentialRevoked,
    sandboxDeleted,
    affectedResources: report.alertMessage ? [{ alert: report.alertMessage }] : [],
  });

  return { job: toJobDto(updated), containment: report };
}

export async function toggleWorkspaceSchedule(
  userId: string,
  jobId: string,
  action: "pause" | "resume" | "run_now",
): Promise<WorkspaceJobDto> {
  const existing = await getWorkspaceJob(userId, jobId);
  if (!existing) throw new Error("Job not found.");

  const now = new Date();
  let status: WorkspaceJobStatus = existing.status;
  let nextRunAt: Date | null = existing.nextRunAt ? new Date(existing.nextRunAt) : null;
  let lastRunAt: Date | null = existing.lastRunAt ? new Date(existing.lastRunAt) : null;

  if (action === "pause") {
    status = "cancelled";
    nextRunAt = null;
  } else if (action === "resume") {
    status = "queued";
    nextRunAt = existing.cronExpression
      ? computeNextCronRunAt(existing.cronExpression, now)
      : null;
  } else {
    status = "running";
    lastRunAt = now;
    nextRunAt = existing.cronExpression
      ? computeNextCronRunAt(existing.cronExpression, now)
      : null;
  }

  const [updated] = await db
    .update(workspaceJob)
    .set({
      status,
      nextRunAt,
      lastRunAt,
      updatedAt: now,
    })
    .where(and(eq(workspaceJob.userId, userId), eq(workspaceJob.id, jobId)))
    .returning();

  await safeAuditJobEvent({
    tenantId: userId,
    workspaceId: updated.workspaceId,
    runId: updated.id,
    eventName: `schedule.${action}`,
    verdict: "allow",
    toolOrCmd: `schedule:${action}`,
    target: updated.id,
    status,
  });

  return toJobDto(updated);
}

export async function deleteWorkspaceJob(
  userId: string,
  jobId: string,
): Promise<void> {
  await db
    .delete(workspaceJob)
    .where(and(eq(workspaceJob.userId, userId), eq(workspaceJob.id, jobId)));
}

export async function listExternalPublishes(
  userId: string,
  opts?: { readonly artifactId?: string; readonly limit?: number },
): Promise<ExternalPublishRecordDto[]> {
  const conditions = [eq(workspaceExternalPublish.userId, userId)];
  if (opts?.artifactId) {
    conditions.push(eq(workspaceExternalPublish.artifactId, opts.artifactId));
  }

  const rows = await db
    .select()
    .from(workspaceExternalPublish)
    .where(and(...conditions))
    .orderBy(desc(workspaceExternalPublish.createdAt))
    .limit(Math.min(100, Math.max(1, opts?.limit ?? 30)));

  return rows.map(toPublishDto);
}

/**
 * Records a one-way external publish/export idempotently. Retrying with the
 * same `(userId, idempotencyKey)` returns the existing record with
 * `deduplicated: true` without creating duplicate external records or duplicate
 * lineage edges.
 */
export async function recordIdempotentExternalPublish(
  userId: string,
  input: {
    readonly artifactId: string;
    readonly versionId?: string | null;
    readonly workspaceId?: string | null;
    readonly jobId?: string | null;
    readonly targetSystem: string;
    readonly externalUrl: string;
    readonly externalId?: string | null;
    readonly idempotencyKey: string;
    readonly note?: string | null;
  },
): Promise<{
  readonly publish: ExternalPublishRecordDto;
  readonly deduplicated: boolean;
}> {
  if (!isStrictHttpsUrl(input.externalUrl)) {
    throw new Error("externalUrl must be a strict https:// URL.");
  }

  const [existing] = await db
    .select()
    .from(workspaceExternalPublish)
    .where(
      and(
        eq(workspaceExternalPublish.userId, userId),
        eq(workspaceExternalPublish.idempotencyKey, input.idempotencyKey),
      ),
    )
    .limit(1);

  if (existing) {
    return { publish: toPublishDto(existing), deduplicated: true };
  }

  const [artifact] = await db
    .select()
    .from(workspaceArtifact)
    .where(
      and(
        eq(workspaceArtifact.id, input.artifactId),
        eq(workspaceArtifact.userId, userId),
      ),
    )
    .limit(1);

  if (!artifact) {
    throw new Error("Artifact not found.");
  }

  const targetVersionId = input.versionId ?? artifact.activeVersionId;
  let versionNumber = 1;
  let contentHash = "";
  let inputsHash: string | null = null;
  if (targetVersionId) {
    const [ver] = await db
      .select()
      .from(workspaceArtifactVersion)
      .where(eq(workspaceArtifactVersion.id, targetVersionId))
      .limit(1);
    if (ver) {
      versionNumber = ver.versionNumber;
      contentHash = ver.contentHash ?? "";
      inputsHash = ver.inputsHash ?? null;
    }
  }

  const edge = await createArtifactLink(userId, {
    sourceArtifactId: artifact.id,
    sourceVersionId: targetVersionId,
    relationType: "published_to",
    externalUrl: input.externalUrl,
    externalSystem: input.targetSystem,
    note: input.note ?? `One-way publish to ${input.targetSystem}`,
    createdBy: "human",
    workspaceId: input.workspaceId ?? artifact.workspaceId,
  });

  const openlineageEvent = toOpenLineageEvent({
    runId: input.jobId ?? randomUUID(),
    jobName: `publish.${input.targetSystem.toLowerCase()}`,
    actorType: "human",
    actorId: userId,
    workspaceId: input.workspaceId ?? artifact.workspaceId,
    outputArtifactId: artifact.id,
    outputVersionNumber: versionNumber,
    outputContentHash: contentHash,
    outputInputsHash: inputsHash,
  });

  const [created] = await db
    .insert(workspaceExternalPublish)
    .values({
      id: randomUUID(),
      userId,
      workspaceId: input.workspaceId ?? artifact.workspaceId,
      artifactId: artifact.id,
      versionId: targetVersionId,
      jobId: input.jobId ?? null,
      targetSystem: input.targetSystem,
      idempotencyKey: input.idempotencyKey,
      externalUrl: input.externalUrl,
      externalId: input.externalId ?? null,
      status: "published",
      lineageEdgeId: edge.id,
      openlineageEvent: openlineageEvent as unknown as Record<string, unknown>,
    })
    .returning();

  await safeAuditJobEvent({
    tenantId: userId,
    workspaceId: created.workspaceId,
    runId: input.jobId ?? created.id,
    eventName: "artifact.published_to",
    verdict: "allow",
    toolOrCmd: `publish:${input.targetSystem}`,
    target: input.externalUrl,
    status: "published",
    affectedResources: [
      {
        artifactId: artifact.id,
        versionId: targetVersionId,
        lineageEdgeId: edge.id,
        idempotencyKey: input.idempotencyKey,
      },
    ],
  });

  return { publish: toPublishDto(created), deduplicated: false };
}
