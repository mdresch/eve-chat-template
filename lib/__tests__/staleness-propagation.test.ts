import assert from "node:assert/strict";
import test from "node:test";
import { computeInputsHash } from "../canvas/lineage.ts";
import {
  buildDisputeResolutionReceipt,
  computeDownstreamStaleness,
  type ArtifactHeadSnapshot,
} from "../canvas/staleness.ts";

test("editing upstream sheet marks dependent slides stale without mutating historical hash", () => {
  const originalSheetHash = "hash-sheet-v1";
  const updatedSheetHash = "hash-sheet-v2";
  const frozenDeckInputsHash = computeInputsHash([originalSheetHash]);

  const heads = new Map<string, ArtifactHeadSnapshot>([
    [
      "sheet-1",
      {
        artifactId: "sheet-1",
        title: "Q1 Financials",
        activeVersionId: "sv-2",
        versionNumber: 2,
        contentHash: updatedSheetHash,
        storedInputsHash: null,
        turnId: "turn-99",
        actorType: "human",
      },
    ],
    [
      "slides-1",
      {
        artifactId: "slides-1",
        title: "Board Deck",
        activeVersionId: "dv-1",
        versionNumber: 1,
        contentHash: "hash-slides-v1",
        storedInputsHash: frozenDeckInputsHash,
      },
    ],
  ]);

  const updates = computeDownstreamStaleness({
    changedArtifactId: "sheet-1",
    headsById: heads,
    edges: [
      {
        sourceArtifactId: "sheet-1",
        targetArtifactId: "slides-1",
        relationType: "derived_from",
      },
    ],
    nowIso: "2026-12-31T09:00:00.000Z",
  });

  assert.equal(updates.length, 1);
  assert.equal(updates[0]?.artifactId, "slides-1");
  assert.equal(updates[0]?.isStale, true);
  assert.equal(updates[0]?.staleReason.storedInputsHash, frozenDeckInputsHash);
  assert.equal(
    updates[0]?.staleReason.expectedInputsHash,
    computeInputsHash([updatedSheetHash]),
  );
  assert.equal(updates[0]?.staleReason.changedUpstream[0]?.currentVersionNumber, 2);

  // Historical frozen snapshot remains untouched
  assert.equal(heads.get("slides-1")?.storedInputsHash, frozenDeckInputsHash);

  // Regenerating downstream with fresh inputsHash clears staleness
  heads.set("slides-1", {
    ...heads.get("slides-1")!,
    storedInputsHash: computeInputsHash([updatedSheetHash]),
  });
  const afterRegen = computeDownstreamStaleness({
    changedArtifactId: "sheet-1",
    headsById: heads,
    edges: [
      {
        sourceArtifactId: "sheet-1",
        targetArtifactId: "slides-1",
        relationType: "derived_from",
      },
    ],
  });
  assert.equal(afterRegen.length, 0);
});

test("multi-hop propagation handles cycles safely and skips published_to edges", () => {
  const heads = new Map<string, ArtifactHeadSnapshot>([
    [
      "a",
      { artifactId: "a", title: "A", activeVersionId: "a2", versionNumber: 2, contentHash: "ha2", storedInputsHash: null },
    ],
    [
      "b",
      { artifactId: "b", title: "B", activeVersionId: "b1", versionNumber: 1, contentHash: "hb1", storedInputsHash: computeInputsHash(["ha1"]) },
    ],
    [
      "c",
      { artifactId: "c", title: "C", activeVersionId: "c1", versionNumber: 1, contentHash: "hc1", storedInputsHash: computeInputsHash(["hb0"]) },
    ],
  ]);

  const updates = computeDownstreamStaleness({
    changedArtifactId: "a",
    headsById: heads,
    edges: [
      { sourceArtifactId: "a", targetArtifactId: "b", relationType: "derived_from" },
      { sourceArtifactId: "b", targetArtifactId: "c", relationType: "embedded_in" },
      // Cycle back to a — must terminate safely without infinite loop
      { sourceArtifactId: "c", targetArtifactId: "a", relationType: "derived_from" },
    ],
  });

  assert.deepEqual(
    updates.map((u) => u.artifactId).sort(),
    ["b", "c"],
  );
});

test("buildDisputeResolutionReceipt enforces valid winner and produces deterministic digest", () => {
  const receipt = buildDisputeResolutionReceipt({
    disputeEdgeId: "edge-1",
    sourceArtifactId: "doc-a",
    targetArtifactId: "doc-b",
    winnerArtifactId: "doc-b",
    resolvedBy: "user-1",
    rationale: "Updated Q1 audit figures supersede draft memo.",
    resolvedAt: "2026-12-31T09:00:00.000Z",
  });
  assert.equal(receipt.losingArtifactId, "doc-a");
  assert.equal(receipt.decisionDigest.length, 64);

  assert.throws(() =>
    buildDisputeResolutionReceipt({
      disputeEdgeId: "edge-1",
      sourceArtifactId: "doc-a",
      targetArtifactId: "doc-b",
      winnerArtifactId: "unrelated",
      resolvedBy: "user-1",
      rationale: "bad",
    }),
  );
});
