import {
  computeAssessmentFindingDrift,
  type FindingDriftResult,
} from "../assessment/drift.ts";
import type {
  AssessmentFindingRecord,
  EvidenceRef,
  OverallVerdict,
} from "../assessment/types.ts";
import {
  reconcilePerModelUsage,
  type ModelUsageEntry,
  type ReconciledUsageReport,
} from "../telemetry/model-usage.ts";
import type {
  ContextReadinessStatus,
  TemplateAgentSpec,
  TemplateAgentStopReason,
  TemplateContextContract,
  TemplateContextReadiness,
} from "./types.ts";

export const DEFAULT_MAX_REFINEMENT_LOOPS = 1;
export const HARD_MAX_REFINEMENT_LOOPS = 2;
export const DEFAULT_AGENT_MAX_COST_USD = 1.0;
export const DEFAULT_AGENT_MAX_TOKENS = 60_000;

export function normalizeTemplateAgentSpec(
  spec: Partial<TemplateAgentSpec> | null | undefined,
): TemplateAgentSpec {
  const rawLoops =
    typeof spec?.maxRefinementLoops === "number" &&
    Number.isFinite(spec.maxRefinementLoops)
      ? Math.floor(spec.maxRefinementLoops)
      : DEFAULT_MAX_REFINEMENT_LOOPS;
  const maxRefinementLoops = Math.max(
    0,
    Math.min(HARD_MAX_REFINEMENT_LOOPS, rawLoops),
  );

  const maxCostUsd =
    typeof spec?.maxCostUsd === "number" &&
    Number.isFinite(spec.maxCostUsd) &&
    spec.maxCostUsd > 0
      ? spec.maxCostUsd
      : DEFAULT_AGENT_MAX_COST_USD;

  const maxTokens =
    typeof spec?.maxTokens === "number" &&
    Number.isFinite(spec.maxTokens) &&
    spec.maxTokens > 0
      ? Math.floor(spec.maxTokens)
      : DEFAULT_AGENT_MAX_TOKENS;

  const targetMaturityLevel =
    typeof spec?.targetMaturityLevel === "number" &&
    Number.isFinite(spec.targetMaturityLevel)
      ? Math.max(1, Math.min(5, Math.floor(spec.targetMaturityLevel)))
      : null;

  return {
    mode: spec?.mode === "template_agent" ? "template_agent" : "prompt",
    targetArtifactKind: spec?.targetArtifactKind ?? "document",
    contextContract: spec?.contextContract ?? null,
    executionSpec: spec?.executionSpec ?? null,
    outputContract: spec?.outputContract ?? null,
    applicableStandardIds: Array.isArray(spec?.applicableStandardIds)
      ? Array.from(
          new Set(
            spec.applicableStandardIds
              .map((id) => id.trim())
              .filter((id) => id.length > 0),
          ),
        )
      : [],
    targetMaturityLevel,
    maxRefinementLoops,
    maxCostUsd,
    maxTokens,
    passPolicy:
      spec?.passPolicy === "conditional_allowed"
        ? "conditional_allowed"
        : "meets_criteria",
  };
}

function normalizeKey(value: string): string {
  return value.trim().toLowerCase();
}

function folderMatchesRequirement(
  availableFolderPaths: readonly string[],
  requiredPattern: string,
): boolean {
  const cleanPattern = requiredPattern.trim().replace(/\/\*+$/, "");
  if (!cleanPattern) return true;
  const normalizedPrefix = cleanPattern.startsWith("/")
    ? cleanPattern
    : `/${cleanPattern}`;
  return availableFolderPaths.some((folder) => {
    const normalizedFolder = folder.startsWith("/") ? folder : `/${folder}`;
    return (
      normalizedFolder === normalizedPrefix ||
      normalizedFolder.startsWith(`${normalizedPrefix}/`)
    );
  });
}

/**
 * Step 4 pre-flight context readiness check before drafting any deliverable.
 */
export function evaluateContextReadiness(input: {
  readonly contextContract?: TemplateContextContract | null;
  readonly availableMemoryKeys?: readonly string[];
  readonly availableFolderPaths?: readonly string[];
  readonly availableAttachmentMimes?: readonly string[];
  readonly unresolvedDisputeCount?: number;
  readonly staleInputIds?: readonly string[];
}): TemplateContextReadiness {
  const contract = input.contextContract;
  const memoryKeys = new Set(
    (input.availableMemoryKeys ?? []).map((key) => normalizeKey(key)),
  );
  const folders = input.availableFolderPaths ?? [];
  const mimes = new Set(
    (input.availableAttachmentMimes ?? []).map((mime) => normalizeKey(mime)),
  );

  const missingInputs: string[] = [];
  const requiredMemoryKeys = contract?.requiredMemoryKeys ?? [];
  const requiredFolderPaths = contract?.requiredFolderPaths ?? [];
  const requiredAttachmentMimes = contract?.requiredAttachmentMimes ?? [];
  const totalChecks =
    requiredMemoryKeys.length +
    requiredFolderPaths.length +
    requiredAttachmentMimes.length;

  for (const key of requiredMemoryKeys) {
    if (!key.trim()) continue;
    if (!memoryKeys.has(normalizeKey(key))) {
      missingInputs.push(`memory:${key.trim()}`);
    }
  }

  for (const folder of requiredFolderPaths) {
    if (!folder.trim()) continue;
    if (!folderMatchesRequirement(folders, folder)) {
      missingInputs.push(`folder:${folder.trim()}`);
    }
  }

  for (const mime of requiredAttachmentMimes) {
    if (!mime.trim()) continue;
    const normMime = normalizeKey(mime);
    const matched =
      mimes.has(normMime) ||
      (normMime.endsWith("/*") &&
        Array.from(mimes).some((m) =>
          m.startsWith(normMime.slice(0, normMime.length - 1)),
        ));
    if (!matched) {
      missingInputs.push(`attachment_mime:${mime.trim()}`);
    }
  }

  const staleInputs = Array.from(
    new Set((input.staleInputIds ?? []).filter((id) => id.trim().length > 0)),
  );
  const disputeCount = Math.max(0, input.unresolvedDisputeCount ?? 0);
  const contradictions =
    disputeCount > 0
      ? [`${disputeCount} unresolved upstream dispute(s) detected.`]
      : [];

  const satisfiedChecks = Math.max(0, totalChecks - missingInputs.length);
  const baseScore = totalChecks > 0 ? satisfiedChecks / totalChecks : 1;
  const stalePenalty = Math.min(0.25, staleInputs.length * 0.1);
  const disputePenalty = Math.min(0.3, disputeCount * 0.15);
  const score =
    Math.round(Math.max(0, Math.min(1, baseScore - stalePenalty - disputePenalty)) * 10000) /
    10000;

  const blockOnMissing = contract?.blockOnMissingRequired ?? true;
  let status: ContextReadinessStatus;
  if ((missingInputs.length > 0 && blockOnMissing) || disputeCount > 0) {
    status = "blocked";
  } else if (missingInputs.length > 0 || staleInputs.length > 0) {
    status = "gaps_detected";
  } else {
    status = "ready";
  }

  return {
    score,
    status,
    missingInputs,
    staleInputs,
    contradictions,
  };
}

export type IsolatedCriticPayload = {
  readonly subjectTitle: string;
  readonly subjectText: string;
  readonly controlIds: readonly string[];
  readonly evidenceRefs: readonly EvidenceRef[];
};

/**
 * Enforces generator/evaluator separation by constructing a fresh critic
 * payload that contains strictly the deliverable text, target controls, and
 * evidence references — stripping writer chain-of-thought, prompts, or notes.
 */
export function buildIsolatedCriticPayload(input: {
  readonly subjectTitle: string;
  readonly subjectText: string;
  readonly controlIds: readonly string[];
  readonly evidenceRefs?: readonly EvidenceRef[];
  readonly writerChainOfThought?: unknown;
  readonly writerPrompt?: unknown;
  readonly draftNotes?: unknown;
  readonly scratchpad?: unknown;
}): IsolatedCriticPayload {
  // Explicitly drop writerChainOfThought, writerPrompt, draftNotes, and scratchpad.
  return {
    subjectTitle: input.subjectTitle,
    subjectText: input.subjectText,
    controlIds: [...input.controlIds],
    evidenceRefs: input.evidenceRefs ? [...input.evidenceRefs] : [],
  };
}

export function shouldContinueRefinement(input: {
  readonly overallVerdict: OverallVerdict;
  readonly findings: readonly AssessmentFindingRecord[];
  readonly passPolicy: "meets_criteria" | "conditional_allowed";
  readonly iterationCount: number;
  readonly maxRefinementLoops: number;
  readonly remainingBudgetUsd: number;
  readonly estimatedNextLoopCostUsd: number;
  readonly missingRequiredInput?: boolean;
}): {
  readonly continue: boolean;
  readonly stopReason: TemplateAgentStopReason | null;
  readonly reason: string;
} {
  if (
    input.overallVerdict === "meets_criteria" ||
    (input.passPolicy === "conditional_allowed" &&
      input.overallVerdict === "conditional_remediation_required")
  ) {
    return {
      continue: false,
      stopReason: "passed",
      reason: `Assessment satisfied pass policy (${input.overallVerdict}).`,
    };
  }

  if (
    input.missingRequiredInput ||
    input.findings.some((f) => f.failureBucket === "evidence_conflict")
  ) {
    return {
      continue: false,
      stopReason: "awaiting_human_input",
      reason:
        "Remediation encountered an evidence conflict or missing required input; halting instead of fabricating content.",
    };
  }

  if (input.iterationCount >= input.maxRefinementLoops) {
    return {
      continue: false,
      stopReason: "max_loops_reached",
      reason: `Reached maxRefinementLoops (${input.maxRefinementLoops}).`,
    };
  }

  if (input.remainingBudgetUsd < input.estimatedNextLoopCostUsd) {
    return {
      continue: false,
      stopReason: "budget_cap_reached",
      reason: `Remaining budget ($${input.remainingBudgetUsd.toFixed(4)}) is below estimated next loop cost ($${input.estimatedNextLoopCostUsd.toFixed(4)}).`,
    };
  }

  return {
    continue: true,
    stopReason: null,
    reason: `Proceeding to refinement iteration ${input.iterationCount + 1}.`,
  };
}

export type ClosedLoopDraftResult = {
  readonly artifactId: string;
  readonly versionId: string;
  readonly subjectTitle: string;
  readonly subjectText: string;
  readonly evidenceRefs?: readonly EvidenceRef[];
  readonly usageEntries?: readonly ModelUsageEntry[];
};

export type ClosedLoopAssessmentResult = {
  readonly assessmentId: string;
  readonly overallVerdict: OverallVerdict;
  readonly findings: readonly AssessmentFindingRecord[];
  readonly usageEntries?: readonly ModelUsageEntry[];
};

export type ClosedLoopExecutionResult = {
  readonly contextReadiness: TemplateContextReadiness;
  readonly artifactId: string | null;
  readonly initialVersionId: string | null;
  readonly finalVersionId: string | null;
  readonly initialAssessmentId: string | null;
  readonly finalAssessmentId: string | null;
  readonly initialAssessment: ClosedLoopAssessmentResult | null;
  readonly finalAssessment: ClosedLoopAssessmentResult | null;
  readonly refinementIterations: number;
  readonly stopReason: TemplateAgentStopReason;
  readonly stopExplanation: string;
  readonly drift: FindingDriftResult | null;
  readonly usageReport: ReconciledUsageReport;
};

/**
 * Pure 10-step closed-loop orchestrator for Template Agents:
 * pre-flight readiness -> immutable v1 draft -> isolated critic assessment ->
 * budget-bounded vN -> v(N+1) remediation -> independent reassessment & drift.
 */
export async function runClosedLoopTemplateAgent(input: {
  readonly agentSpec: Partial<TemplateAgentSpec> | null | undefined;
  readonly readiness: TemplateContextReadiness;
  readonly allowProceedWithGaps?: boolean;
  readonly controlIds: readonly string[];
  readonly estimatedLoopCostUsd?: number;
  readonly generateInitialDraft: () => Promise<ClosedLoopDraftResult>;
  readonly assessVersion: (
    draft: ClosedLoopDraftResult,
    criticPayload: IsolatedCriticPayload,
    previousAssessmentId: string | null,
  ) => Promise<ClosedLoopAssessmentResult>;
  readonly generateRemediationDraft: (ctx: {
    readonly artifactId: string;
    readonly previousVersionId: string;
    readonly previousText: string;
    readonly findings: readonly AssessmentFindingRecord[];
    readonly iteration: number;
  }) => Promise<ClosedLoopDraftResult>;
}): Promise<ClosedLoopExecutionResult> {
  const spec = normalizeTemplateAgentSpec(input.agentSpec);
  const allUsage: ModelUsageEntry[] = [];
  const estimatedLoopCostUsd = input.estimatedLoopCostUsd ?? 0.05;

  // Step 4 gate: block before drafting when required context is missing/conflicted.
  if (input.readiness.status === "blocked" && !input.allowProceedWithGaps) {
    return {
      contextReadiness: input.readiness,
      artifactId: null,
      initialVersionId: null,
      finalVersionId: null,
      initialAssessmentId: null,
      finalAssessmentId: null,
      initialAssessment: null,
      finalAssessment: null,
      refinementIterations: 0,
      stopReason: "awaiting_human_input",
      stopExplanation:
        input.readiness.missingInputs.length > 0
          ? `Missing required context: ${input.readiness.missingInputs.join(", ")}.`
          : input.readiness.contradictions.join(" "),
      drift: null,
      usageReport: reconcilePerModelUsage([]),
    };
  }

  // Step 5: Generate immutable v1 deliverable.
  const initialDraft = await input.generateInitialDraft();
  if (initialDraft.usageEntries) {
    allUsage.push(...initialDraft.usageEntries);
  }

  // Steps 6-8: Assess v1 inside an isolated critic payload.
  const initialCriticPayload = buildIsolatedCriticPayload({
    subjectTitle: initialDraft.subjectTitle,
    subjectText: initialDraft.subjectText,
    controlIds: input.controlIds,
    evidenceRefs: initialDraft.evidenceRefs,
  });
  const initialAssessment = await input.assessVersion(
    initialDraft,
    initialCriticPayload,
    null,
  );
  if (initialAssessment.usageEntries) {
    allUsage.push(...initialAssessment.usageEntries);
  }

  let currentDraft = initialDraft;
  let currentAssessment = initialAssessment;
  let iterations = 0;
  let stopReason: TemplateAgentStopReason = "passed";
  let stopExplanation = "Completed.";

  // Steps 9-10: Budget-bounded refinement & independent reassessment.
  while (true) {
    const spentUsd = reconcilePerModelUsage(allUsage).totalCostUsd;
    const remainingBudgetUsd = Math.max(0, (spec.maxCostUsd ?? DEFAULT_AGENT_MAX_COST_USD) - spentUsd);

    const decision = shouldContinueRefinement({
      overallVerdict: currentAssessment.overallVerdict,
      findings: currentAssessment.findings,
      passPolicy: spec.passPolicy ?? "meets_criteria",
      iterationCount: iterations,
      maxRefinementLoops: spec.maxRefinementLoops,
      remainingBudgetUsd,
      estimatedNextLoopCostUsd: estimatedLoopCostUsd,
    });

    if (!decision.continue) {
      stopReason = decision.stopReason ?? "max_loops_reached";
      stopExplanation = decision.reason;
      break;
    }

    iterations += 1;
    const nextDraft = await input.generateRemediationDraft({
      artifactId: currentDraft.artifactId,
      previousVersionId: currentDraft.versionId,
      previousText: currentDraft.subjectText,
      findings: currentAssessment.findings,
      iteration: iterations,
    });
    if (nextDraft.usageEntries) {
      allUsage.push(...nextDraft.usageEntries);
    }

    const nextCriticPayload = buildIsolatedCriticPayload({
      subjectTitle: nextDraft.subjectTitle,
      subjectText: nextDraft.subjectText,
      controlIds: input.controlIds,
      evidenceRefs: nextDraft.evidenceRefs,
    });
    const nextAssessment = await input.assessVersion(
      nextDraft,
      nextCriticPayload,
      currentAssessment.assessmentId,
    );
    if (nextAssessment.usageEntries) {
      allUsage.push(...nextAssessment.usageEntries);
    }

    currentDraft = nextDraft;
    currentAssessment = nextAssessment;
  }

  const drift =
    currentAssessment.assessmentId !== initialAssessment.assessmentId
      ? computeAssessmentFindingDrift(
          initialAssessment.findings,
          currentAssessment.findings,
        )
      : null;

  return {
    contextReadiness: input.readiness,
    artifactId: initialDraft.artifactId,
    initialVersionId: initialDraft.versionId,
    finalVersionId: currentDraft.versionId,
    initialAssessmentId: initialAssessment.assessmentId,
    finalAssessmentId: currentAssessment.assessmentId,
    initialAssessment,
    finalAssessment: currentAssessment,
    refinementIterations: iterations,
    stopReason,
    stopExplanation,
    drift,
    usageReport: reconcilePerModelUsage(allUsage),
  };
}
