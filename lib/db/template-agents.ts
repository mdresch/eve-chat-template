import { createHash, randomUUID } from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import type { FindingDriftResult } from "@/lib/assessment/drift";
import type { WorkspaceArtifactContent } from "@/lib/canvas/types";
import {
  checkpointArtifactVersion,
  createArtifact,
  isArtifactSchemaMissingError,
  listRecentArtifactsByUser,
} from "@/lib/db/artifacts";
import {
  createAndExecuteAssessment,
  isAssessmentSchemaMissingError,
  type AssessmentRunDetailDto,
} from "@/lib/db/assessments";
import {
  appendExecutionAuditEvent,
  isAuditSchemaMissingError,
} from "@/lib/db/audit";
import { db } from "@/lib/db/client";
import {
  createWorkspaceJob,
  updateWorkspaceJobProgress,
} from "@/lib/db/jobs";
import {
  templateAgentRun,
  type TemplateAgentRun,
} from "@/lib/db/schema";
import { getTemplateWithVersions } from "@/lib/db/templates";
import { listWorkspaceMemory } from "@/lib/db/workspaces";
import {
  evaluateContextReadiness,
  normalizeTemplateAgentSpec,
  runClosedLoopTemplateAgent,
} from "@/lib/templates/agent-loop";
import { BUILTIN_TEMPLATE_BLOCKS } from "@/lib/templates/blocks";
import { buildTemplateContext } from "@/lib/templates/context";
import { renderTemplate } from "@/lib/templates/engine";
import { selectTemplateVersionForRun } from "@/lib/templates/execution";
import type {
  TemplateAgentRunDto,
  TemplateTargetArtifactKind,
} from "@/lib/templates/types";

export function isTemplateAgentSchemaMissingError(error: unknown): boolean {
  if (!error || typeof error !== "object") {
    return false;
  }
  const err = error as { code?: unknown; message?: unknown; cause?: unknown };
  if (err.code === "42P01" || err.code === "42703") {
    return true;
  }
  const message = typeof err.message === "string" ? err.message : "";
  if (
    /relation "template_agent_run" does not exist/i.test(message) ||
    /column "(?:agent_spec|rubric|assessment_config)" does not exist/i.test(
      message,
    )
  ) {
    return true;
  }
  if (err.cause && err.cause !== error) {
    return isTemplateAgentSchemaMissingError(err.cause);
  }
  return false;
}

function toTemplateAgentRunDto(row: TemplateAgentRun): TemplateAgentRunDto {
  return {
    id: row.id,
    userId: row.userId,
    workspaceId: row.workspaceId ?? null,
    templateId: row.templateId,
    templateVersionId: row.templateVersionId,
    variant: row.variant,
    jobId: row.jobId ?? null,
    contextReadiness: row.contextReadiness,
    artifactId: row.artifactId ?? null,
    initialVersionId: row.initialVersionId ?? null,
    finalVersionId: row.finalVersionId ?? null,
    initialAssessmentId: row.initialAssessmentId ?? null,
    finalAssessmentId: row.finalAssessmentId ?? null,
    refinementIterations: row.refinementIterations,
    stopReason: row.stopReason ?? null,
    totalCostUsd: Number(row.totalCostUsd ?? 0),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function listTemplateAgentRuns(
  userId: string,
  filters?: {
    readonly templateId?: string;
    readonly limit?: number;
  },
): Promise<readonly TemplateAgentRunDto[]> {
  const limit = Math.max(1, Math.min(100, filters?.limit ?? 20));
  const conditions = [eq(templateAgentRun.userId, userId)];
  if (filters?.templateId) {
    conditions.push(eq(templateAgentRun.templateId, filters.templateId));
  }

  const rows = await db
    .select()
    .from(templateAgentRun)
    .where(and(...conditions))
    .orderBy(desc(templateAgentRun.createdAt))
    .limit(limit);

  return rows.map(toTemplateAgentRunDto);
}

function buildInitialArtifactContent(
  kind: TemplateTargetArtifactKind,
  title: string,
  renderedBody: string,
): WorkspaceArtifactContent {
  if (kind === "sheet") {
    const lines = renderedBody
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
      .slice(0, 40);
    const cells: Record<string, { raw: string }> = {
      A1: { raw: "Section" },
      B1: { raw: "Content" },
    };
    lines.forEach((line, idx) => {
      cells[`A${idx + 2}`] = { raw: `Line ${idx + 1}` };
      cells[`B${idx + 2}`] = { raw: line };
    });
    return {
      kind: "sheet",
      sheets: [
        {
          id: "sheet-1",
          name: title.slice(0, 32) || "Template Output",
          columns: [{ key: "A" }, { key: "B" }],
          cells,
        },
      ],
    };
  }

  if (kind === "slides") {
    return {
      kind: "slides",
      theme: { id: "clean-light" },
      slides: [
        {
          id: "slide-1",
          layout: "title",
          title,
          blocks: [{ id: "b-1", type: "text", markdown: renderedBody }],
        },
      ],
    };
  }

  if (kind === "board") {
    const items = renderedBody
      .split(/\r?\n/)
      .map((l) => l.replace(/^[-*#]+\s*/, "").trim())
      .filter(Boolean)
      .slice(0, 12)
      .map((text, idx) => ({
        id: `item-${idx + 1}`,
        columnId: "todo",
        title: text.slice(0, 120),
      }));
    return {
      kind: "board",
      view: "kanban",
      columns: [
        { id: "todo", title: "To Do" },
        { id: "doing", title: "In Progress" },
        { id: "done", title: "Done" },
      ],
      items,
    };
  }

  return {
    kind: "document",
    markdown: renderedBody,
  };
}

function buildRemediationAppendix(
  previousText: string,
  findings: readonly {
    readonly controlCode?: string;
    readonly verdict: string;
    readonly gapDiagnosis?: string | null;
    readonly remediation?: string | null;
  }[],
  iteration: number,
): string {
  const gaps = findings.filter(
    (f) => f.verdict !== "satisfied" && f.verdict !== "not_applicable",
  );
  if (gaps.length === 0) {
    return previousText;
  }

  const sections = gaps.map((gap) => {
    const code = gap.controlCode ?? "Control";
    const guidance =
      gap.remediation ??
      gap.gapDiagnosis ??
      "Address outstanding control evidence requirements.";
    return `### Remediation: ${code}\n\n${guidance}\n`;
  });

  return [
    previousText.trimEnd(),
    "",
    `## Remediation Pass ${iteration}`,
    "",
    ...sections,
  ].join("\n");
}

export type ExecuteTemplateAgentResult = {
  readonly run: TemplateAgentRunDto;
  readonly initialAssessment: AssessmentRunDetailDto | null;
  readonly finalAssessment: AssessmentRunDetailDto | null;
  readonly drift: FindingDriftResult | null;
  readonly artifactId: string | null;
  readonly stopExplanation: string;
};

export async function executeTemplateAgentRun(
  userId: string,
  input: {
    readonly templateId: string;
    readonly versionId?: string | null;
    readonly workspaceId?: string | null;
    readonly title?: string | null;
    readonly params?: Record<string, unknown>;
    readonly packageSlugs?: readonly string[];
    readonly packageIds?: readonly string[];
    readonly allowProceedWithGaps?: boolean;
    readonly trackJob?: boolean;
  },
): Promise<ExecuteTemplateAgentResult> {
  const template = await getTemplateWithVersions(input.templateId, userId);
  if (!template) {
    throw new Error("Template not found.");
  }

  let selectedVersion = input.versionId
    ? template.versions.find((v) => v.id === input.versionId) ?? null
    : null;
  let variant: "active" | "experiment" = "active";

  if (!selectedVersion) {
    const chosen = selectTemplateVersionForRun(template);
    if (!chosen) {
      selectedVersion = template.versions[0] ?? null;
      variant = "active";
    } else {
      selectedVersion = chosen.version;
      variant = chosen.variant;
    }
  }

  if (!selectedVersion) {
    throw new Error("Template has no version to execute.");
  }

  const spec = normalizeTemplateAgentSpec(selectedVersion.agentSpec);
  const effectivePackageIds =
    input.packageIds && input.packageIds.length > 0
      ? input.packageIds
      : spec.applicableStandardIds;
  const effectivePackageSlugs =
    effectivePackageIds.length === 0
      ? input.packageSlugs && input.packageSlugs.length > 0
        ? input.packageSlugs
        : ["iso-42001", "nist-ai-rmf", "eu-ai-act"]
      : undefined;

  // Gather real workspace memory keys & library folder paths for pre-flight readiness.
  const [memoryItems, recentArtifacts] = await Promise.all([
    input.workspaceId
      ? listWorkspaceMemory(userId, input.workspaceId).catch(() => [])
      : Promise.resolve([]),
    listRecentArtifactsByUser(userId, 50).catch((err) => {
      if (isArtifactSchemaMissingError(err)) return [];
      throw err;
    }),
  ]);

  const readiness = evaluateContextReadiness({
    contextContract: spec.contextContract,
    availableMemoryKeys: memoryItems.map((m) => m.key),
    availableFolderPaths: recentArtifacts.map((a) => a.folderPath ?? "/"),
    availableAttachmentMimes: [],
    unresolvedDisputeCount: 0,
    staleInputIds: [],
  });

  const baseContext = buildTemplateContext({ params: input.params });
  const evalContext: Record<string, unknown> = {
    ...baseContext,
    ...baseContext.params,
  };
  const rendered = renderTemplate(selectedVersion.body, evalContext, {
    mode: "lenient",
    partials: BUILTIN_TEMPLATE_BLOCKS,
  });

  const deliverableTitle =
    input.title?.trim() ||
    `${template.name} (v${selectedVersion.versionNumber})`;

  let jobId: string | null = null;
  if (input.trackJob) {
    const job = await createWorkspaceJob(userId, {
      workspaceId: input.workspaceId ?? null,
      kind: "agent_run",
      title: `Template agent: ${deliverableTitle}`,
      runContract: {
        workspaceScope: input.workspaceId ?? null,
        isolationClass: "trusted_internal",
        maxTokens: spec.maxTokens,
        maxCostUsd: spec.maxCostUsd,
        maxIterations: spec.maxRefinementLoops + 1,
        approvalGates: [],
      },
      progressTotal: spec.maxRefinementLoops + 1,
    });
    jobId = job.id;
  }

  const assessmentDetailsById = new Map<string, AssessmentRunDetailDto>();
  const targetKind: TemplateTargetArtifactKind = spec.targetArtifactKind;

  const loopResult = await runClosedLoopTemplateAgent({
    agentSpec: spec,
    readiness,
    allowProceedWithGaps: input.allowProceedWithGaps,
    controlIds: [],
    estimatedLoopCostUsd: 0.02,
    async generateInitialDraft() {
      const content = buildInitialArtifactContent(
        targetKind,
        deliverableTitle,
        rendered.output,
      );
      const artifact = await createArtifact(userId, {
        workspaceId: input.workspaceId ?? null,
        kind: targetKind,
        title: deliverableTitle,
        content,
        author: "eve",
        summary: `Template agent "${template.slug}" v${selectedVersion.versionNumber} initial draft`,
        provenance: {
          actorType: "agent",
          actorId: `template:${template.slug}@v${selectedVersion.versionNumber}`,
        },
      });
      const v1 = artifact.versions[0];
      return {
        artifactId: artifact.id,
        versionId: v1?.id ?? artifact.activeVersionId ?? "",
        subjectTitle: artifact.title,
        subjectText: rendered.output,
      };
    },
    async assessVersion(draft) {
      const assessed = await createAndExecuteAssessment(userId, {
        workspaceId: input.workspaceId ?? null,
        subjectKind: "workspace_artifact",
        sourceSystem: "eve",
        title: draft.subjectTitle,
        internalArtifactId: draft.artifactId,
        internalVersionId: draft.versionId,
        packageIds:
          effectivePackageIds.length > 0 ? effectivePackageIds : undefined,
        packageSlugs: effectivePackageSlugs,
        rubricVersion: selectedVersion.rubric?.rubricVersion ?? "1.1",
        targetMaturityLevel: spec.targetMaturityLevel ?? null,
      }).catch((err) => {
        if (isAssessmentSchemaMissingError(err)) {
          throw new Error(
            "Assessment schema (0014) is required before running Template Agents.",
          );
        }
        throw err;
      });
      assessmentDetailsById.set(assessed.detail.run.id, assessed.detail);
      return {
        assessmentId: assessed.detail.run.id,
        overallVerdict: assessed.detail.effectiveHardGate.overallVerdict,
        findings: assessed.detail.findings,
      };
    },
    async generateRemediationDraft(ctx) {
      const remediatedText = buildRemediationAppendix(
        ctx.previousText,
        ctx.findings,
        ctx.iteration,
      );
      const nextContent = buildInitialArtifactContent(
        targetKind,
        deliverableTitle,
        remediatedText,
      );
      const updated = await checkpointArtifactVersion(userId, {
        artifactId: ctx.artifactId,
        content: nextContent,
        author: "eve",
        summary: `Template agent remediation pass ${ctx.iteration}`,
        provenance: {
          actorType: "agent",
          actorId: `template:${template.slug}@v${selectedVersion.versionNumber}`,
        },
      });
      const latestVer = updated.versions[0];
      return {
        artifactId: updated.id,
        versionId: latestVer?.id ?? updated.activeVersionId ?? "",
        subjectTitle: updated.title,
        subjectText: remediatedText,
      };
    },
  });

  const runId = `tar-${randomUUID()}`;
  const [inserted] = await db
    .insert(templateAgentRun)
    .values({
      id: runId,
      userId,
      workspaceId: input.workspaceId ?? null,
      templateId: template.id,
      templateVersionId: selectedVersion.id,
      variant,
      jobId,
      contextReadiness: loopResult.contextReadiness,
      artifactId: loopResult.artifactId,
      initialVersionId: loopResult.initialVersionId,
      finalVersionId: loopResult.finalVersionId,
      initialAssessmentId: loopResult.initialAssessmentId,
      finalAssessmentId: loopResult.finalAssessmentId,
      refinementIterations: loopResult.refinementIterations,
      stopReason: loopResult.stopReason,
      totalCostUsd: loopResult.usageReport.totalCostUsd.toFixed(6),
    })
    .returning();

  if (jobId) {
    await updateWorkspaceJobProgress(userId, jobId, {
      status:
        loopResult.stopReason === "failed"
          ? "failed"
          : loopResult.stopReason === "awaiting_human_input"
            ? "waiting_approval"
            : "succeeded",
      progressCurrent: loopResult.refinementIterations + 1,
      progressTotal: spec.maxRefinementLoops + 1,
      costUsdEstimated: loopResult.usageReport.totalCostUsd,
      outputArtifactIds: loopResult.artifactId ? [loopResult.artifactId] : [],
    }).catch(() => {});
  }

  await appendExecutionAuditEvent({
    tenantId: userId,
    workspaceId: input.workspaceId ?? null,
    runId,
    actorType: "agent",
    actorId: `template:${template.slug}@v${selectedVersion.versionNumber}`,
    eventName: "template_agent.completed",
    policyId: "template-agent-governance",
    policyVersion: "1.0",
    verdict: "allow",
    riskClass: "workspace_write",
    actionDigest: createHash("sha256")
      .update(
        JSON.stringify({
          runId,
          templateId: template.id,
          stopReason: loopResult.stopReason,
          artifactId: loopResult.artifactId,
        }),
      )
      .digest("hex"),
    provider: "policy",
    isolationClass: "trusted_internal",
    toolOrCmd: "template_agent:run",
    target: template.id,
    status: loopResult.stopReason === "failed" ? "error" : "ok",
    producedArtifactVersions: loopResult.finalVersionId
      ? [loopResult.finalVersionId]
      : [],
  }).catch((err) => {
    if (!isAuditSchemaMissingError(err)) {
      console.warn("Failed to append template agent audit receipt:", err);
    }
  });

  return {
    run: toTemplateAgentRunDto(inserted),
    initialAssessment: loopResult.initialAssessmentId
      ? assessmentDetailsById.get(loopResult.initialAssessmentId) ?? null
      : null,
    finalAssessment: loopResult.finalAssessmentId
      ? assessmentDetailsById.get(loopResult.finalAssessmentId) ?? null
      : null,
    drift: loopResult.drift,
    artifactId: loopResult.artifactId,
    stopExplanation: loopResult.stopExplanation,
  };
}
