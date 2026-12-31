import { createHash } from "node:crypto";

export const ARTIFACT_ACTOR_TYPES = [
  "human",
  "agent",
  "workflow",
  "sync",
] as const;
export type ArtifactActorType = (typeof ARTIFACT_ACTOR_TYPES)[number];

export const ARTIFACT_LINEAGE_RELATION_TYPES = [
  "derived_from",
  "cited_by",
  "embedded_in",
  "generated_from_attachment",
  "published_to",
  "disputes",
] as const;
export type ArtifactLineageRelationType =
  (typeof ARTIFACT_LINEAGE_RELATION_TYPES)[number];

export const DAG_ENFORCED_LINEAGE_RELATIONS = [
  "derived_from",
  "embedded_in",
  "generated_from_attachment",
] as const;
export type DagEnforcedLineageRelation =
  (typeof DAG_ENFORCED_LINEAGE_RELATIONS)[number];

export const LINEAGE_MAX_DEPTH = 32;
export const LINEAGE_NEIGHBORHOOD_DEFAULT_DEPTH = 3;
export const LINEAGE_NEIGHBORHOOD_MAX_DEPTH = 5;
export const LINEAGE_NEIGHBORHOOD_MAX_NODES = 100;

export type ArtifactStaleReason = {
  readonly detectedAt: string;
  readonly storedInputsHash: string | null;
  readonly expectedInputsHash: string | null;
  readonly changedUpstream: readonly {
    readonly artifactId: string;
    readonly title?: string;
    readonly previousVersionNumber?: number | null;
    readonly currentVersionNumber?: number | null;
    readonly currentContentHash?: string | null;
    readonly turnId?: string | null;
    readonly actorType?: ArtifactActorType | null;
  }[];
};

export type ArtifactLineageEdgeDto = {
  readonly id: string;
  readonly userId: string;
  readonly workspaceId: string | null;
  readonly sourceArtifactId: string;
  readonly sourceVersionId: string | null;
  readonly targetArtifactId: string | null;
  readonly targetVersionId: string | null;
  readonly relationType: ArtifactLineageRelationType;
  readonly externalUrl: string | null;
  readonly externalSystem: string | null;
  readonly turnId: string | null;
  readonly note: string | null;
  readonly validFrom: string | null;
  readonly validTo: string | null;
  readonly worldValidFrom: string | null;
  readonly worldValidTo: string | null;
  readonly createdBy: ArtifactActorType;
  readonly createdAt: string;
};

export type LineageTraversalNode = {
  readonly artifactId: string;
  readonly edgeId: string;
  readonly relationType: ArtifactLineageRelationType;
  readonly depth: number;
  readonly sourceVersionId: string | null;
  readonly targetVersionId: string | null;
  readonly note: string | null;
};

export type LineageNeighborhood = {
  readonly artifactId: string;
  readonly upstream: readonly LineageTraversalNode[];
  readonly downstream: readonly LineageTraversalNode[];
  readonly external: readonly ArtifactLineageEdgeDto[];
  readonly disputed: readonly ArtifactLineageEdgeDto[];
  readonly truncated: boolean;
};

export type OpenLineageEvent = {
  readonly eventType: "COMPLETE";
  readonly eventTime: string;
  readonly producer: string;
  readonly run: {
    readonly runId: string;
    readonly facets: Readonly<Record<string, unknown>>;
  };
  readonly job: {
    readonly namespace: string;
    readonly name: string;
  };
  readonly inputs: readonly {
    readonly namespace: string;
    readonly name: string;
    readonly facets: Readonly<Record<string, unknown>>;
  }[];
  readonly outputs: readonly {
    readonly namespace: string;
    readonly name: string;
    readonly facets: Readonly<Record<string, unknown>>;
  }[];
};

export type InputsHashParityFixture = {
  readonly name: string;
  readonly inputs: readonly (string | null | undefined)[];
  readonly expectedHash: string | null;
};

function compareCodePoints(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function isDagEnforcedRelation(
  relationType: ArtifactLineageRelationType,
): relationType is DagEnforcedLineageRelation {
  return (DAG_ENFORCED_LINEAGE_RELATIONS as readonly string[]).includes(
    relationType,
  );
}

/**
 * Deterministic recursive JSON serialization with object keys sorted by
 * code-point order and `undefined` object properties omitted.
 */
export function canonicalizeJson(value: unknown): string {
  if (value === null || value === undefined) {
    return "null";
  }
  if (typeof value === "boolean" || typeof value === "number") {
    return Number.isFinite(value) || typeof value === "boolean"
      ? JSON.stringify(value)
      : "null";
  }
  if (typeof value === "string") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalizeJson(item)).join(",")}]`;
  }
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record)
      .filter((key) => record[key] !== undefined)
      .sort(compareCodePoints);
    return `{${keys
      .map((key) => `${JSON.stringify(key)}:${canonicalizeJson(record[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(String(value));
}

export function computeContentHash(content: unknown): string {
  return createHash("sha256")
    .update(canonicalizeJson(content), "utf8")
    .digest("hex");
}

/**
 * Computes the canonical SHA-256 `inputs_hash` from upstream version content
 * hashes. Mirrors SQL function `compute_lineage_inputs_hash(text[])` byte-for-byte:
 * - trim, lowercase, discard null/empty entries
 * - deduplicate
 * - sort by code-point order (Postgres `COLLATE "C"`)
 * - encode each as `<utf8_byte_length>:<hash>` joined by `\n`
 * - SHA-256 hex lowercase
 */
export function computeInputsHash(
  upstreamHashes: readonly (string | null | undefined)[],
): string | null {
  const seen = new Set<string>();
  const normalized: string[] = [];

  for (const raw of upstreamHashes) {
    if (typeof raw !== "string") {
      continue;
    }
    const cleaned = raw.trim().toLowerCase();
    if (cleaned.length === 0 || seen.has(cleaned)) {
      continue;
    }
    seen.add(cleaned);
    normalized.push(cleaned);
  }

  if (normalized.length === 0) {
    return null;
  }

  normalized.sort(compareCodePoints);
  const body = normalized
    .map((entry) => `${Buffer.byteLength(entry, "utf8")}:${entry}`)
    .join("\n");

  return createHash("sha256").update(body, "utf8").digest("hex");
}

/**
 * Shared test fixtures asserting byte-for-byte parity between TypeScript
 * `computeInputsHash` and PostgreSQL `compute_lineage_inputs_hash(text[])`.
 */
export const INPUTS_HASH_PARITY_FIXTURES: readonly InputsHashParityFixture[] = [
  {
    name: "empty list returns null",
    inputs: [],
    expectedHash: null,
  },
  {
    name: "only blank and null entries returns null",
    inputs: [null, undefined, "", "   "],
    expectedHash: null,
  },
  {
    name: "single lowercase hash",
    inputs: ["aaa111"],
    expectedHash:
      "a26233f66e010c0f49f9841049dd6384829a098f6bc523d4634131a6f4cc9117",
  },
  {
    name: "dedupe, trim, lowercase, and code-point sort",
    inputs: ["  BBB222  ", "aaa111", "AAA111", null, "ccc333"],
    expectedHash:
      "18fed4537d4675a483dcfd6ef9a05e31f156990b3911c565a464755183579edb",
  },
  {
    name: "two full sha256 digests order independent",
    inputs: [
      "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
      "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824",
    ],
    expectedHash:
      "d74dfc47a118a75f99e9c5b6f521b0df6409fbc4644aebe2827d2418068bfe04",
  },
];

/**
 * Strictly permits `https://` URLs (rejecting relative paths, `http://`,
 * `javascript:`, `data:`, and malformed strings). Used for external lineage
 * `published_to` targets.
 */
export function isStrictHttpsUrl(raw: string | null | undefined): boolean {
  if (typeof raw !== "string") {
    return false;
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return false;
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:" && parsed.hostname.length > 0;
  } catch {
    return false;
  }
}

export type ArtifactLinkValidationInput = {
  readonly sourceArtifactId: string;
  readonly targetArtifactId?: string | null;
  readonly relationType: ArtifactLineageRelationType;
  readonly externalUrl?: string | null;
};

export function validateArtifactLinkInput(
  input: ArtifactLinkValidationInput,
): { readonly ok: true } | { readonly ok: false; readonly error: string } {
  const sourceId = input.sourceArtifactId?.trim();
  if (!sourceId) {
    return { ok: false, error: "sourceArtifactId is required." };
  }

  const targetId = input.targetArtifactId?.trim() || null;
  const externalUrl = input.externalUrl?.trim() || null;

  if (
    !(ARTIFACT_LINEAGE_RELATION_TYPES as readonly string[]).includes(
      input.relationType,
    )
  ) {
    return {
      ok: false,
      error: `Unsupported lineage relationType "${String(input.relationType)}".`,
    };
  }

  if (input.relationType === "published_to") {
    if (targetId !== null) {
      return {
        ok: false,
        error: "published_to edges must not set targetArtifactId.",
      };
    }
    if (!isStrictHttpsUrl(externalUrl)) {
      return {
        ok: false,
        error: "published_to edges require a valid https:// externalUrl.",
      };
    }
    return { ok: true };
  }

  if (externalUrl !== null) {
    return {
      ok: false,
      error: `${input.relationType} edges must not set externalUrl.`,
    };
  }
  if (!targetId) {
    return {
      ok: false,
      error: `${input.relationType} edges require targetArtifactId.`,
    };
  }
  if (sourceId === targetId) {
    return {
      ok: false,
      error: "Artifacts cannot link to themselves.",
    };
  }

  return { ok: true };
}

/**
 * Pure DAG cycle and depth guard mirroring `enforce_artifact_lineage_dag()`.
 * Returns `true` if inserting `(sourceArtifactId -> targetArtifactId)` would
 * create a self-loop, cycle, or path with depth >= `maxDepth`.
 */
export function wouldCreateLineageCycle(
  edges: readonly Pick<
    ArtifactLineageEdgeDto,
    "sourceArtifactId" | "targetArtifactId" | "relationType"
  >[],
  sourceArtifactId: string,
  targetArtifactId: string,
  relationType: ArtifactLineageRelationType,
  maxDepth: number = LINEAGE_MAX_DEPTH,
): boolean {
  if (!isDagEnforcedRelation(relationType)) {
    return false;
  }
  if (sourceArtifactId === targetArtifactId) {
    return true;
  }

  const adjacency = new Map<string, string[]>();
  for (const edge of edges) {
    if (
      !isDagEnforcedRelation(edge.relationType) ||
      !edge.targetArtifactId
    ) {
      continue;
    }
    const list = adjacency.get(edge.sourceArtifactId);
    if (list) {
      list.push(edge.targetArtifactId);
    } else {
      adjacency.set(edge.sourceArtifactId, [edge.targetArtifactId]);
    }
  }

  // Walk downstream from targetArtifactId to see if we reach sourceArtifactId
  // or exceed LINEAGE_MAX_DEPTH.
  const stack: Array<{ readonly nodeId: string; readonly depth: number }> = [
    { nodeId: targetArtifactId, depth: 1 },
  ];
  const visitedDepth = new Map<string, number>();

  while (stack.length > 0) {
    const current = stack.pop()!;
    if (current.depth >= maxDepth) {
      return true;
    }
    if (current.nodeId === sourceArtifactId) {
      return true;
    }
    const prev = visitedDepth.get(current.nodeId);
    if (prev !== undefined && prev >= current.depth) {
      continue;
    }
    visitedDepth.set(current.nodeId, current.depth);

    const nextNodes = adjacency.get(current.nodeId);
    if (!nextNodes) {
      continue;
    }
    for (const nextId of nextNodes) {
      if (nextId === sourceArtifactId) {
        return true;
      }
      stack.push({ nodeId: nextId, depth: current.depth + 1 });
    }
  }

  return false;
}

/**
 * Bounded, cycle-safe lineage neighborhood traversal for UI drawers and
 * `eve` tools. Clamps `maxDepth` to `1..5` and stops at 100 nodes.
 */
export function buildLineageNeighborhood(
  artifactId: string,
  edges: readonly ArtifactLineageEdgeDto[],
  maxDepth: number = LINEAGE_NEIGHBORHOOD_DEFAULT_DEPTH,
): LineageNeighborhood {
  const effectiveDepth = Math.min(
    Math.max(1, Math.trunc(maxDepth)),
    LINEAGE_NEIGHBORHOOD_MAX_DEPTH,
  );

  const bySource = new Map<string, ArtifactLineageEdgeDto[]>();
  const byTarget = new Map<string, ArtifactLineageEdgeDto[]>();
  const external: ArtifactLineageEdgeDto[] = [];
  const disputed: ArtifactLineageEdgeDto[] = [];

  for (const edge of edges) {
    if (edge.relationType === "published_to" && edge.sourceArtifactId === artifactId) {
      external.push(edge);
      continue;
    }
    if (
      edge.relationType === "disputes" &&
      (edge.sourceArtifactId === artifactId || edge.targetArtifactId === artifactId)
    ) {
      disputed.push(edge);
      continue;
    }
    if (!edge.targetArtifactId) {
      continue;
    }
    const outList = bySource.get(edge.sourceArtifactId);
    if (outList) {
      outList.push(edge);
    } else {
      bySource.set(edge.sourceArtifactId, [edge]);
    }
    const inList = byTarget.get(edge.targetArtifactId);
    if (inList) {
      inList.push(edge);
    } else {
      byTarget.set(edge.targetArtifactId, [edge]);
    }
  }

  const upstream: LineageTraversalNode[] = [];
  const downstream: LineageTraversalNode[] = [];
  let truncated = false;

  const walk = (
    direction: "upstream" | "downstream",
    out: LineageTraversalNode[],
  ) => {
    const visited = new Set<string>([artifactId]);
    const queue: Array<{ readonly nodeId: string; readonly depth: number }> = [
      { nodeId: artifactId, depth: 0 },
    ];

    while (queue.length > 0) {
      const current = queue.shift()!;
      if (current.depth >= effectiveDepth) {
        continue;
      }
      const nextEdges =
        direction === "upstream"
          ? (byTarget.get(current.nodeId) ?? [])
          : (bySource.get(current.nodeId) ?? []);

      for (const edge of nextEdges) {
        const neighborId =
          direction === "upstream"
            ? edge.sourceArtifactId
            : edge.targetArtifactId;
        if (!neighborId || visited.has(neighborId)) {
          continue;
        }
        if (upstream.length + downstream.length >= LINEAGE_NEIGHBORHOOD_MAX_NODES) {
          truncated = true;
          return;
        }
        visited.add(neighborId);
        out.push({
          artifactId: neighborId,
          edgeId: edge.id,
          relationType: edge.relationType,
          depth: current.depth + 1,
          sourceVersionId: edge.sourceVersionId,
          targetVersionId: edge.targetVersionId,
          note: edge.note,
        });
        queue.push({ nodeId: neighborId, depth: current.depth + 1 });
      }
    }
  };

  walk("upstream", upstream);
  if (!truncated) {
    walk("downstream", downstream);
  }

  return { artifactId, upstream, downstream, external, disputed, truncated };
}

export function toOpenLineageEvent(input: {
  readonly runId: string;
  readonly jobName: string;
  readonly namespace?: string;
  readonly eventTime?: string;
  readonly actorType: ArtifactActorType;
  readonly actorId?: string | null;
  readonly workspaceId?: string | null;
  readonly outputArtifactId: string;
  readonly outputVersionNumber: number;
  readonly outputContentHash: string;
  readonly outputInputsHash: string | null;
  readonly upstreamInputs?: readonly {
    readonly artifactId: string;
    readonly versionId?: string | null;
    readonly contentHash?: string | null;
    readonly relationType: ArtifactLineageRelationType;
  }[];
}): OpenLineageEvent {
  const namespace = input.namespace ?? "eve-workspace";
  return {
    eventType: "COMPLETE",
    eventTime: input.eventTime ?? new Date().toISOString(),
    producer: "eve-chat-template/universal-workspace-v2.2",
    run: {
      runId: input.runId,
      facets: {
        actorType: input.actorType,
        ...(input.actorId ? { actorId: input.actorId } : {}),
        ...(input.workspaceId ? { workspaceId: input.workspaceId } : {}),
      },
    },
    job: {
      namespace,
      name: input.jobName,
    },
    inputs: (input.upstreamInputs ?? []).map((upstream) => ({
      namespace,
      name: upstream.artifactId,
      facets: {
        relationType: upstream.relationType,
        ...(upstream.versionId ? { versionId: upstream.versionId } : {}),
        ...(upstream.contentHash ? { contentHash: upstream.contentHash } : {}),
      },
    })),
    outputs: [
      {
        namespace,
        name: input.outputArtifactId,
        facets: {
          versionNumber: input.outputVersionNumber,
          contentHash: input.outputContentHash,
          inputsHash: input.outputInputsHash,
        },
      },
    ],
  };
}
