import { createHash, randomUUID } from "node:crypto";
import { and, desc, eq, inArray } from "drizzle-orm";
import {
  synthesizeImprovementProposals,
  type AssessmentHumanSignalDto,
  type HumanSignalType,
  type ImprovementProposalDto,
  type ProposalStatus,
  type ProposalTargetKind,
} from "@/lib/assessment/improvement-engine";
import type { FailureBucket, OverallVerdict } from "@/lib/assessment/types";
import {
  appendExecutionAuditEvent,
  isAuditSchemaMissingError,
} from "@/lib/db/audit";
import { db } from "@/lib/db/client";
import { createWorkspaceJob } from "@/lib/db/jobs";
import {
  assessmentFinding,
  assessmentFindingOverride,
  assessmentHumanSignal,
  assessmentRun,
  assessmentRunStatus,
  assessmentSubject,
  improvementProposal,
  standardControl,
  templateAgentRun,
  type AssessmentHumanSignal,
  type ImprovementProposal,
} from "@/lib/db/schema";
import {
  createTemplateVersion,
  getTemplateWithVersions,
  publishTemplateVersion,
  updateTemplateExperiment,
} from "@/lib/db/templates";
import { upsertWorkspaceMemoryItem } from "@/lib/db/workspaces";

export function isImprovementSchemaMissingError(error: unknown): boolean {
  if (!error || typeof error !== "object") {
    return false;
  }
  const err = error as { code?: unknown; message?: unknown; cause?: unknown };
  if (err.code === "42P01" || err.code === "42703") {
    return true;
  }
  const message = typeof err.message === "string" ? err.message : "";
  if (
    /relation "(?:assessment_human_signal|improvement_proposal)" does not exist/i.test(
      message,
    )
  ) {
    return true;
  }
  if (err.cause && err.cause !== error) {
    return isImprovementSchemaMissingError(err.cause);
  }
  return false;
}

function toSignalDto(row: AssessmentHumanSignal): AssessmentHumanSignalDto {
  return {
    id: row.id,
    userId: row.userId,
    assessmentRunId: row.assessmentRunId,
    templateAgentRunId: row.templateAgentRunId ?? null,
    signalType: row.signalType,
    editDistanceRatio:
      row.editDistanceRatio != null ? Number(row.editDistanceRatio) : null,
    overrideCount: row.overrideCount,
    citationIssueCount: row.citationIssueCount,
    details: row.details ?? {},
    createdAt: row.createdAt.toISOString(),
  };
}

function toProposalDto(row: ImprovementProposal): ImprovementProposalDto {
  return {
    id: row.id,
    userId: row.userId,
    workspaceId: row.workspaceId ?? null,
    templateId: row.templateId ?? null,
    packageId: row.packageId ?? null,
    targetKind: row.targetKind,
    failureBucket: row.failureBucket,
    title: row.title,
    rationale: row.rationale,
    evidenceRunIds: Array.isArray(row.evidenceRunIds) ? row.evidenceRunIds : [],
    proposedPayload: row.proposedPayload ?? {},
    status: row.status,
    decidedBy: row.decidedBy ?? null,
    decidedAt: row.decidedAt ? row.decidedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

async function safeAuditProposalEvent(input: {
  readonly tenantId: string;
  readonly workspaceId?: string | null;
  readonly eventName: string;
  readonly target: string;
  readonly payload: unknown;
}) {
  try {
    await appendExecutionAuditEvent({
      tenantId: input.tenantId,
      workspaceId: input.workspaceId ?? null,
      actorType: "human",
      actorId: input.tenantId,
      eventName: input.eventName,
      policyId: "improvement-governance",
      policyVersion: "1.0",
      verdict: "allow",
      riskClass: "workspace_write",
      actionDigest: createHash("sha256")
        .update(JSON.stringify(input.payload))
        .digest("hex"),
      provider: "policy",
      isolationClass: "trusted_internal",
      toolOrCmd: "improvement:decision",
      target: input.target,
      status: "ok",
    });
  } catch (err) {
    if (!isAuditSchemaMissingError(err)) {
      console.warn("Failed to append improvement audit receipt:", err);
    }
  }
}

export async function recordAssessmentHumanSignal(
  userId: string,
  input: {
    readonly assessmentRunId: string;
    readonly templateAgentRunId?: string | null;
    readonly signalType: HumanSignalType;
    readonly editDistanceRatio?: number | null;
    readonly overrideCount?: number;
    readonly citationIssueCount?: number;
    readonly details?: Record<string, unknown>;
  },
): Promise<AssessmentHumanSignalDto> {
  const [inserted] = await db
    .insert(assessmentHumanSignal)
    .values({
      id: `sig-${randomUUID()}`,
      userId,
      assessmentRunId: input.assessmentRunId,
      templateAgentRunId: input.templateAgentRunId ?? null,
      signalType: input.signalType,
      editDistanceRatio:
        input.editDistanceRatio != null
          ? Math.max(0, Math.min(1, input.editDistanceRatio)).toFixed(4)
          : null,
      overrideCount: Math.max(0, Math.floor(input.overrideCount ?? 0)),
      citationIssueCount: Math.max(
        0,
        Math.floor(input.citationIssueCount ?? 0),
      ),
      details: input.details ?? {},
    })
    .returning();

  return toSignalDto(inserted);
}

export async function listImprovementProposals(
  userId: string,
  filters?: {
    readonly status?: ProposalStatus;
    readonly failureBucket?: FailureBucket;
    readonly targetKind?: ProposalTargetKind;
    readonly limit?: number;
  },
): Promise<readonly ImprovementProposalDto[]> {
  const limit = Math.max(1, Math.min(100, filters?.limit ?? 50));
  const conditions = [eq(improvementProposal.userId, userId)];
  if (filters?.status) {
    conditions.push(eq(improvementProposal.status, filters.status));
  }
  if (filters?.failureBucket) {
    conditions.push(
      eq(improvementProposal.failureBucket, filters.failureBucket),
    );
  }
  if (filters?.targetKind) {
    conditions.push(eq(improvementProposal.targetKind, filters.targetKind));
  }

  const rows = await db
    .select()
    .from(improvementProposal)
    .where(and(...conditions))
    .orderBy(desc(improvementProposal.createdAt))
    .limit(limit);

  return rows.map(toProposalDto);
}

/**
 * Analyzes recent assessment runs, findings, human signals, and template agent
 * runs to create strictly `pending` improvement proposals requiring approval.
 */
export async function generateImprovementProposalsForTenant(
  userId: string,
  options?: {
    readonly minRecurrence?: number;
    readonly minCriticalRecurrence?: number;
  },
): Promise<{
  readonly createdCount: number;
  readonly proposals: readonly ImprovementProposalDto[];
}> {
  const recentRuns = await db
    .select()
    .from(assessmentRun)
    .where(eq(assessmentRun.userId, userId))
    .orderBy(desc(assessmentRun.createdAt))
    .limit(60);

  if (recentRuns.length === 0) {
    return { createdCount: 0, proposals: [] };
  }

  const runIds = recentRuns.map((r) => r.id);
  const runById = new Map(recentRuns.map((r) => [r.id, r]));

  const [findingRows, signalRows, tarRows] = await Promise.all([
    db
      .select()
      .from(assessmentFinding)
      .where(inArray(assessmentFinding.runId, runIds)),
    db
      .select()
      .from(assessmentHumanSignal)
      .where(
        and(
          eq(assessmentHumanSignal.userId, userId),
          inArray(assessmentHumanSignal.assessmentRunId, runIds),
        ),
      ),
    db
      .select({
        templateId: templateAgentRun.templateId,
        initialAssessmentId: templateAgentRun.initialAssessmentId,
        finalAssessmentId: templateAgentRun.finalAssessmentId,
      })
      .from(templateAgentRun)
      .where(eq(templateAgentRun.userId, userId))
      .catch(() => []),
  ]);

  const templateIdByRunId = new Map<string, string>();
  for (const tar of tarRows) {
    if (tar.initialAssessmentId) {
      templateIdByRunId.set(tar.initialAssessmentId, tar.templateId);
    }
    if (tar.finalAssessmentId) {
      templateIdByRunId.set(tar.finalAssessmentId, tar.templateId);
    }
  }

  const controlIds = Array.from(new Set(findingRows.map((f) => f.controlId)));
  const controlRows =
    controlIds.length > 0
      ? await db
          .select({
            id: standardControl.id,
            controlCode: standardControl.controlCode,
            severity: standardControl.severity,
          })
          .from(standardControl)
          .where(inArray(standardControl.id, controlIds))
      : [];
  const ctrlMap = new Map(controlRows.map((c) => [c.id, c]));

  const findingIds = findingRows.map((f) => f.id);
  const overrideCounts = new Map<string, number>();
  if (findingIds.length > 0) {
    const ovrRows = await db
      .select({ findingId: assessmentFindingOverride.findingId })
      .from(assessmentFindingOverride)
      .where(inArray(assessmentFindingOverride.findingId, findingIds));
    const findingRunMap = new Map(findingRows.map((f) => [f.id, f.runId]));
    for (const ovr of ovrRows) {
      const rId = findingRunMap.get(ovr.findingId);
      if (rId) {
        overrideCounts.set(rId, (overrideCounts.get(rId) ?? 0) + 1);
      }
    }
  }

  const candidateFindings = findingRows
    .filter(
      (f) =>
        f.verdict === "failed" ||
        f.verdict === "partial" ||
        f.verdict === "unassessable",
    )
    .map((f) => {
      const run = runById.get(f.runId);
      const ctrl = ctrlMap.get(f.controlId);
      return {
        runId: f.runId,
        workspaceId: run?.workspaceId ?? null,
        templateId: templateIdByRunId.get(f.runId) ?? null,
        packageId: f.packageId,
        controlId: f.controlId,
        controlCode: ctrl?.controlCode ?? f.controlId,
        severity: ctrl?.severity ?? "medium",
        verdict: f.verdict as "failed" | "partial" | "unassessable",
        failureBucket: f.failureBucket ?? null,
        gapDiagnosis: f.gapDiagnosis ?? null,
      };
    });

  const candidateSignals = signalRows.map((s) => {
    const run = runById.get(s.assessmentRunId);
    return {
      assessmentRunId: s.assessmentRunId,
      templateId: templateIdByRunId.get(s.assessmentRunId) ?? null,
      packageId: run?.packageIds?.[0] ?? null,
      workspaceId: run?.workspaceId ?? null,
      automatedScore: Number(run?.confidenceScore ?? 0),
      editDistanceRatio:
        s.editDistanceRatio != null ? Number(s.editDistanceRatio) : null,
      overrideCount:
        s.overrideCount + (overrideCounts.get(s.assessmentRunId) ?? 0),
      citationIssueCount: s.citationIssueCount,
    };
  });

  const synthesized = synthesizeImprovementProposals({
    findings: candidateFindings,
    signals: candidateSignals,
    minRecurrence: options?.minRecurrence,
    minCriticalRecurrence: options?.minCriticalRecurrence,
  });

  const existingPending = await db
    .select({ title: improvementProposal.title })
    .from(improvementProposal)
    .where(
      and(
        eq(improvementProposal.userId, userId),
        eq(improvementProposal.status, "pending"),
      ),
    );
  const existingTitles = new Set(existingPending.map((p) => p.title));

  const toInsert = synthesized.filter((p) => !existingTitles.has(p.title));
  if (toInsert.length === 0) {
    return { createdCount: 0, proposals: [] };
  }

  const insertedRows = await db
    .insert(improvementProposal)
    .values(
      toInsert.map((p) => ({
        id: `prop-${randomUUID()}`,
        userId,
        workspaceId: p.workspaceId,
        templateId: p.templateId,
        packageId: p.packageId,
        targetKind: p.targetKind,
        failureBucket: p.failureBucket,
        title: p.title,
        rationale: p.rationale,
        evidenceRunIds: [...p.evidenceRunIds],
        proposedPayload: { ...p.proposedPayload },
        status: "pending" as const,
      })),
    )
    .returning();

  return {
    createdCount: insertedRows.length,
    proposals: insertedRows.map(toProposalDto),
  };
}

export type ProposalDecisionAction =
  | "approve_to_memory"
  | "approve_create_draft"
  | "promote_experiment"
  | "graduate_winner"
  | "reject";

export async function decideImprovementProposal(
  userId: string,
  proposalId: string,
  input: {
    readonly action: ProposalDecisionAction;
    readonly experimentTrafficPct?: number;
  },
): Promise<ImprovementProposalDto> {
  const [proposal] = await db
    .select()
    .from(improvementProposal)
    .where(
      and(
        eq(improvementProposal.id, proposalId),
        eq(improvementProposal.userId, userId),
      ),
    )
    .limit(1);
  if (!proposal) {
    throw new Error("Improvement proposal not found.");
  }

  let nextStatus: ProposalStatus = proposal.status;
  const payload = proposal.proposedPayload ?? {};

  if (input.action === "reject") {
    nextStatus = "rejected";
  } else if (input.action === "approve_to_memory") {
    if (!proposal.workspaceId) {
      throw new Error(
        "Proposal has no target workspaceId for memory enrichment.",
      );
    }
    const key =
      typeof payload.memoryKey === "string" && payload.memoryKey.trim()
        ? payload.memoryKey.trim()
        : `proposal-${proposal.id.slice(0, 12)}`;
    const value =
      typeof payload.memoryValue === "string" && payload.memoryValue.trim()
        ? payload.memoryValue.trim()
        : proposal.rationale;

    await upsertWorkspaceMemoryItem(userId, {
      workspaceId: proposal.workspaceId,
      store: "semantic",
      kind: "constraint",
      key,
      value,
    });
    nextStatus = "approved";
  } else if (input.action === "approve_create_draft") {
    if (!proposal.templateId) {
      throw new Error("Proposal has no target templateId.");
    }
    const tpl = await getTemplateWithVersions(proposal.templateId, userId);
    if (!tpl) {
      throw new Error("Target template not found.");
    }
    const baseVer =
      tpl.versions.find((v) => v.id === tpl.activeVersionId) ?? tpl.versions[0];
    if (!baseVer) {
      throw new Error("Target template has no base version.");
    }
    const sectionNote =
      typeof payload.controlCode === "string"
        ? `\n\n## ${payload.controlCode} Evidence Requirement\n${proposal.rationale}\n`
        : `\n\n## Improvement Note\n${proposal.rationale}\n`;

    await createTemplateVersion(userId, tpl.id, {
      body: `${baseVer.body.trimEnd()}${sectionNote}`,
      parametersSchema: baseVer.parametersSchema,
      toolCalls: baseVer.toolCalls,
      hints: baseVer.hints,
      agentSpec: baseVer.agentSpec ?? null,
      rubric: baseVer.rubric ?? null,
      assessmentConfig: baseVer.assessmentConfig ?? null,
      changelog: `Draft from improvement proposal: ${proposal.title}`,
    });
    nextStatus = "approved";
  } else if (input.action === "promote_experiment") {
    if (!proposal.templateId) {
      throw new Error("Proposal has no target templateId.");
    }
    const tpl = await getTemplateWithVersions(proposal.templateId, userId);
    if (!tpl) {
      throw new Error("Target template not found.");
    }
    const candidate = tpl.versions[0];
    if (!candidate) {
      throw new Error("Target template has no candidate version.");
    }
    if (candidate.status === "draft") {
      // Promote only via experimentTrafficPct without replacing prior activeVersionId.
      const prevActiveId = tpl.activeVersionId;
      await publishTemplateVersion(userId, tpl.id, candidate.id);
      if (prevActiveId && prevActiveId !== candidate.id) {
        await updateTemplateExperiment(userId, tpl.id, {
          experimentVersionId: candidate.id,
          experimentTrafficPct: input.experimentTrafficPct ?? 20,
        });
        await publishTemplateVersion(userId, tpl.id, prevActiveId);
      }
    } else {
      await updateTemplateExperiment(userId, tpl.id, {
        experimentVersionId: candidate.id,
        experimentTrafficPct: input.experimentTrafficPct ?? 20,
      });
    }
    nextStatus = "promoted_experiment";
  } else if (input.action === "graduate_winner") {
    if (!proposal.templateId) {
      throw new Error("Proposal has no target templateId.");
    }
    const tpl = await getTemplateWithVersions(proposal.templateId, userId);
    if (!tpl || !tpl.experimentVersionId) {
      throw new Error("No active experiment version to graduate.");
    }
    await publishTemplateVersion(userId, tpl.id, tpl.experimentVersionId);
    await updateTemplateExperiment(userId, tpl.id, {
      experimentVersionId: null,
      experimentTrafficPct: 0,
    });
    nextStatus = "graduated";
  }

  const [updated] = await db
    .update(improvementProposal)
    .set({
      status: nextStatus,
      decidedBy: userId,
      decidedAt: new Date(),
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(improvementProposal.id, proposalId),
        eq(improvementProposal.userId, userId),
      ),
    )
    .returning();

  await safeAuditProposalEvent({
    tenantId: userId,
    workspaceId: proposal.workspaceId,
    eventName: `improvement.proposal.${input.action}`,
    target: proposal.id,
    payload: {
      proposalId: proposal.id,
      action: input.action,
      previousStatus: proposal.status,
      nextStatus,
      evidenceRunIds: proposal.evidenceRunIds,
    },
  });

  return toProposalDto(updated);
}

export type PortfolioAssuranceRow = {
  readonly runId: string;
  readonly subjectTitle: string;
  readonly sourceSystem: string;
  readonly overallVerdict: OverallVerdict;
  readonly confidenceLabel: string;
  readonly packageCount: number;
  readonly isStale: boolean;
  readonly createdAt: string;
};

export type PortfolioAssuranceSummary = {
  readonly totalRuns: number;
  readonly meetsCriteriaRate: number;
  readonly staleRunsCount: number;
  readonly openProposalsCount: number;
  readonly rows: readonly PortfolioAssuranceRow[];
};

export async function getPortfolioAssuranceMatrix(
  userId: string,
): Promise<PortfolioAssuranceSummary> {
  const [runs, openProposals] = await Promise.all([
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
      .where(eq(assessmentRun.userId, userId))
      .orderBy(desc(assessmentRun.createdAt))
      .limit(40),
    db
      .select({ id: improvementProposal.id })
      .from(improvementProposal)
      .where(
        and(
          eq(improvementProposal.userId, userId),
          eq(improvementProposal.status, "pending"),
        ),
      )
      .catch(() => []),
  ]);

  const totalRuns = runs.length;
  const meetsCount = runs.filter(
    (r) => r.run.overallVerdict === "meets_criteria",
  ).length;
  const staleRunsCount = runs.filter((r) => Boolean(r.status?.isStale)).length;

  return {
    totalRuns,
    meetsCriteriaRate:
      totalRuns > 0 ? Math.round((meetsCount / totalRuns) * 1000) / 10 : 0,
    staleRunsCount,
    openProposalsCount: openProposals.length,
    rows: runs.map(({ run, subject, status }) => ({
      runId: run.id,
      subjectTitle: subject.title,
      sourceSystem: subject.sourceSystem,
      overallVerdict: run.overallVerdict,
      confidenceLabel: run.confidenceLabel,
      packageCount: Array.isArray(run.packageIds) ? run.packageIds.length : 0,
      isStale: Boolean(status?.isStale),
      createdAt: run.createdAt.toISOString(),
    })),
  };
}

export async function scheduleContinuousReassessment(
  userId: string,
  input: {
    readonly workspaceId?: string | null;
    readonly title?: string;
    readonly cronExpression?: string;
    readonly maxCostUsd?: number;
  },
) {
  return createWorkspaceJob(userId, {
    workspaceId: input.workspaceId ?? null,
    kind: "schedule",
    title: input.title?.trim() || "Weekly continuous assurance reassessment",
    cronExpression: input.cronExpression?.trim() || "0 6 * * 1",
    runContract: {
      workspaceScope: input.workspaceId ?? null,
      isolationClass: "trusted_internal",
      maxTokens: 50_000,
      maxCostUsd: input.maxCostUsd ?? 1.0,
      maxIterations: 1,
      approvalGates: [],
    },
  });
}
