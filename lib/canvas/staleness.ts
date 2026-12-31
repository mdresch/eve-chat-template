import { createHash } from "node:crypto";
import {
  LINEAGE_MAX_DEPTH,
  computeInputsHash,
  type ArtifactActorType,
  type ArtifactLineageRelationType,
  type ArtifactStaleReason,
} from "./lineage.ts";

export type ArtifactHeadSnapshot = {
  readonly artifactId: string;
  readonly title: string;
  readonly activeVersionId: string | null;
  readonly versionNumber: number | null;
  readonly contentHash: string | null;
  readonly storedInputsHash: string | null;
  readonly turnId?: string | null;
  readonly actorType?: ArtifactActorType | null;
};

export type LineageEdgeInput = {
  readonly sourceArtifactId: string;
  readonly targetArtifactId: string | null;
  readonly relationType: ArtifactLineageRelationType;
};

export type StaleHeadUpdate = {
  readonly artifactId: string;
  readonly isStale: true;
  readonly staleReason: ArtifactStaleReason;
};

const STALENESS_RELATIONS = new Set<ArtifactLineageRelationType>([
  "derived_from",
  "embedded_in",
  "generated_from_attachment",
  "cited_by",
]);

/**
 * Traverses downstream lineage edges from `changedArtifactId` with cycle safety
 * (capped at `LINEAGE_MAX_DEPTH`), recomputes each reachable artifact head's
 * expected `inputs_hash` against its direct upstream `content_hash` values,
 * and returns ONLY the heads whose expected hash diverges from their latest
 * frozen version `inputs_hash`.
 *
 * Historical versions are never mutated and downstream content is never
 * overwritten.
 */
export function computeDownstreamStaleness(input: {
  readonly changedArtifactId: string;
  readonly headsById: ReadonlyMap<string, ArtifactHeadSnapshot>;
  readonly edges: readonly LineageEdgeInput[];
  readonly nowIso?: string;
}): StaleHeadUpdate[] {
  const downstreamAdj = new Map<string, string[]>();
  const upstreamAdj = new Map<string, string[]>();

  for (const edge of input.edges) {
    if (!edge.targetArtifactId || !STALENESS_RELATIONS.has(edge.relationType)) {
      continue;
    }
    const down = downstreamAdj.get(edge.sourceArtifactId) ?? [];
    down.push(edge.targetArtifactId);
    downstreamAdj.set(edge.sourceArtifactId, down);

    const up = upstreamAdj.get(edge.targetArtifactId) ?? [];
    up.push(edge.sourceArtifactId);
    upstreamAdj.set(edge.targetArtifactId, up);
  }

  // BFS with depth limit and visited set (cycle-safe).
  const visited = new Set<string>([input.changedArtifactId]);
  const reachable: string[] = [];
  const queue: Array<{ id: string; depth: number }> = [
    { id: input.changedArtifactId, depth: 0 },
  ];

  while (queue.length > 0) {
    const current = queue.shift()!;
    if (current.depth >= LINEAGE_MAX_DEPTH) {
      continue;
    }
    const nextIds = downstreamAdj.get(current.id) ?? [];
    for (const nextId of nextIds) {
      if (visited.has(nextId)) continue;
      visited.add(nextId);
      reachable.push(nextId);
      queue.push({ id: nextId, depth: current.depth + 1 });
    }
  }

  const detectedAt = input.nowIso ?? new Date().toISOString();
  const changedHead = input.headsById.get(input.changedArtifactId);
  const updates: StaleHeadUpdate[] = [];

  for (const artifactId of reachable) {
    const head = input.headsById.get(artifactId);
    if (!head) continue;

    const directUpstreamIds = [
      ...new Set(upstreamAdj.get(artifactId) ?? []),
    ];
    if (directUpstreamIds.length === 0) continue;

    const upstreamHashes = directUpstreamIds.map(
      (id) => input.headsById.get(id)?.contentHash ?? null,
    );
    const expectedInputsHash = computeInputsHash(upstreamHashes);

    if (expectedInputsHash === head.storedInputsHash) {
      continue;
    }

    const changedUpstream = directUpstreamIds
      .map((id) => input.headsById.get(id))
      .filter((u): u is ArtifactHeadSnapshot => Boolean(u))
      .map((u) => ({
        artifactId: u.artifactId,
        title: u.title,
        previousVersionNumber:
          u.artifactId === input.changedArtifactId && changedHead?.versionNumber
            ? Math.max(1, changedHead.versionNumber - 1)
            : null,
        currentVersionNumber: u.versionNumber,
        currentContentHash: u.contentHash,
        turnId: u.turnId ?? null,
        actorType: u.actorType ?? null,
      }));

    updates.push({
      artifactId,
      isStale: true,
      staleReason: {
        detectedAt,
        storedInputsHash: head.storedInputsHash,
        expectedInputsHash,
        changedUpstream,
      },
    });
  }

  return updates;
}

export type DisputeResolutionReceipt = {
  readonly disputeEdgeId: string;
  readonly sourceArtifactId: string;
  readonly targetArtifactId: string;
  readonly winnerArtifactId: string;
  readonly losingArtifactId: string;
  readonly resolvedBy: string;
  readonly rationale: string;
  readonly resolvedAt: string;
  readonly decisionDigest: string;
};

export function buildDisputeResolutionReceipt(input: {
  readonly disputeEdgeId: string;
  readonly sourceArtifactId: string;
  readonly targetArtifactId: string;
  readonly winnerArtifactId: string;
  readonly resolvedBy: string;
  readonly rationale: string;
  readonly resolvedAt?: string;
}): DisputeResolutionReceipt {
  if (
    input.winnerArtifactId !== input.sourceArtifactId &&
    input.winnerArtifactId !== input.targetArtifactId
  ) {
    throw new Error("winnerArtifactId must match either sourceArtifactId or targetArtifactId.");
  }

  const losingArtifactId =
    input.winnerArtifactId === input.sourceArtifactId
      ? input.targetArtifactId
      : input.sourceArtifactId;
  const resolvedAt = input.resolvedAt ?? new Date().toISOString();
  const rationale = input.rationale.trim();

  const decisionDigest = createHash("sha256")
    .update(
      JSON.stringify({
        disputeEdgeId: input.disputeEdgeId,
        sourceArtifactId: input.sourceArtifactId,
        targetArtifactId: input.targetArtifactId,
        winnerArtifactId: input.winnerArtifactId,
        resolvedBy: input.resolvedBy,
        rationale,
        resolvedAt,
      }),
    )
    .digest("hex");

  return {
    disputeEdgeId: input.disputeEdgeId,
    sourceArtifactId: input.sourceArtifactId,
    targetArtifactId: input.targetArtifactId,
    winnerArtifactId: input.winnerArtifactId,
    losingArtifactId,
    resolvedBy: input.resolvedBy,
    rationale,
    resolvedAt,
    decisionDigest,
  };
}
