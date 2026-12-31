import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_BOARD_FIELD_OWNERSHIP,
  computeSyncIdempotencyKey,
  evaluateSyncEchoFilter,
  reconcileWatermarkDelta,
  resolveConcurrentFieldConflicts,
  type SyncEvent,
} from "../sync/bidirectional.ts";
import { evaluateMultiAgentGraduation } from "../evals/benchmark.ts";
import { runWorkspaceResearchBenchmark } from "../../evals/workspace-research-benchmark.ts";

test("1,000 simulated bidirectional sync mutations produce zero echo loops and zero duplicates", () => {
  const seenEventIds = new Set<string>();
  const seenCorrelationIds = new Set<string>();
  const lastPayloadHashByEntity = new Map<string, string>();
  const localActorIds = new Set(["eve-sync-bot"]);
  const appliedKeys = new Set<string>();

  let acceptedCount = 0;
  let rejectedEchoes = 0;

  for (let i = 1; i <= 1000; i += 1) {
    const entityId = `issue-${(i % 50) + 1}`;
    const baseEvent: SyncEvent = {
      eventId: `evt-${i}`,
      subscriptionId: "sub-linear-1",
      externalEntityId: entityId,
      sourceVersion: i,
      origin: "external",
      actorId: "linear-user-1",
      correlationId: `corr-${i}`,
      cursorToken: String(i),
      fields: { status: i % 2 === 0 ? "done" : "in_progress", seq: i },
      occurredAt: "2026-12-31T09:00:00.000Z",
    };

    const first = evaluateSyncEchoFilter({
      event: baseEvent,
      seenEventIds,
      seenCorrelationIds,
      lastPayloadHashByEntity,
      localActorIds,
    });
    assert.equal(first.accept, true);
    seenEventIds.add(baseEvent.eventId);
    seenCorrelationIds.add(baseEvent.correlationId!);
    lastPayloadHashByEntity.set(entityId, first.payloadHash);
    const key = computeSyncIdempotencyKey({
      subscriptionId: "sub-linear-1",
      externalEntityId: entityId,
      sourceVersion: i,
    });
    assert.equal(appliedKeys.has(key), false);
    appliedKeys.add(key);
    acceptedCount += 1;

    // Replay echoed webhook from our own actor, duplicate eventId, duplicate correlationId, and identical payload
    const echoes: SyncEvent[] = [
      { ...baseEvent, eventId: `echo-actor-${i}`, actorId: "eve-sync-bot", correlationId: `echo-c-${i}` },
      { ...baseEvent },
      { ...baseEvent, eventId: `echo-corr-${i}` },
      { ...baseEvent, eventId: `echo-hash-${i}`, correlationId: `echo-ch-${i}` },
    ];
    for (const echo of echoes) {
      const res = evaluateSyncEchoFilter({
        event: echo,
        seenEventIds,
        seenCorrelationIds,
        lastPayloadHashByEntity,
        localActorIds,
      });
      assert.equal(res.accept, false);
      rejectedEchoes += 1;
    }
  }

  assert.equal(acceptedCount, 1000);
  assert.equal(appliedKeys.size, 1000);
  assert.equal(rejectedEchoes, 4000);
});

test("missed-webhook recovery catches dropped events via watermark delta reconciliation", () => {
  const allRemoteEvents: SyncEvent[] = Array.from({ length: 10 }, (_, idx) => ({
    eventId: `w-evt-${idx + 1}`,
    subscriptionId: "sub-gh-1",
    externalEntityId: `gh-${(idx % 3) + 1}`,
    sourceVersion: idx + 1,
    origin: "external",
    actorId: "github-user",
    cursorToken: String(idx + 1),
    fields: { status: idx % 2 === 0 ? "open" : "closed", rev: idx + 1 },
    occurredAt: "2026-12-31T09:00:00.000Z",
  }));

  // Simulate webhook deliveries for 1..7 with events 4 and 6 dropped.
  const delivered = allRemoteEvents.slice(0, 7).filter((e) => e.eventId !== "w-evt-4" && e.eventId !== "w-evt-6");
  const processedEventIds = new Set(delivered.map((e) => e.eventId));

  // Watermark delta sync pulls everything after cursor "3" and catches 4, 6, 8, 9, 10 with zero duplicates.
  const delta = reconcileWatermarkDelta({
    subscriptionId: "sub-gh-1",
    cursorToken: "3",
    remoteEvents: allRemoteEvents,
    processedEventIds,
    entitiesByExternalId: new Map(),
  });

  assert.equal(delta.upsertedCount, 5); // events 4, 6, 8, 9, 10
  assert.equal(delta.skippedDuplicates, 2); // events 5, 7 already processed
  assert.equal(delta.nextCursorToken, "10");
  assert.equal(delta.entities.size, 3);
});

test("concurrent field conflict resolution applies ownership policy and escalates ambiguous fields", () => {
  const res = resolveConcurrentFieldConflicts({
    base: {
      status: "todo",
      synthesis_notes: "Initial notes",
      title: "Original title",
    },
    local: {
      status: "in_review",
      synthesis_notes: "eve enriched notes",
      title: "Local renamed title",
    },
    external: {
      status: "done",
      synthesis_notes: "External truncated notes",
      title: "External renamed title",
    },
    ownership: DEFAULT_BOARD_FIELD_OWNERSHIP,
  });

  assert.equal(res.merged.status, "done"); // external owns status
  assert.equal(res.merged.synthesis_notes, "eve enriched notes"); // local owns synthesis_notes
  assert.equal(res.ambiguousConflicts.length, 1);
  assert.equal(res.ambiguousConflicts[0]?.field, "title");
  assert.equal(res.ambiguousConflicts[0]?.resolution, "human_review");
});

test("workspace research eval benchmark graduates parallel subagents net of cost multiplier", () => {
  const result = runWorkspaceResearchBenchmark();
  assert.equal(result.graduation.graduated, true);
  assert.ok(result.graduation.qualityGain >= 0.08);
  assert.ok(result.graduation.costMultiplier <= 3.5);

  // Reject graduation when cost multiplier exceeds threshold
  const rejected = evaluateMultiAgentGraduation({
    singleBaseline: result.singleBaseline,
    multiAgentCandidate: {
      ...result.multiAgentCandidate,
      totalCostUsd: result.singleBaseline.totalCostUsd * 10,
    },
  });
  assert.equal(rejected.graduated, false);
});
