import { createHash } from "node:crypto";
import { canonicalizeJson } from "../canvas/lineage.ts";

export const SYNC_EXTERNAL_SYSTEMS = ["linear", "github"] as const;
export type SyncExternalSystem = (typeof SYNC_EXTERNAL_SYSTEMS)[number];

export type FieldOwner = "external" | "local" | "human_review";
export type FieldOwnershipPolicy = Readonly<Record<string, FieldOwner>>;

export const DEFAULT_BOARD_FIELD_OWNERSHIP: FieldOwnershipPolicy = {
  status: "external",
  owner: "external",
  priority: "external",
  title: "human_review",
  description: "human_review",
  synthesis_notes: "local",
  linked_artifact_ids: "local",
};

export type SyncEvent = {
  readonly eventId: string;
  readonly subscriptionId: string;
  readonly externalEntityId: string;
  readonly sourceVersion: string | number;
  readonly origin: "local" | "external";
  readonly actorId: string;
  readonly correlationId?: string | null;
  readonly cursorToken: string;
  readonly fields: Readonly<Record<string, unknown>>;
  readonly occurredAt: string;
};

export type SyncEchoFilterResult = {
  readonly accept: boolean;
  readonly reason:
    | "accepted"
    | "self_actor_echo"
    | "duplicate_event_id"
    | "duplicate_correlation_id"
    | "identical_payload_hash";
  readonly payloadHash: string;
};

export function computeSyncPayloadHash(
  payload: Readonly<Record<string, unknown>>,
): string {
  return createHash("sha256")
    .update(canonicalizeJson(payload))
    .digest("hex");
}

export function computeSyncIdempotencyKey(input: {
  readonly subscriptionId: string;
  readonly externalEntityId: string;
  readonly sourceVersion: string | number;
}): string {
  return `sync_${createHash("sha256")
    .update(
      `${input.subscriptionId.trim()}|${input.externalEntityId.trim()}|${String(input.sourceVersion).trim()}`,
    )
    .digest("hex")
    .slice(0, 32)}`;
}

/**
 * Ingestion-layer echo filter preventing "vampire record" infinite loops in
 * bidirectional task/issue sync.
 */
export function evaluateSyncEchoFilter(input: {
  readonly event: SyncEvent;
  readonly seenEventIds: ReadonlySet<string>;
  readonly seenCorrelationIds: ReadonlySet<string>;
  readonly lastPayloadHashByEntity: ReadonlyMap<string, string>;
  readonly localActorIds: ReadonlySet<string>;
}): SyncEchoFilterResult {
  const { event } = input;
  const payloadHash = computeSyncPayloadHash(event.fields);

  if (
    event.origin === "external" &&
    input.localActorIds.has(event.actorId)
  ) {
    return { accept: false, reason: "self_actor_echo", payloadHash };
  }

  if (input.seenEventIds.has(event.eventId)) {
    return { accept: false, reason: "duplicate_event_id", payloadHash };
  }

  if (
    event.correlationId &&
    input.seenCorrelationIds.has(event.correlationId)
  ) {
    return { accept: false, reason: "duplicate_correlation_id", payloadHash };
  }

  const prevHash = input.lastPayloadHashByEntity.get(event.externalEntityId);
  if (prevHash && prevHash === payloadHash) {
    return { accept: false, reason: "identical_payload_hash", payloadHash };
  }

  return { accept: true, reason: "accepted", payloadHash };
}

export type FieldConflict = {
  readonly field: string;
  readonly localValue: unknown;
  readonly externalValue: unknown;
  readonly resolution: "external" | "local" | "human_review";
};

export function resolveConcurrentFieldConflicts(input: {
  readonly base: Readonly<Record<string, unknown>>;
  readonly local: Readonly<Record<string, unknown>>;
  readonly external: Readonly<Record<string, unknown>>;
  readonly ownership?: FieldOwnershipPolicy;
}): {
  readonly merged: Record<string, unknown>;
  readonly autoResolved: FieldConflict[];
  readonly ambiguousConflicts: FieldConflict[];
} {
  const ownership = input.ownership ?? DEFAULT_BOARD_FIELD_OWNERSHIP;
  const keys = new Set([
    ...Object.keys(input.base),
    ...Object.keys(input.local),
    ...Object.keys(input.external),
  ]);

  const merged: Record<string, unknown> = {};
  const autoResolved: FieldConflict[] = [];
  const ambiguousConflicts: FieldConflict[] = [];

  for (const field of keys) {
    const baseVal = input.base[field];
    const localVal = input.local[field];
    const extVal = input.external[field];

    const baseJson = canonicalizeJson(baseVal ?? null);
    const localJson = canonicalizeJson(localVal ?? null);
    const extJson = canonicalizeJson(extVal ?? null);

    const localChanged = localJson !== baseJson;
    const extChanged = extJson !== baseJson;

    if (!localChanged && !extChanged) {
      if (baseVal !== undefined) merged[field] = baseVal;
      continue;
    }
    if (localChanged && !extChanged) {
      merged[field] = localVal;
      continue;
    }
    if (!localChanged && extChanged) {
      merged[field] = extVal;
      continue;
    }
    if (localJson === extJson) {
      merged[field] = extVal;
      continue;
    }

    // Concurrent conflicting change on the same field.
    const owner: FieldOwner = ownership[field] ?? "human_review";
    if (owner === "external") {
      merged[field] = extVal;
      autoResolved.push({
        field,
        localValue: localVal,
        externalValue: extVal,
        resolution: "external",
      });
    } else if (owner === "local") {
      merged[field] = localVal;
      autoResolved.push({
        field,
        localValue: localVal,
        externalValue: extVal,
        resolution: "local",
      });
    } else {
      // Preserve local value safely while surfacing both alternates for human resolution.
      merged[field] = localVal;
      ambiguousConflicts.push({
        field,
        localValue: localVal,
        externalValue: extVal,
        resolution: "human_review",
      });
    }
  }

  return { merged, autoResolved, ambiguousConflicts };
}

export type WatermarkSyncResult = {
  readonly upsertedCount: number;
  readonly skippedDuplicates: number;
  readonly echoFiltered: number;
  readonly conflicts: readonly {
    readonly externalEntityId: string;
    readonly conflicts: readonly FieldConflict[];
  }[];
  readonly nextCursorToken: string | null;
  readonly entities: Map<string, Record<string, unknown>>;
  readonly processedEventIds: Set<string>;
  readonly idempotencyKeysApplied: Set<string>;
};

/**
 * Watermark-based delta reconciliation catching any dropped/missed webhooks
 * strictly after `cursorToken`, with echo filtering and deterministic
 * idempotency keys.
 */
export function reconcileWatermarkDelta(input: {
  readonly subscriptionId: string;
  readonly cursorToken: string | null;
  readonly remoteEvents: readonly SyncEvent[];
  readonly processedEventIds: ReadonlySet<string>;
  readonly seenCorrelationIds?: ReadonlySet<string>;
  readonly localActorIds?: ReadonlySet<string>;
  readonly entitiesByExternalId: ReadonlyMap<string, Record<string, unknown>>;
  readonly ownership?: FieldOwnershipPolicy;
}): WatermarkSyncResult {
  const entities = new Map<string, Record<string, unknown>>();
  for (const [id, data] of input.entitiesByExternalId.entries()) {
    entities.set(id, { ...data });
  }
  const processedEventIds = new Set<string>(input.processedEventIds);
  const seenCorrelationIds = new Set<string>(input.seenCorrelationIds ?? []);
  const localActorIds = input.localActorIds ?? new Set<string>(["eve-sync-bot"]);
  const lastPayloadHashByEntity = new Map<string, string>();
  const idempotencyKeysApplied = new Set<string>();
  const conflicts: Array<{
    externalEntityId: string;
    conflicts: readonly FieldConflict[];
  }> = [];

  for (const [id, data] of entities.entries()) {
    lastPayloadHashByEntity.set(id, computeSyncPayloadHash(data));
  }

  let upsertedCount = 0;
  let skippedDuplicates = 0;
  let echoFiltered = 0;
  let nextCursorToken = input.cursorToken;

  const sorted = [...input.remoteEvents].sort((a, b) =>
    a.cursorToken.localeCompare(b.cursorToken, undefined, { numeric: true }),
  );

  for (const event of sorted) {
    if (
      input.cursorToken !== null &&
      event.cursorToken.localeCompare(input.cursorToken, undefined, {
        numeric: true,
      }) <= 0
    ) {
      continue;
    }

    const filter = evaluateSyncEchoFilter({
      event,
      seenEventIds: processedEventIds,
      seenCorrelationIds,
      lastPayloadHashByEntity,
      localActorIds,
    });

    if (!filter.accept) {
      if (filter.reason === "duplicate_event_id") {
        skippedDuplicates += 1;
      } else {
        echoFiltered += 1;
      }
      if (!nextCursorToken || event.cursorToken.localeCompare(nextCursorToken, undefined, { numeric: true }) > 0) {
        nextCursorToken = event.cursorToken;
      }
      continue;
    }

    const idemKey = computeSyncIdempotencyKey({
      subscriptionId: input.subscriptionId,
      externalEntityId: event.externalEntityId,
      sourceVersion: event.sourceVersion,
    });
    if (idempotencyKeysApplied.has(idemKey)) {
      skippedDuplicates += 1;
      continue;
    }

    const current = entities.get(event.externalEntityId) ?? {};
    const resolution = resolveConcurrentFieldConflicts({
      base: current,
      local: current,
      external: { ...current, ...event.fields },
      ownership: input.ownership,
    });

    entities.set(event.externalEntityId, resolution.merged);
    if (resolution.ambiguousConflicts.length > 0) {
      conflicts.push({
        externalEntityId: event.externalEntityId,
        conflicts: resolution.ambiguousConflicts,
      });
    }

    processedEventIds.add(event.eventId);
    if (event.correlationId) seenCorrelationIds.add(event.correlationId);
    lastPayloadHashByEntity.set(event.externalEntityId, filter.payloadHash);
    idempotencyKeysApplied.add(idemKey);
    upsertedCount += 1;

    if (
      !nextCursorToken ||
      event.cursorToken.localeCompare(nextCursorToken, undefined, {
        numeric: true,
      }) > 0
    ) {
      nextCursorToken = event.cursorToken;
    }
  }

  return {
    upsertedCount,
    skippedDuplicates,
    echoFiltered,
    conflicts,
    nextCursorToken,
    entities,
    processedEventIds,
    idempotencyKeysApplied,
  };
}
