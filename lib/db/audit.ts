import { randomBytes, randomUUID } from "node:crypto";
import { and, asc, desc, eq } from "drizzle-orm";
import { db } from "@/lib/db/client";
import {
  auditChainAnchor,
  executionAuditLog,
  type AuditChainAnchor,
  type ExecutionAuditLog,
} from "@/lib/db/schema";
import {
  GENESIS_CHAIN_HASH,
  generateTimeSortableEventId,
  verifyAuditHashChain,
  type AuditChainVerificationResult,
} from "@/lib/execution/hash-chain";
import { redactSecrets } from "@/lib/execution/policy";
import type {
  AuditChainAnchorDto,
  ExecutionAuditEventInput,
  ExecutionAuditRecordDto,
  ExecutionPolicyVerdict,
  ExecutionRiskClass,
} from "@/lib/execution/types";

export function isAuditSchemaMissingError(error: unknown): boolean {
  if (!error || typeof error !== "object") {
    return false;
  }
  const err = error as { code?: unknown; message?: unknown; cause?: unknown };
  if (err.code === "42P01" || err.code === "42703") {
    return true;
  }
  const message = typeof err.message === "string" ? err.message : "";
  if (
    /relation "(?:execution_audit_log|audit_chain_head|audit_chain_anchor)" does not exist/i.test(
      message,
    )
  ) {
    return true;
  }
  if (err.cause && err.cause !== error) {
    return isAuditSchemaMissingError(err.cause);
  }
  return false;
}

function toAuditDto(row: ExecutionAuditLog): ExecutionAuditRecordDto {
  return {
    eventId: row.eventId,
    chainSeq: Number(row.chainSeq),
    eventTime: row.eventTime.toISOString(),
    observedTime: row.observedTime.toISOString(),
    runId: row.runId ?? null,
    traceId: row.traceId ?? null,
    spanId: row.spanId ?? null,
    parentId: row.parentId ?? null,
    eventName: row.eventName,
    schemaVersion: row.schemaVersion,
    nonce: row.nonce,
    tenantId: row.tenantId,
    workspaceId: row.workspaceId ?? null,
    actorType: row.actorType,
    actorId: row.actorId,
    agentId: row.agentId ?? null,
    agentVersion: row.agentVersion ?? null,
    activeRole: row.activeRole ?? null,
    credentialId: row.credentialId ?? null,
    scopes: Array.isArray(row.scopes) ? row.scopes : [],
    policyId: row.policyId,
    policyVersion: row.policyVersion,
    verdict: row.verdict,
    riskClass: row.riskClass,
    approvalId: row.approvalId ?? null,
    approverId: row.approverId ?? null,
    approvalExpiry: row.approvalExpiry ? row.approvalExpiry.toISOString() : null,
    actionDigest: row.actionDigest,
    provider: row.provider,
    isolationClass: row.isolationClass,
    imageDigest: row.imageDigest ?? null,
    repoCommit: row.repoCommit ?? null,
    networkPolicyVersion: row.networkPolicyVersion ?? null,
    requestPayloadHash: row.requestPayloadHash ?? null,
    retrievalDocIds: Array.isArray(row.retrievalDocIds)
      ? row.retrievalDocIds
      : [],
    toolOrCmd: row.toolOrCmd,
    target: row.target ?? null,
    sanitizedArgsRef: row.sanitizedArgsRef ?? null,
    exitCode: row.exitCode ?? null,
    durationMs: row.durationMs ?? null,
    affectedResources: Array.isArray(row.affectedResources)
      ? row.affectedResources
      : [],
    beforeAfterDigests: row.beforeAfterDigests ?? null,
    producedArtifactVersions: Array.isArray(row.producedArtifactVersions)
      ? row.producedArtifactVersions
      : [],
    errorClass: row.errorClass ?? null,
    status: row.status,
    terminationReason: row.terminationReason ?? null,
    credentialRevoked: row.credentialRevoked,
    sandboxDeleted: row.sandboxDeleted,
    prevEventHash: row.prevEventHash,
    eventHash: row.eventHash,
  };
}

function toAnchorDto(row: AuditChainAnchor): AuditChainAnchorDto {
  return {
    id: row.id,
    tenantId: row.tenantId,
    headSeq: Number(row.headSeq),
    headEventHash: row.headEventHash,
    anchorTarget: row.anchorTarget,
    anchorReceipt: row.anchorReceipt,
    anchoredAt: row.anchoredAt.toISOString(),
  };
}

/**
 * Appends a redacted execution audit receipt. The PostgreSQL BEFORE INSERT
 * trigger (`assign_execution_audit_chain`) atomically locks `audit_chain_head`,
 * assigns monotonic `chain_seq`, links `prev_event_hash`, and computes the
 * canonical SHA-256 `event_hash`.
 */
export async function appendExecutionAuditEvent(
  input: ExecutionAuditEventInput,
): Promise<ExecutionAuditRecordDto> {
  const eventId = input.eventId ?? generateTimeSortableEventId();
  const nonce = input.nonce ?? randomBytes(16).toString("hex");
  const redactedCmd = redactSecrets(input.toolOrCmd).slice(0, 2_000);
  const redactedTarget = input.target
    ? redactSecrets(input.target).slice(0, 500)
    : null;
  const redactedArgs = input.sanitizedArgsRef
    ? redactSecrets(input.sanitizedArgsRef).slice(0, 1_000)
    : null;

  const [inserted] = await db
    .insert(executionAuditLog)
    .values({
      eventId,
      // Trigger overwrites chainSeq, prevEventHash, eventHash atomically.
      chainSeq: 0,
      ...(input.eventTime ? { eventTime: input.eventTime } : {}),
      runId: input.runId ?? null,
      traceId: input.traceId ?? null,
      spanId: input.spanId ?? null,
      parentId: input.parentId ?? null,
      eventName: input.eventName,
      schemaVersion: 1,
      nonce,
      tenantId: input.tenantId,
      workspaceId: input.workspaceId ?? null,
      actorType: input.actorType,
      actorId: input.actorId,
      agentId: input.agentId ?? null,
      agentVersion: input.agentVersion ?? null,
      activeRole: input.activeRole ?? null,
      credentialId: input.credentialId ?? null,
      scopes: input.scopes ? [...input.scopes] : [],
      policyId: input.policyId,
      policyVersion: input.policyVersion,
      verdict: input.verdict,
      riskClass: input.riskClass,
      approvalId: input.approvalId ?? null,
      approverId: input.approverId ?? null,
      approvalExpiry: input.approvalExpiry ?? null,
      actionDigest: input.actionDigest,
      provider: input.provider,
      isolationClass: input.isolationClass,
      imageDigest: input.imageDigest ?? null,
      repoCommit: input.repoCommit ?? null,
      networkPolicyVersion: input.networkPolicyVersion ?? null,
      requestPayloadHash: input.requestPayloadHash ?? null,
      retrievalDocIds: input.retrievalDocIds ? [...input.retrievalDocIds] : [],
      toolOrCmd: redactedCmd,
      target: redactedTarget,
      sanitizedArgsRef: redactedArgs,
      exitCode: input.exitCode ?? null,
      durationMs: input.durationMs ?? null,
      affectedResources: input.affectedResources
        ? [...input.affectedResources]
        : [],
      beforeAfterDigests: input.beforeAfterDigests
        ? { ...input.beforeAfterDigests }
        : null,
      producedArtifactVersions: input.producedArtifactVersions
        ? [...input.producedArtifactVersions]
        : [],
      errorClass: input.errorClass ?? null,
      status: input.status,
      terminationReason: input.terminationReason ?? null,
      credentialRevoked: input.credentialRevoked ?? "unknown",
      sandboxDeleted: input.sandboxDeleted ?? "unknown",
      prevEventHash: GENESIS_CHAIN_HASH,
      eventHash: GENESIS_CHAIN_HASH,
    })
    .returning();

  if (!inserted) {
    throw new Error("Failed to append execution audit event.");
  }

  const dto = toAuditDto(inserted);

  // Immediately anchor high-risk, deploy, or denied receipts outside the log table.
  if (
    dto.verdict === "deny" ||
    dto.riskClass === "deploy" ||
    dto.riskClass === "destructive"
  ) {
    await recordAuditChainAnchor(dto.tenantId, {
      headSeq: dto.chainSeq,
      headEventHash: dto.eventHash,
      anchorTarget: "internal-checkpoint",
      anchorReceipt: {
        reason: dto.verdict === "deny" ? "policy_deny" : dto.riskClass,
        eventId: dto.eventId,
        rfc3161Deferred: true,
      },
    }).catch((err) => {
      console.warn("Failed to record automatic audit chain anchor:", err);
    });
  }

  return dto;
}

export async function recordAuditChainAnchor(
  tenantId: string,
  input: {
    readonly headSeq: number;
    readonly headEventHash: string;
    readonly anchorTarget: string;
    readonly anchorReceipt: Readonly<Record<string, unknown>>;
  },
): Promise<AuditChainAnchorDto> {
  const [row] = await db
    .insert(auditChainAnchor)
    .values({
      id: randomUUID(),
      tenantId,
      headSeq: input.headSeq,
      headEventHash: input.headEventHash,
      anchorTarget: input.anchorTarget,
      anchorReceipt: { ...input.anchorReceipt },
    })
    .returning();

  if (!row) {
    throw new Error("Failed to record audit chain anchor.");
  }

  return toAnchorDto(row);
}

export async function getLatestAuditAnchor(
  tenantId: string,
): Promise<AuditChainAnchorDto | null> {
  const [row] = await db
    .select()
    .from(auditChainAnchor)
    .where(eq(auditChainAnchor.tenantId, tenantId))
    .orderBy(desc(auditChainAnchor.headSeq), desc(auditChainAnchor.anchoredAt))
    .limit(1);

  return row ? toAnchorDto(row) : null;
}

export async function listExecutionAuditEvents(
  tenantId: string,
  filters?: {
    readonly workspaceId?: string;
    readonly provider?: string;
    readonly riskClass?: ExecutionRiskClass;
    readonly verdict?: ExecutionPolicyVerdict;
    readonly limit?: number;
  },
): Promise<ExecutionAuditRecordDto[]> {
  const conditions = [eq(executionAuditLog.tenantId, tenantId)];
  if (filters?.workspaceId) {
    conditions.push(eq(executionAuditLog.workspaceId, filters.workspaceId));
  }
  if (filters?.provider) {
    conditions.push(eq(executionAuditLog.provider, filters.provider));
  }
  if (filters?.riskClass) {
    conditions.push(eq(executionAuditLog.riskClass, filters.riskClass));
  }
  if (filters?.verdict) {
    conditions.push(eq(executionAuditLog.verdict, filters.verdict));
  }

  const limit = Math.min(Math.max(1, filters?.limit ?? 50), 200);
  const rows = await db
    .select()
    .from(executionAuditLog)
    .where(and(...conditions))
    .orderBy(desc(executionAuditLog.chainSeq))
    .limit(limit);

  return rows.map(toAuditDto);
}

export async function verifyTenantAuditChain(
  tenantId: string,
): Promise<{
  readonly verification: AuditChainVerificationResult;
  readonly latestAnchor: AuditChainAnchorDto | null;
}> {
  const rows = await db
    .select()
    .from(executionAuditLog)
    .where(eq(executionAuditLog.tenantId, tenantId))
    .orderBy(asc(executionAuditLog.chainSeq));

  const latestAnchor = await getLatestAuditAnchor(tenantId);
  const verification = verifyAuditHashChain(
    rows.map((row) => ({
      chainSeq: Number(row.chainSeq),
      eventId: row.eventId,
      eventTime: row.eventTime,
      tenantId: row.tenantId,
      actorType: row.actorType,
      actorId: row.actorId,
      eventName: row.eventName,
      verdict: row.verdict,
      riskClass: row.riskClass,
      actionDigest: row.actionDigest,
      provider: row.provider,
      isolationClass: row.isolationClass,
      toolOrCmd: row.toolOrCmd,
      status: row.status,
      prevEventHash: row.prevEventHash,
      eventHash: row.eventHash,
    })),
    {
      anchor: latestAnchor
        ? {
            headSeq: latestAnchor.headSeq,
            headEventHash: latestAnchor.headEventHash,
          }
        : null,
    },
  );

  return { verification, latestAnchor };
}
