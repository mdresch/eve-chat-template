import { and, desc, eq, inArray } from "drizzle-orm";
import { isArtifactSchemaMissingError } from "@/lib/db/artifacts";
import { isAssessmentSchemaMissingError } from "@/lib/db/assessments";
import { db } from "@/lib/db/client";
import { isImprovementSchemaMissingError } from "@/lib/db/improvement";
import { isJobsSchemaMissingError } from "@/lib/db/jobs";
import { isLineageSchemaMissingError } from "@/lib/db/lineage";
import {
  artifactLineageEdge,
  assessmentRun,
  assessmentRunStatus,
  assessmentSubject,
  chatTemplate,
  improvementProposal,
  standardPackage,
  syncSubscription,
  syncWatermark,
  templateAgentRun,
  workspaceArtifact,
  workspaceJob,
} from "@/lib/db/schema";
import { isSyncEvalsSchemaMissingError } from "@/lib/db/sync-evals";
import { isTemplateAgentSchemaMissingError } from "@/lib/db/template-agents";
import {
  getWorkspaceById,
  getWorkspaceBySlug,
  listWorkspaceMemory,
} from "@/lib/db/workspaces";
import {
  composeWorkspaceCanvas,
  type WorkspaceCanvasLayout,
  type WorkspaceIntelligenceSnapshot,
} from "@/lib/workspace/intelligence-canvas";

export type LoadedWorkspaceCanvas = {
  readonly snapshot: WorkspaceIntelligenceSnapshot;
  readonly layout: WorkspaceCanvasLayout;
};

/**
 * Loads all 7 tenant-scoped Postgres signal sources in parallel and composes
 * the deterministic Frictionless UI Intelligence Canvas layout.
 */
export async function loadWorkspaceIntelligenceSnapshot(
  userId: string,
  workspaceIdOrSlug: string,
  options?: {
    readonly by?: "id" | "slug";
    readonly compact?: boolean;
    readonly dismissedBlockIds?: readonly string[];
  },
): Promise<LoadedWorkspaceCanvas | null> {
  const ws =
    options?.by === "id"
      ? await getWorkspaceById(userId, workspaceIdOrSlug)
      : await getWorkspaceBySlug(userId, workspaceIdOrSlug);

  if (!ws) {
    return null;
  }

  const pinnedSet = new Set(ws.pinnedArtifactIds);

  const [
    memoryItems,
    artifactRows,
    disputeRows,
    assessmentRows,
    proposalRows,
    jobRows,
    haltedRows,
    syncRows,
  ] = await Promise.all([
    listWorkspaceMemory(userId, ws.id).catch(() => []),
    db
      .select()
      .from(workspaceArtifact)
      .where(
        and(
          eq(workspaceArtifact.userId, userId),
          eq(workspaceArtifact.workspaceId, ws.id),
        ),
      )
      .orderBy(desc(workspaceArtifact.updatedAt))
      .limit(30)
      .catch((err) => {
        if (isArtifactSchemaMissingError(err)) return [];
        throw err;
      }),
    db
      .select()
      .from(artifactLineageEdge)
      .where(
        and(
          eq(artifactLineageEdge.userId, userId),
          eq(artifactLineageEdge.workspaceId, ws.id),
          eq(artifactLineageEdge.relationType, "disputes"),
        ),
      )
      .orderBy(desc(artifactLineageEdge.createdAt))
      .limit(20)
      .catch((err) => {
        if (isLineageSchemaMissingError(err)) return [];
        throw err;
      }),
    db
      .select({
        run: assessmentRun,
        subject: assessmentSubject,
        status: assessmentRunStatus,
      })
      .from(assessmentRun)
      .innerJoin(
        assessmentSubject,
        eq(assessmentRun.subjectId, assessmentSubject.id),
      )
      .leftJoin(
        assessmentRunStatus,
        eq(assessmentRun.id, assessmentRunStatus.runId),
      )
      .where(
        and(
          eq(assessmentRun.userId, userId),
          eq(assessmentRun.workspaceId, ws.id),
        ),
      )
      .orderBy(desc(assessmentRun.createdAt))
      .limit(20)
      .catch((err) => {
        if (isAssessmentSchemaMissingError(err)) return [];
        throw err;
      }),
    db
      .select()
      .from(improvementProposal)
      .where(
        and(
          eq(improvementProposal.userId, userId),
          eq(improvementProposal.workspaceId, ws.id),
          eq(improvementProposal.status, "pending"),
        ),
      )
      .orderBy(desc(improvementProposal.createdAt))
      .limit(20)
      .catch((err) => {
        if (isImprovementSchemaMissingError(err)) return [];
        throw err;
      }),
    db
      .select()
      .from(workspaceJob)
      .where(
        and(
          eq(workspaceJob.userId, userId),
          eq(workspaceJob.workspaceId, ws.id),
          eq(workspaceJob.status, "waiting_approval"),
        ),
      )
      .orderBy(desc(workspaceJob.updatedAt))
      .limit(10)
      .catch((err) => {
        if (isJobsSchemaMissingError(err)) return [];
        throw err;
      }),
    db
      .select({
        run: templateAgentRun,
        templateName: chatTemplate.name,
      })
      .from(templateAgentRun)
      .innerJoin(
        chatTemplate,
        eq(templateAgentRun.templateId, chatTemplate.id),
      )
      .where(
        and(
          eq(templateAgentRun.userId, userId),
          eq(templateAgentRun.workspaceId, ws.id),
          eq(templateAgentRun.stopReason, "awaiting_human_input"),
        ),
      )
      .orderBy(desc(templateAgentRun.createdAt))
      .limit(10)
      .catch((err) => {
        if (isTemplateAgentSchemaMissingError(err)) return [];
        throw err;
      }),
    db
      .select({
        sub: syncSubscription,
        watermark: syncWatermark,
      })
      .from(syncSubscription)
      .leftJoin(
        syncWatermark,
        eq(syncSubscription.id, syncWatermark.subscriptionId),
      )
      .where(
        and(
          eq(syncSubscription.userId, userId),
          eq(syncSubscription.workspaceId, ws.id),
        ),
      )
      .limit(20)
      .catch((err) => {
        if (isSyncEvalsSchemaMissingError(err)) return [];
        throw err;
      }),
  ]);

  const artifactTitleById = new Map(artifactRows.map((a) => [a.id, a.title]));

  // Load distinct standard package metadata referenced by workspace assessments.
  const referencedPkgIds = Array.from(
    new Set(
      assessmentRows.flatMap(({ run }) =>
        Array.isArray(run.packageIds) ? run.packageIds : [],
      ),
    ),
  );
  const stdRows =
    referencedPkgIds.length > 0
      ? await db
          .select({
            id: standardPackage.id,
            slug: standardPackage.slug,
            name: standardPackage.name,
            conformanceMode: standardPackage.conformanceMode,
          })
          .from(standardPackage)
          .where(inArray(standardPackage.id, referencedPkgIds))
          .catch(() => [])
      : [];

  const byStore: Record<string, number> = {};
  for (const item of memoryItems) {
    byStore[item.store] = (byStore[item.store] ?? 0) + 1;
  }

  const snapshot: WorkspaceIntelligenceSnapshot = {
    workspace: {
      id: ws.id,
      slug: ws.slug,
      name: ws.name,
      description: ws.description ?? null,
      instructionsMd: ws.instructionsMd ?? null,
      rootFolderPath: ws.rootFolderPath,
      pinnedArtifactIds: [...ws.pinnedArtifactIds],
    },
    memory: {
      totalCount: memoryItems.length,
      byStore,
      recentItems: memoryItems.slice(0, 8).map((item) => ({
        id: item.id,
        store: item.store,
        kind: item.kind,
        key: item.key,
        value: item.value,
      })),
    },
    artifacts: artifactRows.map((row) => ({
      id: row.id,
      title: row.title,
      kind: row.kind,
      folderPath: row.folderPath ?? "/",
      fileName: row.fileName ?? null,
      isStale: Boolean(row.isStale),
      pinned: pinnedSet.has(row.id),
      updatedAt: row.updatedAt.toISOString(),
    })),
    disputes: disputeRows
      .filter((edge) => artifactTitleById.has(edge.sourceArtifactId))
      .map((edge) => ({
        edgeId: edge.id,
        sourceArtifactId: edge.sourceArtifactId,
        sourceTitle: artifactTitleById.get(edge.sourceArtifactId) ?? edge.sourceArtifactId,
        targetArtifactId: edge.targetArtifactId ?? null,
        note: edge.note ?? null,
      })),
    assessments: assessmentRows.map(({ run, subject, status }) => ({
      runId: run.id,
      subjectTitle: subject.title,
      sourceSystem: subject.sourceSystem,
      overallVerdict: run.overallVerdict,
      confidenceLabel: run.confidenceLabel,
      confidenceScore: Number(run.confidenceScore),
      isStale: Boolean(status?.isStale),
      packageCount: Array.isArray(run.packageIds) ? run.packageIds.length : 0,
      createdAt: run.createdAt.toISOString(),
    })),
    standards: stdRows,
    haltedTemplateRuns: haltedRows.map(({ run, templateName }) => ({
      runId: run.id,
      templateId: run.templateId,
      templateName,
      missingInputs: run.contextReadiness?.missingInputs ?? [],
      contradictions: run.contextReadiness?.contradictions ?? [],
      createdAt: run.createdAt.toISOString(),
    })),
    pendingApprovals: jobRows
      .filter((job) => Boolean(job.pendingApproval))
      .map((job) => ({
        jobId: job.id,
        title: job.title,
        approvalId: job.pendingApproval!.approvalId,
        actionDigest: job.pendingApproval!.actionDigest,
        targetSystem: job.pendingApproval!.targetSystem,
        toolOrAction: job.pendingApproval!.toolOrAction,
        consequencesSummary: job.pendingApproval!.consequencesSummary,
      })),
    proposals: proposalRows.map((prop) => ({
      id: prop.id,
      title: prop.title,
      rationale: prop.rationale,
      failureBucket: prop.failureBucket,
      targetKind: prop.targetKind,
      workspaceId: prop.workspaceId ?? null,
      templateId: prop.templateId ?? null,
      evidenceCount: Array.isArray(prop.evidenceRunIds)
        ? prop.evidenceRunIds.length
        : 0,
    })),
    degradedSyncs: syncRows
      .filter(
        ({ watermark }) =>
          watermark?.lastStatus === "error" || Boolean(watermark?.lastError),
      )
      .map(({ sub, watermark }) => ({
        subscriptionId: sub.id,
        externalSystem: sub.externalSystem,
        externalScope: sub.externalScope,
        lastError: watermark?.lastError ?? null,
      })),
  };

  const layout = composeWorkspaceCanvas(snapshot, {
    compact: options?.compact,
    dismissedBlockIds: options?.dismissedBlockIds,
  });

  return { snapshot, layout };
}
