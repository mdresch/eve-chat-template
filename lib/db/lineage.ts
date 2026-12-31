import { randomUUID } from "node:crypto";
import { and, desc, eq, inArray, or, sql } from "drizzle-orm";
import {
  LINEAGE_NEIGHBORHOOD_DEFAULT_DEPTH,
  LINEAGE_NEIGHBORHOOD_MAX_DEPTH,
  LINEAGE_NEIGHBORHOOD_MAX_NODES,
  computeInputsHash,
  toOpenLineageEvent,
  validateArtifactLinkInput,
  type ArtifactActorType,
  type ArtifactLineageEdgeDto,
  type ArtifactLineageRelationType,
  type LineageNeighborhood,
  type LineageTraversalNode,
  type OpenLineageEvent,
} from "@/lib/canvas/lineage";
import {
  buildDisputeResolutionReceipt,
  computeDownstreamStaleness,
  type ArtifactHeadSnapshot,
  type DisputeResolutionReceipt,
} from "@/lib/canvas/staleness";
import {
  appendExecutionAuditEvent,
  isAuditSchemaMissingError,
} from "@/lib/db/audit";
import { db } from "@/lib/db/client";
import {
  artifactLineageEdge,
  workspaceArtifact,
  workspaceArtifactVersion,
  type ArtifactLineageEdge,
} from "@/lib/db/schema";

export function isLineageSchemaMissingError(error: unknown): boolean {
  if (!error || typeof error !== "object") {
    return false;
  }
  const err = error as { code?: unknown; message?: unknown; cause?: unknown };
  if (err.code === "42P01" || err.code === "42703") {
    return true;
  }
  const message = typeof err.message === "string" ? err.message : "";
  if (/relation "artifact_lineage_edge" does not exist/i.test(message)) {
    return true;
  }
  if (err.cause && err.cause !== error) {
    return isLineageSchemaMissingError(err.cause);
  }
  return false;
}

function toEdgeDto(row: ArtifactLineageEdge): ArtifactLineageEdgeDto {
  return {
    id: row.id,
    userId: row.userId,
    workspaceId: row.workspaceId ?? null,
    sourceArtifactId: row.sourceArtifactId,
    sourceVersionId: row.sourceVersionId ?? null,
    targetArtifactId: row.targetArtifactId ?? null,
    targetVersionId: row.targetVersionId ?? null,
    relationType: row.relationType,
    externalUrl: row.externalUrl ?? null,
    externalSystem: row.externalSystem ?? null,
    turnId: row.turnId ?? null,
    note: row.note ?? null,
    validFrom: row.validFrom ? row.validFrom.toISOString() : null,
    validTo: row.validTo ? row.validTo.toISOString() : null,
    worldValidFrom: row.worldValidFrom
      ? row.worldValidFrom.toISOString()
      : null,
    worldValidTo: row.worldValidTo ? row.worldValidTo.toISOString() : null,
    createdBy: row.createdBy,
    createdAt: row.createdAt.toISOString(),
  };
}

async function assertArtifactOwned(
  userId: string,
  artifactId: string,
): Promise<{ readonly id: string; readonly workspaceId: string | null }> {
  const [row] = await db
    .select({
      id: workspaceArtifact.id,
      workspaceId: workspaceArtifact.workspaceId,
    })
    .from(workspaceArtifact)
    .where(
      and(
        eq(workspaceArtifact.id, artifactId),
        eq(workspaceArtifact.userId, userId),
      ),
    )
    .limit(1);
  if (!row) {
    throw new Error(`Artifact "${artifactId}" not found.`);
  }
  return row;
}

export async function createArtifactLink(
  userId: string,
  input: {
    readonly sourceArtifactId: string;
    readonly sourceVersionId?: string | null;
    readonly targetArtifactId?: string | null;
    readonly targetVersionId?: string | null;
    readonly relationType: ArtifactLineageRelationType;
    readonly externalUrl?: string | null;
    readonly externalSystem?: string | null;
    readonly turnId?: string | null;
    readonly note?: string | null;
    readonly createdBy?: ArtifactActorType;
    readonly workspaceId?: string | null;
  },
): Promise<ArtifactLineageEdgeDto> {
  const validation = validateArtifactLinkInput({
    sourceArtifactId: input.sourceArtifactId,
    targetArtifactId: input.targetArtifactId,
    relationType: input.relationType,
    externalUrl: input.externalUrl,
  });
  if (!validation.ok) {
    throw new Error(validation.error);
  }

  const source = await assertArtifactOwned(userId, input.sourceArtifactId);
  const targetId = input.targetArtifactId?.trim() || null;
  if (targetId) {
    await assertArtifactOwned(userId, targetId);
  }

  const [created] = await db
    .insert(artifactLineageEdge)
    .values({
      id: randomUUID(),
      userId,
      workspaceId: input.workspaceId ?? source.workspaceId ?? null,
      sourceArtifactId: source.id,
      sourceVersionId: input.sourceVersionId ?? null,
      targetArtifactId: targetId,
      targetVersionId: input.targetVersionId ?? null,
      relationType: input.relationType,
      externalUrl: input.externalUrl?.trim() || null,
      externalSystem: input.externalSystem?.trim() || null,
      turnId: input.turnId ?? null,
      note: input.note?.trim() || null,
      createdBy: input.createdBy ?? "human",
    })
    .returning();

  if (!created) {
    throw new Error("Failed to create artifact lineage edge.");
  }

  return toEdgeDto(created);
}

export async function deleteArtifactLink(
  userId: string,
  edgeId: string,
): Promise<void> {
  await db
    .delete(artifactLineageEdge)
    .where(
      and(
        eq(artifactLineageEdge.id, edgeId),
        eq(artifactLineageEdge.userId, userId),
      ),
    );
}

export async function listLinksForArtifact(
  userId: string,
  artifactId: string,
): Promise<ArtifactLineageEdgeDto[]> {
  await assertArtifactOwned(userId, artifactId);
  const rows = await db
    .select()
    .from(artifactLineageEdge)
    .where(
      and(
        eq(artifactLineageEdge.userId, userId),
        or(
          eq(artifactLineageEdge.sourceArtifactId, artifactId),
          eq(artifactLineageEdge.targetArtifactId, artifactId),
        ),
      ),
    )
    .orderBy(desc(artifactLineageEdge.createdAt));

  return rows.map(toEdgeDto);
}

/**
 * Returns a cycle-safe, bounded lineage neighborhood using PostgreSQL 14+
 * `WITH RECURSIVE ... CYCLE` traversal for upstream and downstream paths.
 */
export async function getArtifactLineageGraph(
  userId: string,
  artifactId: string,
  maxDepth: number = LINEAGE_NEIGHBORHOOD_DEFAULT_DEPTH,
): Promise<LineageNeighborhood> {
  await assertArtifactOwned(userId, artifactId);

  const depthCap = Math.min(
    Math.max(1, Math.trunc(maxDepth)),
    LINEAGE_NEIGHBORHOOD_MAX_DEPTH,
  );
  const nodeLimit = LINEAGE_NEIGHBORHOOD_MAX_NODES + 1;

  const upstreamRows = await db.execute<{
    artifact_id: string;
    edge_id: string;
    relation_type: ArtifactLineageRelationType;
    depth: number;
    source_version_id: string | null;
    target_version_id: string | null;
    note: string | null;
  }>(sql`
    WITH RECURSIVE walk(
      artifact_id,
      edge_id,
      relation_type,
      depth,
      source_version_id,
      target_version_id,
      note
    ) AS (
      SELECT
        e.source_artifact_id,
        e.id,
        e.relation_type,
        1,
        e.source_version_id,
        e.target_version_id,
        e.note
      FROM artifact_lineage_edge e
      WHERE e.user_id = ${userId}
        AND e.target_artifact_id = ${artifactId}
        AND e.relation_type <> 'published_to'
        AND e.relation_type <> 'disputes'
      UNION ALL
      SELECT
        e.source_artifact_id,
        e.id,
        e.relation_type,
        w.depth + 1,
        e.source_version_id,
        e.target_version_id,
        e.note
      FROM walk w
      INNER JOIN artifact_lineage_edge e
        ON e.target_artifact_id = w.artifact_id
        AND e.user_id = ${userId}
        AND e.relation_type <> 'published_to'
        AND e.relation_type <> 'disputes'
      WHERE w.depth < ${depthCap}
    )
    CYCLE artifact_id SET is_cycle USING path
    SELECT
      artifact_id,
      edge_id,
      relation_type,
      depth,
      source_version_id,
      target_version_id,
      note
    FROM walk
    WHERE NOT is_cycle AND artifact_id <> ${artifactId}
    ORDER BY depth ASC
    LIMIT ${nodeLimit}
  `);

  const downstreamRows = await db.execute<{
    artifact_id: string;
    edge_id: string;
    relation_type: ArtifactLineageRelationType;
    depth: number;
    source_version_id: string | null;
    target_version_id: string | null;
    note: string | null;
  }>(sql`
    WITH RECURSIVE walk(
      artifact_id,
      edge_id,
      relation_type,
      depth,
      source_version_id,
      target_version_id,
      note
    ) AS (
      SELECT
        e.target_artifact_id,
        e.id,
        e.relation_type,
        1,
        e.source_version_id,
        e.target_version_id,
        e.note
      FROM artifact_lineage_edge e
      WHERE e.user_id = ${userId}
        AND e.source_artifact_id = ${artifactId}
        AND e.target_artifact_id IS NOT NULL
        AND e.relation_type <> 'published_to'
        AND e.relation_type <> 'disputes'
      UNION ALL
      SELECT
        e.target_artifact_id,
        e.id,
        e.relation_type,
        w.depth + 1,
        e.source_version_id,
        e.target_version_id,
        e.note
      FROM walk w
      INNER JOIN artifact_lineage_edge e
        ON e.source_artifact_id = w.artifact_id
        AND e.user_id = ${userId}
        AND e.target_artifact_id IS NOT NULL
        AND e.relation_type <> 'published_to'
        AND e.relation_type <> 'disputes'
      WHERE w.depth < ${depthCap}
    )
    CYCLE artifact_id SET is_cycle USING path
    SELECT
      artifact_id,
      edge_id,
      relation_type,
      depth,
      source_version_id,
      target_version_id,
      note
    FROM walk
    WHERE NOT is_cycle AND artifact_id <> ${artifactId}
    ORDER BY depth ASC
    LIMIT ${nodeLimit}
  `);

  const directEdges = await listLinksForArtifact(userId, artifactId);
  const external = directEdges.filter(
    (e) => e.relationType === "published_to" && e.sourceArtifactId === artifactId,
  );
  const disputed = directEdges.filter((e) => e.relationType === "disputes");

  const toNode = (row: {
    artifact_id: string;
    edge_id: string;
    relation_type: ArtifactLineageRelationType;
    depth: number;
    source_version_id: string | null;
    target_version_id: string | null;
    note: string | null;
  }): LineageTraversalNode => ({
    artifactId: row.artifact_id,
    edgeId: row.edge_id,
    relationType: row.relation_type,
    depth: Number(row.depth),
    sourceVersionId: row.source_version_id,
    targetVersionId: row.target_version_id,
    note: row.note,
  });

  const upList = (upstreamRows.rows ?? []).map(toNode);
  const downList = (downstreamRows.rows ?? []).map(toNode);
  const totalRaw = upList.length + downList.length;
  const truncated = totalRaw > LINEAGE_NEIGHBORHOOD_MAX_NODES;

  const upstream = upList.slice(0, LINEAGE_NEIGHBORHOOD_MAX_NODES);
  const remaining = Math.max(0, LINEAGE_NEIGHBORHOOD_MAX_NODES - upstream.length);
  const downstream = downList.slice(0, remaining);

  return {
    artifactId,
    upstream,
    downstream,
    external,
    disputed,
    truncated,
  };
}

/**
 * Resolves the latest version `contentHash` (and version ID) for each owned
 * upstream artifact and computes the deterministic `inputsHash`.
 */
export async function resolveUpstreamHashes(
  userId: string,
  upstreamArtifactIds: readonly string[],
): Promise<{
  readonly inputsHash: string | null;
  readonly resolved: readonly {
    readonly artifactId: string;
    readonly versionId: string | null;
    readonly contentHash: string | null;
  }[];
}> {
  const uniqueIds = [
    ...new Set(upstreamArtifactIds.map((id) => id.trim()).filter(Boolean)),
  ];
  if (uniqueIds.length === 0) {
    return { inputsHash: null, resolved: [] };
  }

  const artifacts = await db
    .select({
      id: workspaceArtifact.id,
      activeVersionId: workspaceArtifact.activeVersionId,
    })
    .from(workspaceArtifact)
    .where(
      and(
        eq(workspaceArtifact.userId, userId),
        inArray(workspaceArtifact.id, uniqueIds),
      ),
    );

  const versionIds = artifacts
    .map((a) => a.activeVersionId)
    .filter((id): id is string => Boolean(id));

  const versions =
    versionIds.length > 0
      ? await db
          .select({
            id: workspaceArtifactVersion.id,
            contentHash: workspaceArtifactVersion.contentHash,
          })
          .from(workspaceArtifactVersion)
          .where(inArray(workspaceArtifactVersion.id, versionIds))
      : [];

  const versionHashMap = new Map(versions.map((v) => [v.id, v.contentHash]));
  const resolved = artifacts.map((artifact) => ({
    artifactId: artifact.id,
    versionId: artifact.activeVersionId ?? null,
    contentHash: artifact.activeVersionId
      ? (versionHashMap.get(artifact.activeVersionId) ?? null)
      : null,
  }));

  const inputsHash = computeInputsHash(resolved.map((r) => r.contentHash));
  return { inputsHash, resolved };
}

/**
 * Recomputes downstream artifact-head staleness after an upstream artifact
 * updates. Mutates ONLY `workspace_artifact.is_stale` and `stale_reason` on
 * affected heads — historical `workspace_artifact_version` rows stay immutable.
 */
export async function propagateStalenessFromArtifact(
  userId: string,
  changedArtifactId: string,
  meta?: {
    readonly turnId?: string | null;
    readonly actorType?: ArtifactActorType | null;
  },
): Promise<readonly string[]> {
  try {
    const edges = await db
      .select({
        sourceArtifactId: artifactLineageEdge.sourceArtifactId,
        targetArtifactId: artifactLineageEdge.targetArtifactId,
        relationType: artifactLineageEdge.relationType,
      })
      .from(artifactLineageEdge)
      .where(eq(artifactLineageEdge.userId, userId));

    if (edges.length === 0) return [];

    const artifactIds = new Set<string>([changedArtifactId]);
    for (const edge of edges) {
      artifactIds.add(edge.sourceArtifactId);
      if (edge.targetArtifactId) artifactIds.add(edge.targetArtifactId);
    }

    const artifacts = await db
      .select({
        id: workspaceArtifact.id,
        title: workspaceArtifact.title,
        activeVersionId: workspaceArtifact.activeVersionId,
      })
      .from(workspaceArtifact)
      .where(
        and(
          eq(workspaceArtifact.userId, userId),
          inArray(workspaceArtifact.id, [...artifactIds]),
        ),
      );

    const activeVersionIds = artifacts
      .map((a) => a.activeVersionId)
      .filter((id): id is string => Boolean(id));

    const versions =
      activeVersionIds.length > 0
        ? await db
            .select({
              id: workspaceArtifactVersion.id,
              versionNumber: workspaceArtifactVersion.versionNumber,
              contentHash: workspaceArtifactVersion.contentHash,
              inputsHash: workspaceArtifactVersion.inputsHash,
              sourceTurnId: workspaceArtifactVersion.sourceTurnId,
              actorType: workspaceArtifactVersion.actorType,
            })
            .from(workspaceArtifactVersion)
            .where(inArray(workspaceArtifactVersion.id, activeVersionIds))
        : [];

    const versionById = new Map(versions.map((v) => [v.id, v]));
    const headsById = new Map<string, ArtifactHeadSnapshot>();
    for (const art of artifacts) {
      const ver = art.activeVersionId
        ? versionById.get(art.activeVersionId)
        : undefined;
      headsById.set(art.id, {
        artifactId: art.id,
        title: art.title,
        activeVersionId: art.activeVersionId ?? null,
        versionNumber: ver?.versionNumber ?? null,
        contentHash: ver?.contentHash ?? null,
        storedInputsHash: ver?.inputsHash ?? null,
        turnId:
          art.id === changedArtifactId
            ? (meta?.turnId ?? ver?.sourceTurnId ?? null)
            : (ver?.sourceTurnId ?? null),
        actorType:
          art.id === changedArtifactId
            ? (meta?.actorType ?? ver?.actorType ?? null)
            : (ver?.actorType ?? null),
      });
    }

    const updates = computeDownstreamStaleness({
      changedArtifactId,
      headsById,
      edges,
    });

    const markedIds: string[] = [];
    for (const upd of updates) {
      await db
        .update(workspaceArtifact)
        .set({
          isStale: true,
          staleReason: upd.staleReason,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(workspaceArtifact.id, upd.artifactId),
            eq(workspaceArtifact.userId, userId),
          ),
        );
      markedIds.push(upd.artifactId);
    }

    return markedIds;
  } catch (error) {
    if (isLineageSchemaMissingError(error)) return [];
    console.warn("Failed to propagate artifact staleness:", error);
    return [];
  }
}

export async function clearArtifactStaleness(
  userId: string,
  artifactId: string,
): Promise<void> {
  await db
    .update(workspaceArtifact)
    .set({
      isStale: false,
      staleReason: null,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(workspaceArtifact.id, artifactId),
        eq(workspaceArtifact.userId, userId),
      ),
    );
}

export async function resolveArtifactDispute(
  userId: string,
  input: {
    readonly disputeEdgeId: string;
    readonly winnerArtifactId: string;
    readonly rationale: string;
  },
): Promise<{
  readonly edge: ArtifactLineageEdgeDto;
  readonly receipt: DisputeResolutionReceipt;
}> {
  const [edge] = await db
    .select()
    .from(artifactLineageEdge)
    .where(
      and(
        eq(artifactLineageEdge.id, input.disputeEdgeId),
        eq(artifactLineageEdge.userId, userId),
        eq(artifactLineageEdge.relationType, "disputes"),
      ),
    )
    .limit(1);

  if (!edge || !edge.targetArtifactId) {
    throw new Error("Dispute edge not found.");
  }

  const receipt = buildDisputeResolutionReceipt({
    disputeEdgeId: edge.id,
    sourceArtifactId: edge.sourceArtifactId,
    targetArtifactId: edge.targetArtifactId,
    winnerArtifactId: input.winnerArtifactId,
    resolvedBy: userId,
    rationale: input.rationale,
  });

  const [updated] = await db
    .update(artifactLineageEdge)
    .set({
      validTo: new Date(receipt.resolvedAt),
      note: `Resolved: winner=${receipt.winnerArtifactId}. ${receipt.rationale}`.slice(
        0,
        500,
      ),
    })
    .where(eq(artifactLineageEdge.id, edge.id))
    .returning();

  try {
    await appendExecutionAuditEvent({
      eventName: "lineage.dispute_resolved",
      tenantId: userId,
      workspaceId: edge.workspaceId ?? null,
      actorType: "human",
      actorId: userId,
      policyId: "lineage-dispute-governance",
      policyVersion: "1",
      verdict: "allow",
      riskClass: "workspace_write",
      actionDigest: receipt.decisionDigest,
      provider: "policy",
      isolationClass: "trusted_internal",
      toolOrCmd: "resolve_dispute",
      target: edge.id,
      affectedResources: [receipt],
      status: "completed",
      credentialRevoked: "confirmed",
      sandboxDeleted: "confirmed",
    });
  } catch (error) {
    if (!isAuditSchemaMissingError(error)) {
      console.warn("Failed to record dispute resolution audit receipt:", error);
    }
  }

  return { edge: toEdgeDto(updated), receipt };
}

export async function exportArtifactOpenLineageEvent(
  userId: string,
  artifactId: string,
  versionId?: string | null,
): Promise<OpenLineageEvent> {
  const [artifact] = await db
    .select()
    .from(workspaceArtifact)
    .where(
      and(
        eq(workspaceArtifact.id, artifactId),
        eq(workspaceArtifact.userId, userId),
      ),
    )
    .limit(1);

  if (!artifact) {
    throw new Error("Artifact not found.");
  }

  const targetVerId = versionId ?? artifact.activeVersionId;
  const [ver] = targetVerId
    ? await db
        .select()
        .from(workspaceArtifactVersion)
        .where(eq(workspaceArtifactVersion.id, targetVerId))
        .limit(1)
    : [];

  const upstreamEdges = await db
    .select()
    .from(artifactLineageEdge)
    .where(
      and(
        eq(artifactLineageEdge.userId, userId),
        eq(artifactLineageEdge.targetArtifactId, artifact.id),
      ),
    );

  const upstreamArtifactIds = [
    ...new Set(upstreamEdges.map((e) => e.sourceArtifactId)),
  ];
  const upstreamResolved =
    upstreamArtifactIds.length > 0
      ? await resolveUpstreamHashes(userId, upstreamArtifactIds)
      : { resolved: [] };
  const hashById = new Map(
    upstreamResolved.resolved.map((r) => [r.artifactId, r.contentHash]),
  );

  return toOpenLineageEvent({
    runId: ver?.runId ?? randomUUID(),
    jobName: `artifact.${artifact.kind}`,
    actorType: ver?.actorType ?? "human",
    actorId: ver?.actorId ?? userId,
    workspaceId: artifact.workspaceId ?? null,
    outputArtifactId: artifact.id,
    outputVersionNumber: ver?.versionNumber ?? 1,
    outputContentHash: ver?.contentHash ?? "",
    outputInputsHash: ver?.inputsHash ?? null,
    upstreamInputs: upstreamEdges.map((e) => ({
      artifactId: e.sourceArtifactId,
      versionId: e.sourceVersionId ?? null,
      contentHash: hashById.get(e.sourceArtifactId) ?? null,
      relationType: e.relationType,
    })),
  });
}
