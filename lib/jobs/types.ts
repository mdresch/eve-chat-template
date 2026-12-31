import { createHash } from "node:crypto";
import type { SystemActivityState } from "../chat/activity-state.ts";
import type { ContainmentState, IsolationClass } from "../execution/types.ts";
import { ISOLATION_CLASSES } from "../execution/types.ts";

export const WORKSPACE_JOB_KINDS = [
  "agent_run",
  "schedule",
  "pipeline",
  "sandbox_task",
  "publish",
] as const;
export type WorkspaceJobKind = (typeof WORKSPACE_JOB_KINDS)[number];

export const WORKSPACE_JOB_STATUSES = [
  "queued",
  "running",
  "waiting_approval",
  "succeeded",
  "failed",
  "cancelled",
] as const;
export type WorkspaceJobStatus = (typeof WORKSPACE_JOB_STATUSES)[number];

export const JOB_FAILURE_CLASSES = [
  "transient_retry",
  "permanent_non_retriable",
] as const;
export type JobFailureClass = (typeof JOB_FAILURE_CLASSES)[number];

export const JOB_APPROVAL_GATES = [
  "external_write",
  "publish",
  "destructive_sandbox",
] as const;
export type JobApprovalGate = (typeof JOB_APPROVAL_GATES)[number];

export type JobRunContract = {
  readonly workspaceScope: string | null;
  readonly allowedConnections: readonly string[];
  readonly isolationClass: IsolationClass;
  readonly maxTokens: number;
  readonly maxCostUsd: number;
  readonly maxIterations: number;
  readonly approvalGates: readonly JobApprovalGate[];
};

export type JobPendingApproval = {
  readonly approvalId: string;
  readonly actionDigest: string;
  readonly targetSystem: string;
  readonly toolOrAction: string;
  readonly sanitizedArgs: Readonly<Record<string, unknown>>;
  readonly diffPreview?: string | null;
  readonly consequencesSummary: string;
  readonly requestedAt: string;
};

export type JobCheckpointStep = {
  readonly stepKey: string;
  readonly label: string;
  readonly kind: "llm" | "external_write" | "sandbox" | "internal";
  readonly status: "completed" | "failed";
  readonly idempotencyKey?: string;
  readonly output?: unknown;
  readonly tokensBilled: number;
  readonly costUsd: number;
  readonly error?: string;
  readonly completedAt: string;
};

export type JobTokenUsageByModel = Readonly<
  Record<
    string,
    {
      readonly promptTokens: number;
      readonly completionTokens: number;
      readonly reasoningTokens: number;
      readonly embeddingTokens?: number;
      readonly costUsd?: number;
    }
  >
>;

export type WorkspaceJobDto = {
  readonly id: string;
  readonly userId: string;
  readonly workspaceId: string | null;
  readonly chatId: string | null;
  readonly eveSessionId: string | null;
  readonly workflowRunId: string | null;
  readonly kind: WorkspaceJobKind;
  readonly title: string;
  readonly status: WorkspaceJobStatus;
  readonly runContract: JobRunContract;
  readonly progressCurrent: number;
  readonly progressTotal: number;
  readonly failureClass: JobFailureClass | null;
  readonly idempotencyKey: string | null;
  readonly costUsdEstimated: number;
  readonly tokenUsage: JobTokenUsageByModel | null;
  readonly pendingApproval: JobPendingApproval | null;
  readonly checkpoints: readonly JobCheckpointStep[];
  readonly outputArtifactIds: readonly string[];
  readonly credentialRevoked: ContainmentState | null;
  readonly sandboxDeleted: ContainmentState | null;
  readonly cronExpression: string | null;
  readonly nextRunAt: string | null;
  readonly lastRunAt: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
};

export type ExternalPublishRecordDto = {
  readonly id: string;
  readonly userId: string;
  readonly workspaceId: string | null;
  readonly artifactId: string;
  readonly versionId: string | null;
  readonly jobId: string | null;
  readonly targetSystem: string;
  readonly idempotencyKey: string;
  readonly externalUrl: string | null;
  readonly externalId: string | null;
  readonly status: "pending" | "published" | "failed";
  readonly lineageEdgeId: string | null;
  readonly openlineageEvent: Readonly<Record<string, unknown>> | null;
  readonly createdAt: string;
  readonly updatedAt: string;
};

export type JobContainmentReport = {
  readonly credentialRevoked: ContainmentState;
  readonly sandboxDeleted: ContainmentState;
  readonly fullyContained: boolean;
  readonly alertRequired: boolean;
  readonly alertMessage: string | null;
};

const VALID_ISOLATION_SET = new Set<string>(ISOLATION_CLASSES);
const VALID_GATE_SET = new Set<string>(JOB_APPROVAL_GATES);

export function validateRunContract(
  input: Partial<JobRunContract>,
): { readonly ok: true; readonly contract: JobRunContract } | { readonly ok: false; readonly error: string } {
  const isolationClass = input.isolationClass ?? "untrusted_linux";
  if (!VALID_ISOLATION_SET.has(isolationClass)) {
    return { ok: false, error: `Invalid isolationClass "${isolationClass}".` };
  }

  const maxTokens = Number(input.maxTokens ?? 50_000);
  if (!Number.isFinite(maxTokens) || maxTokens <= 0 || maxTokens > 5_000_000) {
    return { ok: false, error: "maxTokens must be between 1 and 5,000,000." };
  }

  const maxCostUsd = Number(input.maxCostUsd ?? 2.0);
  if (!Number.isFinite(maxCostUsd) || maxCostUsd <= 0 || maxCostUsd > 500) {
    return { ok: false, error: "maxCostUsd must be between 0.01 and 500." };
  }

  const maxIterations = Math.floor(Number(input.maxIterations ?? 10));
  if (!Number.isFinite(maxIterations) || maxIterations <= 0 || maxIterations > 200) {
    return { ok: false, error: "maxIterations must be between 1 and 200." };
  }

  const gates = (input.approvalGates ?? ["external_write", "publish"]).filter((g) =>
    VALID_GATE_SET.has(g),
  ) as JobApprovalGate[];

  const allowedConnections = [
    ...new Set(
      (input.allowedConnections ?? [])
        .map((c) => c.trim().toLowerCase())
        .filter(Boolean),
    ),
  ];

  return {
    ok: true,
    contract: {
      workspaceScope: input.workspaceScope?.trim() || null,
      allowedConnections,
      isolationClass: isolationClass as IsolationClass,
      maxTokens: Math.floor(maxTokens),
      maxCostUsd: Number(maxCostUsd.toFixed(6)),
      maxIterations,
      approvalGates: [...new Set(gates)],
    },
  };
}

export function mapJobStatusToActivityState(
  status: WorkspaceJobStatus,
  failureClass?: JobFailureClass | null,
): SystemActivityState {
  switch (status) {
    case "queued":
      return "thinking";
    case "running":
      return "executing_tool";
    case "waiting_approval":
      return "waiting_approval";
    case "failed":
      return failureClass === "transient_retry" ? "recovering_error" : "recovering_error";
    case "succeeded":
    case "cancelled":
      return "finished";
  }
}

export function computeDeterministicIdempotencyKey(input: {
  readonly tenantId: string;
  readonly jobId: string;
  readonly stepKey: string;
  readonly targetSystem: string;
  readonly actionDigest: string;
}): string {
  const payload = [
    input.tenantId.trim(),
    input.jobId.trim(),
    input.stepKey.trim(),
    input.targetSystem.trim().toLowerCase(),
    input.actionDigest.trim().toLowerCase(),
  ].join("|");
  return `idem_${createHash("sha256").update(payload).digest("hex").slice(0, 32)}`;
}

function parseCronField(
  field: string,
  min: number,
  max: number,
): number[] | null {
  const trimmed = field.trim();
  if (!trimmed) return null;
  const values = new Set<number>();

  for (const part of trimmed.split(",")) {
    const token = part.trim();
    if (!token) return null;

    if (token === "*") {
      for (let v = min; v <= max; v += 1) values.add(v);
      continue;
    }

    const stepMatch = token.match(/^(\*|\d+(?:-\d+)?)\/(\d+)$/);
    if (stepMatch) {
      const step = Number.parseInt(stepMatch[2]!, 10);
      if (!Number.isInteger(step) || step <= 0 || step > max - min + 1) {
        return null;
      }
      let start = min;
      let end = max;
      if (stepMatch[1] !== "*") {
        const range = stepMatch[1]!.split("-");
        start = Number.parseInt(range[0]!, 10);
        end = range[1] !== undefined ? Number.parseInt(range[1], 10) : max;
        if (
          !Number.isInteger(start) ||
          !Number.isInteger(end) ||
          start < min ||
          end > max ||
          start > end
        ) {
          return null;
        }
      }
      for (let v = start; v <= end; v += step) values.add(v);
      continue;
    }

    const rangeMatch = token.match(/^(\d+)-(\d+)$/);
    if (rangeMatch) {
      const start = Number.parseInt(rangeMatch[1]!, 10);
      const end = Number.parseInt(rangeMatch[2]!, 10);
      if (
        !Number.isInteger(start) ||
        !Number.isInteger(end) ||
        start < min ||
        end > max ||
        start > end
      ) {
        return null;
      }
      for (let v = start; v <= end; v += 1) values.add(v);
      continue;
    }

    if (/^\d+$/.test(token)) {
      const num = Number.parseInt(token, 10);
      if (num < min || num > max) return null;
      values.add(num);
      continue;
    }

    return null;
  }

  return [...values].sort((a, b) => a - b);
}

export function validateCronExpression(
  expr: string,
): { readonly ok: true; readonly normalized: string } | { readonly ok: false; readonly error: string } {
  const parts = expr.trim().split(/\s+/);
  if (parts.length !== 5) {
    return {
      ok: false,
      error: "Cron expression must have exactly 5 fields (min hour dom month dow).",
    };
  }
  const bounds: readonly [number, number][] = [
    [0, 59],
    [0, 23],
    [1, 31],
    [1, 12],
    [0, 6],
  ];
  for (let i = 0; i < 5; i += 1) {
    if (!parseCronField(parts[i]!, bounds[i]![0], bounds[i]![1])) {
      return { ok: false, error: `Invalid cron field "${parts[i]}" at position ${i + 1}.` };
    }
  }
  return { ok: true, normalized: parts.join(" ") };
}

export function computeNextCronRunAt(
  expr: string,
  fromDate: Date = new Date(),
): Date | null {
  const parts = expr.trim().split(/\s+/);
  if (parts.length !== 5) return null;
  const mins = parseCronField(parts[0]!, 0, 59);
  const hours = parseCronField(parts[1]!, 0, 23);
  const doms = parseCronField(parts[2]!, 1, 31);
  const months = parseCronField(parts[3]!, 1, 12);
  const dows = parseCronField(parts[4]!, 0, 6);
  if (!mins || !hours || !doms || !months || !dows) return null;

  const minSet = new Set(mins);
  const hourSet = new Set(hours);
  const domSet = new Set(doms);
  const monthSet = new Set(months);
  const dowSet = new Set(dows);

  const cursor = new Date(fromDate.getTime());
  cursor.setUTCSeconds(0, 0);
  cursor.setUTCMinutes(cursor.getUTCMinutes() + 1);

  // Search up to 366 days ahead in UTC.
  const limit = 366 * 24 * 60;
  for (let i = 0; i < limit; i += 1) {
    if (
      monthSet.has(cursor.getUTCMonth() + 1) &&
      domSet.has(cursor.getUTCDate()) &&
      dowSet.has(cursor.getUTCDay()) &&
      hourSet.has(cursor.getUTCHours()) &&
      minSet.has(cursor.getUTCMinutes())
    ) {
      return new Date(cursor.getTime());
    }
    cursor.setUTCMinutes(cursor.getUTCMinutes() + 1);
  }
  return null;
}

export type DurableStepDefinition = {
  readonly stepKey: string;
  readonly label: string;
  readonly kind: JobCheckpointStep["kind"];
  readonly targetSystem?: string;
  readonly actionDigest?: string;
};

export type DurableStepRunResult = {
  readonly output?: unknown;
  readonly tokensBilled?: number;
  readonly costUsd?: number;
};

/**
 * Executes a sequence of durable job steps, skipping already-completed
 * checkpoints so mid-run crashes resume without re-billing completed LLM steps
 * and external writes always reuse their deterministic idempotency key.
 */
export async function executeCheckpointedJobSteps(
  context: {
    readonly tenantId: string;
    readonly jobId: string;
  },
  steps: readonly DurableStepDefinition[],
  runner: (
    step: DurableStepDefinition,
    meta: { readonly idempotencyKey?: string },
  ) => Promise<DurableStepRunResult>,
  priorCheckpoints: readonly JobCheckpointStep[] = [],
): Promise<{
  readonly checkpoints: JobCheckpointStep[];
  readonly skippedStepKeys: string[];
  readonly newlyExecutedStepKeys: string[];
  readonly totalTokensBilled: number;
  readonly totalCostUsd: number;
}> {
  const completedByKey = new Map<string, JobCheckpointStep>();
  for (const cp of priorCheckpoints) {
    if (cp.status === "completed") {
      completedByKey.set(cp.stepKey, cp);
    }
  }

  const checkpoints: JobCheckpointStep[] = [];
  const skippedStepKeys: string[] = [];
  const newlyExecutedStepKeys: string[] = [];
  let totalTokensBilled = 0;
  let totalCostUsd = 0;

  for (const step of steps) {
    const existing = completedByKey.get(step.stepKey);
    if (existing) {
      checkpoints.push(existing);
      skippedStepKeys.push(step.stepKey);
      continue;
    }

    const idempotencyKey =
      step.kind === "external_write"
        ? computeDeterministicIdempotencyKey({
            tenantId: context.tenantId,
            jobId: context.jobId,
            stepKey: step.stepKey,
            targetSystem: step.targetSystem ?? "external",
            actionDigest: step.actionDigest ?? step.stepKey,
          })
        : undefined;

    const result = await runner(step, { idempotencyKey });
    const tokensBilled = result.tokensBilled ?? 0;
    const costUsd = result.costUsd ?? 0;
    totalTokensBilled += tokensBilled;
    totalCostUsd += costUsd;
    newlyExecutedStepKeys.push(step.stepKey);

    checkpoints.push({
      stepKey: step.stepKey,
      label: step.label,
      kind: step.kind,
      ...(idempotencyKey ? { idempotencyKey } : {}),
      status: "completed",
      output: result.output,
      tokensBilled,
      costUsd,
      completedAt: new Date().toISOString(),
    });
  }

  return {
    checkpoints,
    skippedStepKeys,
    newlyExecutedStepKeys,
    totalTokensBilled,
    totalCostUsd: Number(totalCostUsd.toFixed(6)),
  };
}

export function evaluateCancellationContainment(input: {
  readonly credentialRevoked: ContainmentState;
  readonly sandboxDeleted: ContainmentState;
}): JobContainmentReport {
  const fullyContained =
    input.credentialRevoked === "confirmed" &&
    input.sandboxDeleted === "confirmed";

  const issues: string[] = [];
  if (input.credentialRevoked === "failed" || input.credentialRevoked === "unknown") {
    issues.push(`credential_revoked=${input.credentialRevoked}`);
  }
  if (input.sandboxDeleted === "failed" || input.sandboxDeleted === "unknown") {
    issues.push(`sandbox_deleted=${input.sandboxDeleted}`);
  }

  const alertRequired = issues.length > 0;
  return {
    credentialRevoked: input.credentialRevoked,
    sandboxDeleted: input.sandboxDeleted,
    fullyContained,
    alertRequired,
    alertMessage: alertRequired
      ? `Containment incomplete: ${issues.join(", ")}. Verify token revocation and sandbox cleanup manually.`
      : null,
  };
}
