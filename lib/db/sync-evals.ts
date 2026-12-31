import { randomUUID } from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import { db } from "@/lib/db/client";
import {
  agentEvalRun,
  syncEventDedupe,
  syncSubscription,
  syncWatermark,
  workspaceArtifact,
  type AgentEvalRun,
  type SyncSubscription,
  type SyncWatermark,
} from "@/lib/db/schema";
import {
  DEFAULT_BOARD_FIELD_OWNERSHIP,
  reconcileWatermarkDelta,
  type FieldOwnershipPolicy,
  type SyncEvent,
  type SyncExternalSystem,
} from "@/lib/sync/bidirectional";
import { runWorkspaceResearchBenchmark } from "@/evals/workspace-research-benchmark";

export type SyncSubscriptionDto = {
  readonly id: string;
  readonly userId: string;
  readonly workspaceId: string | null;
  readonly artifactId: string;
  readonly externalSystem: SyncExternalSystem;
  readonly externalScope: string;
  readonly fieldOwnership: FieldOwnershipPolicy;
  readonly enabled: boolean;
  readonly watermark: {
    readonly cursorToken: string | null;
    readonly lastSyncedAt: string | null;
    readonly lastStatus: string;
    readonly lastError: string | null;
  } | null;
  readonly createdAt: string;
  readonly updatedAt: string;
};

export type AgentEvalRunDto = {
  readonly id: string;
  readonly userId: string;
  readonly workspaceId: string | null;
  readonly suiteName: string;
  readonly topology: "single" | "parallel_subagents";
  readonly modelBreakdown: Record<string, unknown>;
  readonly qualityScore: number;
  readonly firstPassSuccessRate: number;
  readonly manualInterventionRate: number;
  readonly totalCostUsd: number;
  readonly durationMs: number;
  readonly graduated: boolean;
  readonly createdAt: string;
};

export function isSyncEvalsSchemaMissingError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const err = error as { code?: unknown; message?: unknown; cause?: unknown };
  if (err.code === "42P01" || err.code === "42703") return true;
  const message = typeof err.message === "string" ? err.message : "";
  if (
    /relation "(?:sync_subscription|sync_watermark|sync_event_dedupe|agent_eval_run)" does not exist/i.test(
      message,
    )
  ) {
    return true;
  }
  if (err.cause && err.cause !== error) {
    return isSyncEvalsSchemaMissingError(err.cause);
  }
  return false;
}

function toSubDto(
  row: SyncSubscription,
  watermark?: SyncWatermark | null,
): SyncSubscriptionDto {
  return {
    id: row.id,
    userId: row.userId,
    workspaceId: row.workspaceId ?? null,
    artifactId: row.artifactId,
    externalSystem: row.externalSystem,
    externalScope: row.externalScope,
    fieldOwnership: row.fieldOwnership ?? DEFAULT_BOARD_FIELD_OWNERSHIP,
    enabled: Boolean(row.enabled),
    watermark: watermark
      ? {
          cursorToken: watermark.cursorToken ?? null,
          lastSyncedAt: watermark.lastSyncedAt
            ? watermark.lastSyncedAt.toISOString()
            : null,
          lastStatus: watermark.lastStatus,
          lastError: watermark.lastError ?? null,
        }
      : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toEvalDto(row: AgentEvalRun): AgentEvalRunDto {
  return {
    id: row.id,
    userId: row.userId,
    workspaceId: row.workspaceId ?? null,
    suiteName: row.suiteName,
    topology: row.topology,
    modelBreakdown: row.modelBreakdown ?? {},
    qualityScore: Number(row.qualityScore),
    firstPassSuccessRate: Number(row.firstPassSuccessRate),
    manualInterventionRate: Number(row.manualInterventionRate),
    totalCostUsd: Number(row.totalCostUsd),
    durationMs: row.durationMs,
    graduated: Boolean(row.graduated),
    createdAt: row.createdAt.toISOString(),
  };
}

export async function listSyncSubscriptions(
  userId: string,
): Promise<SyncSubscriptionDto[]> {
  const subs = await db
    .select()
    .from(syncSubscription)
    .where(eq(syncSubscription.userId, userId))
    .orderBy(desc(syncSubscription.updatedAt));

  if (subs.length === 0) return [];

  const watermarks = await db.select().from(syncWatermark);
  const wmBySub = new Map(watermarks.map((w) => [w.subscriptionId, w]));
  return subs.map((s) => toSubDto(s, wmBySub.get(s.id) ?? null));
}

export async function createSyncSubscription(
  userId: string,
  input: {
    readonly workspaceId?: string | null;
    readonly artifactId: string;
    readonly externalSystem: SyncExternalSystem;
    readonly externalScope: string;
    readonly fieldOwnership?: FieldOwnershipPolicy;
  },
): Promise<SyncSubscriptionDto> {
  const [artifact] = await db
    .select({ id: workspaceArtifact.id, kind: workspaceArtifact.kind })
    .from(workspaceArtifact)
    .where(
      and(
        eq(workspaceArtifact.id, input.artifactId),
        eq(workspaceArtifact.userId, userId),
      ),
    )
    .limit(1);

  if (!artifact) throw new Error("Board artifact not found.");
  if (artifact.kind !== "board") {
    throw new Error(
      "Bidirectional sync is restricted strictly to 'board' artifacts; use one-way publish for documents, sheets, and slides.",
    );
  }

  const id = randomUUID();
  const [created] = await db
    .insert(syncSubscription)
    .values({
      id,
      userId,
      workspaceId: input.workspaceId ?? null,
      artifactId: artifact.id,
      externalSystem: input.externalSystem,
      externalScope: input.externalScope.trim(),
      fieldOwnership: input.fieldOwnership ?? DEFAULT_BOARD_FIELD_OWNERSHIP,
      enabled: true,
    })
    .returning();

  const [wm] = await db
    .insert(syncWatermark)
    .values({
      subscriptionId: id,
      cursorToken: null,
      lastStatus: "idle",
    })
    .returning();

  return toSubDto(created, wm);
}

export async function toggleSyncSubscription(
  userId: string,
  subscriptionId: string,
  enabled: boolean,
): Promise<SyncSubscriptionDto> {
  const [updated] = await db
    .update(syncSubscription)
    .set({ enabled, updatedAt: new Date() })
    .where(
      and(
        eq(syncSubscription.id, subscriptionId),
        eq(syncSubscription.userId, userId),
      ),
    )
    .returning();

  if (!updated) throw new Error("Sync subscription not found.");

  const [wm] = await db
    .select()
    .from(syncWatermark)
    .where(eq(syncWatermark.subscriptionId, subscriptionId))
    .limit(1);

  return toSubDto(updated, wm ?? null);
}

export async function deleteSyncSubscription(
  userId: string,
  subscriptionId: string,
): Promise<void> {
  await db
    .delete(syncSubscription)
    .where(
      and(
        eq(syncSubscription.id, subscriptionId),
        eq(syncSubscription.userId, userId),
      ),
    );
}

export async function runWatermarkSyncForSubscription(
  userId: string,
  subscriptionId: string,
  remoteEvents: readonly SyncEvent[] = [],
) {
  const [sub] = await db
    .select()
    .from(syncSubscription)
    .where(
      and(
        eq(syncSubscription.id, subscriptionId),
        eq(syncSubscription.userId, userId),
      ),
    )
    .limit(1);

  if (!sub) throw new Error("Sync subscription not found.");

  const [wm] = await db
    .select()
    .from(syncWatermark)
    .where(eq(syncWatermark.subscriptionId, subscriptionId))
    .limit(1);

  const dedupeRows = await db
    .select({
      eventId: syncEventDedupe.eventId,
      correlationId: syncEventDedupe.correlationId,
    })
    .from(syncEventDedupe)
    .where(eq(syncEventDedupe.subscriptionId, subscriptionId));

  const processedEventIds = new Set(dedupeRows.map((d) => d.eventId));
  const seenCorrelationIds = new Set(
    dedupeRows
      .map((d) => d.correlationId)
      .filter((c): c is string => Boolean(c)),
  );

  const delta = reconcileWatermarkDelta({
    subscriptionId,
    cursorToken: wm?.cursorToken ?? null,
    remoteEvents,
    processedEventIds,
    seenCorrelationIds,
    entitiesByExternalId: new Map(),
    ownership: sub.fieldOwnership ?? DEFAULT_BOARD_FIELD_OWNERSHIP,
  });

  for (const event of remoteEvents) {
    if (
      !processedEventIds.has(event.eventId) &&
      delta.processedEventIds.has(event.eventId)
    ) {
      await db
        .insert(syncEventDedupe)
        .values({
          eventId: event.eventId,
          subscriptionId,
          payloadHash: event.sourceVersion.toString(),
          correlationId: event.correlationId ?? null,
          origin: event.origin,
        })
        .onConflictDoNothing();
    }
  }

  await db
    .insert(syncWatermark)
    .values({
      subscriptionId,
      cursorToken: delta.nextCursorToken,
      lastSyncedAt: new Date(),
      lastStatus:
        delta.conflicts.length > 0 ? "conflicts_pending" : "ok",
      lastError: null,
    })
    .onConflictDoUpdate({
      target: syncWatermark.subscriptionId,
      set: {
        cursorToken: delta.nextCursorToken,
        lastSyncedAt: new Date(),
        lastStatus:
          delta.conflicts.length > 0 ? "conflicts_pending" : "ok",
        lastError: null,
      },
    });

  return {
    subscriptionId,
    upsertedCount: delta.upsertedCount,
    skippedDuplicates: delta.skippedDuplicates,
    echoFiltered: delta.echoFiltered,
    conflictCount: delta.conflicts.length,
    nextCursorToken: delta.nextCursorToken,
  };
}

export async function listAgentEvalRuns(
  userId: string,
  limit = 20,
): Promise<AgentEvalRunDto[]> {
  const rows = await db
    .select()
    .from(agentEvalRun)
    .where(eq(agentEvalRun.userId, userId))
    .orderBy(desc(agentEvalRun.createdAt))
    .limit(Math.min(50, Math.max(1, limit)));

  return rows.map(toEvalDto);
}

export async function runAndRecordResearchBenchmark(
  userId: string,
  workspaceId?: string | null,
) {
  const bench = runWorkspaceResearchBenchmark();

  const [singleRow] = await db
    .insert(agentEvalRun)
    .values({
      id: randomUUID(),
      userId,
      workspaceId: workspaceId ?? null,
      suiteName: bench.suiteName,
      topology: "single",
      modelBreakdown: bench.singleBaseline.modelBreakdown as unknown as Record<string, unknown>,
      qualityScore: bench.singleBaseline.qualityScore.toFixed(4),
      firstPassSuccessRate: bench.singleBaseline.firstPassSuccessRate.toFixed(4),
      manualInterventionRate: bench.singleBaseline.manualInterventionRate.toFixed(4),
      totalCostUsd: bench.singleBaseline.totalCostUsd.toFixed(6),
      durationMs: bench.singleBaseline.totalDurationMs,
      graduated: false,
    })
    .returning();

  const [multiRow] = await db
    .insert(agentEvalRun)
    .values({
      id: randomUUID(),
      userId,
      workspaceId: workspaceId ?? null,
      suiteName: bench.suiteName,
      topology: "parallel_subagents",
      modelBreakdown: bench.multiAgentCandidate.modelBreakdown as unknown as Record<string, unknown>,
      qualityScore: bench.multiAgentCandidate.qualityScore.toFixed(4),
      firstPassSuccessRate: bench.multiAgentCandidate.firstPassSuccessRate.toFixed(4),
      manualInterventionRate: bench.multiAgentCandidate.manualInterventionRate.toFixed(4),
      totalCostUsd: bench.multiAgentCandidate.totalCostUsd.toFixed(6),
      durationMs: bench.multiAgentCandidate.totalDurationMs,
      graduated: bench.graduation.graduated,
    })
    .returning();

  return {
    runs: [toEvalDto(multiRow), toEvalDto(singleRow)],
    graduation: bench.graduation,
  };
}
