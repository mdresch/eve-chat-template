import {
  computeDocumentSemanticDiff,
  computeSheetSemanticDiff,
} from "../canvas/semantic-diff.ts";
import type {
  DocumentCanvasContent,
  SheetCanvasContent,
} from "../canvas/types.ts";
import type { FailureBucket } from "./types.ts";

export const HUMAN_SIGNAL_TYPES = [
  "human_edit_distance",
  "finding_override",
  "citation_feedback",
  "publish_outcome",
] as const;
export type HumanSignalType = (typeof HUMAN_SIGNAL_TYPES)[number];

export const PROPOSAL_TARGET_KINDS = [
  "workspace_memory",
  "template_version",
  "rubric_calibration",
  "evidence_request",
] as const;
export type ProposalTargetKind = (typeof PROPOSAL_TARGET_KINDS)[number];

export const PROPOSAL_STATUSES = [
  "pending",
  "approved",
  "rejected",
  "promoted_experiment",
  "graduated",
] as const;
export type ProposalStatus = (typeof PROPOSAL_STATUSES)[number];

export type AssessmentHumanSignalDto = {
  readonly id: string;
  readonly userId: string;
  readonly assessmentRunId: string;
  readonly templateAgentRunId: string | null;
  readonly signalType: HumanSignalType;
  readonly editDistanceRatio: number | null;
  readonly overrideCount: number;
  readonly citationIssueCount: number;
  readonly details: Readonly<Record<string, unknown>>;
  readonly createdAt: string;
};

export type ImprovementProposalDto = {
  readonly id: string;
  readonly userId: string;
  readonly workspaceId: string | null;
  readonly templateId: string | null;
  readonly packageId: string | null;
  readonly targetKind: ProposalTargetKind;
  readonly failureBucket: FailureBucket;
  readonly title: string;
  readonly rationale: string;
  readonly evidenceRunIds: readonly string[];
  readonly proposedPayload: Readonly<Record<string, unknown>>;
  readonly status: ProposalStatus;
  readonly decidedBy: string | null;
  readonly decidedAt: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
};

export type HumanEditDistanceResult = {
  readonly editDistanceRatio: number;
  readonly summary: string;
  readonly changedUnits: number;
  readonly totalUnits: number;
};

function round4(value: number): number {
  return Math.round(Math.max(0, Math.min(1, value)) * 10000) / 10000;
}

/**
 * Computes a normalized human edit-distance ratio (`0..1`) between two document
 * or sheet snapshots using `computeDocumentSemanticDiff` / `computeSheetSemanticDiff`.
 */
export function computeHumanEditDistanceRatio(
  previous: DocumentCanvasContent | SheetCanvasContent,
  next: DocumentCanvasContent | SheetCanvasContent,
): HumanEditDistanceResult {
  if (previous.kind === "document" && next.kind === "document") {
    const diff = computeDocumentSemanticDiff(previous, next);
    const totalBlocks = Math.max(1, diff.blocks.length);
    const changedBlocks =
      diff.blocksAdded + diff.blocksRemoved + diff.blocksModified;
    const prevWords = previous.markdown
      .trim()
      .split(/\s+/)
      .filter(Boolean).length;
    const wordRatio =
      prevWords > 0
        ? Math.min(1, (diff.wordsAdded + diff.wordsRemoved) / prevWords)
        : diff.wordsAdded > 0
          ? 1
          : 0;
    const blockRatio = Math.min(1, changedBlocks / totalBlocks);
    return {
      editDistanceRatio: round4(Math.max(blockRatio, wordRatio * 0.85)),
      summary: diff.summary,
      changedUnits: changedBlocks,
      totalUnits: totalBlocks,
    };
  }

  if (previous.kind === "sheet" && next.kind === "sheet") {
    const diff = computeSheetSemanticDiff(previous, next);
    const prevCellCount = previous.sheets.reduce(
      (sum, sheet) => sum + Object.keys(sheet.cells).length,
      0,
    );
    const nextCellCount = next.sheets.reduce(
      (sum, sheet) => sum + Object.keys(sheet.cells).length,
      0,
    );
    const totalCells = Math.max(1, Math.max(prevCellCount, nextCellCount));
    const changedCells =
      diff.changedCells.length +
      diff.addedSheets.length +
      diff.removedSheets.length;
    return {
      editDistanceRatio: round4(changedCells / totalCells),
      summary: diff.summary,
      changedUnits: changedCells,
      totalUnits: totalCells,
    };
  }

  return {
    editDistanceRatio: 1,
    summary: "Artifact kind changed between snapshots.",
    changedUnits: 1,
    totalUnits: 1,
  };
}

export type RubricDriftDetectionResult = {
  readonly driftDetected: boolean;
  readonly reason: string | null;
};

/**
 * Flags rubric calibration drift when an automated assessment scored high
 * (`>= 0.85`) yet humans heavily rewrote the deliverable (`> 30%`), overrode
 * multiple findings (`>= 2`), or flagged multiple citation issues (`>= 2`).
 */
export function detectRubricCalibrationDrift(input: {
  readonly automatedScore: number;
  readonly editDistanceRatio?: number | null;
  readonly overrideCount?: number;
  readonly citationIssueCount?: number;
  readonly scoreThreshold?: number;
  readonly editThreshold?: number;
  readonly overrideThreshold?: number;
  readonly citationThreshold?: number;
}): RubricDriftDetectionResult {
  const scoreThreshold = input.scoreThreshold ?? 0.85;
  const editThreshold = input.editThreshold ?? 0.3;
  const overrideThreshold = input.overrideThreshold ?? 2;
  const citationThreshold = input.citationThreshold ?? 2;

  if (input.automatedScore < scoreThreshold) {
    return { driftDetected: false, reason: null };
  }

  const reasons: string[] = [];
  if (
    input.editDistanceRatio != null &&
    input.editDistanceRatio > editThreshold
  ) {
    reasons.push(
      `human edit-distance ratio (${Math.round(input.editDistanceRatio * 100)}%) exceeded ${Math.round(editThreshold * 100)}%`,
    );
  }
  if ((input.overrideCount ?? 0) >= overrideThreshold) {
    reasons.push(
      `${input.overrideCount} automated findings were overridden by humans`,
    );
  }
  if ((input.citationIssueCount ?? 0) >= citationThreshold) {
    reasons.push(
      `${input.citationIssueCount} citation quality issues were flagged`,
    );
  }

  if (reasons.length === 0) {
    return { driftDetected: false, reason: null };
  }

  return {
    driftDetected: true,
    reason: `Automated score ${Math.round(input.automatedScore * 100)}% diverged from human feedback: ${reasons.join("; ")}.`,
  };
}

/**
 * Deterministic 5-bucket root-cause classifier.
 */
export function classifyRecurringFailureBucket(input: {
  readonly rubricDriftDetected?: boolean;
  readonly hasEvidenceConflict?: boolean;
  readonly hasExecutionFailure?: boolean;
  readonly missingContext?: boolean;
}): Exclude<FailureBucket, "none"> {
  if (input.rubricDriftDetected) return "rubric_drift";
  if (input.hasEvidenceConflict) return "evidence_conflict";
  if (input.hasExecutionFailure) return "execution_gap";
  if (input.missingContext) return "context_gap";
  return "template_gap";
}

export type ProposalObservationFinding = {
  readonly runId: string;
  readonly workspaceId: string | null;
  readonly templateId: string | null;
  readonly packageId: string;
  readonly controlId: string;
  readonly controlCode: string;
  readonly severity: "critical" | "high" | "medium" | "low";
  readonly verdict: "failed" | "partial" | "unassessable";
  readonly failureBucket: FailureBucket | null;
  readonly gapDiagnosis: string | null;
};

export type ProposalObservationSignal = {
  readonly assessmentRunId: string;
  readonly templateId: string | null;
  readonly packageId: string | null;
  readonly workspaceId: string | null;
  readonly automatedScore: number;
  readonly editDistanceRatio: number | null;
  readonly overrideCount: number;
  readonly citationIssueCount: number;
};

export type SynthesizedProposal = {
  readonly workspaceId: string | null;
  readonly templateId: string | null;
  readonly packageId: string | null;
  readonly targetKind: ProposalTargetKind;
  readonly failureBucket: Exclude<FailureBucket, "none">;
  readonly title: string;
  readonly rationale: string;
  readonly evidenceRunIds: readonly string[];
  readonly proposedPayload: Readonly<Record<string, unknown>>;
  readonly status: "pending";
  readonly requiresHumanApproval: true;
};

function targetKindForBucket(
  bucket: Exclude<FailureBucket, "none">,
): ProposalTargetKind {
  switch (bucket) {
    case "context_gap":
      return "workspace_memory";
    case "template_gap":
      return "template_version";
    case "rubric_drift":
      return "rubric_calibration";
    case "evidence_conflict":
    case "execution_gap":
      return "evidence_request";
  }
}

/**
 * Synthesizes strictly `pending` improvement proposals requiring explicit human
 * approval — never autonomously mutating templates, workspace memory, or rubrics.
 */
export function synthesizeImprovementProposals(input: {
  readonly findings: readonly ProposalObservationFinding[];
  readonly signals: readonly ProposalObservationSignal[];
  readonly minRecurrence?: number;
  readonly minCriticalRecurrence?: number;
}): readonly SynthesizedProposal[] {
  const minRecurrence = Math.max(1, input.minRecurrence ?? 3);
  const minCriticalRecurrence = Math.max(1, input.minCriticalRecurrence ?? 2);
  const proposals: SynthesizedProposal[] = [];

  // 1. Group recurring control deficiencies across runs.
  const groups = new Map<
    string,
    {
      bucket: Exclude<FailureBucket, "none">;
      workspaceId: string | null;
      templateId: string | null;
      packageId: string;
      controlCode: string;
      criticalCount: number;
      runIds: Set<string>;
      sampleDiagnosis: string | null;
    }
  >();

  for (const finding of input.findings) {
    const bucket = classifyRecurringFailureBucket({
      rubricDriftDetected: finding.failureBucket === "rubric_drift",
      hasEvidenceConflict: finding.failureBucket === "evidence_conflict",
      hasExecutionFailure: finding.failureBucket === "execution_gap",
      missingContext:
        finding.failureBucket === "context_gap" ||
        finding.verdict === "unassessable",
    });

    const groupKey = `${bucket}::${finding.packageId}::${finding.controlCode}::${finding.templateId ?? ""}`;
    let group = groups.get(groupKey);
    if (!group) {
      group = {
        bucket,
        workspaceId: finding.workspaceId,
        templateId: finding.templateId,
        packageId: finding.packageId,
        controlCode: finding.controlCode,
        criticalCount: 0,
        runIds: new Set<string>(),
        sampleDiagnosis: finding.gapDiagnosis,
      };
      groups.set(groupKey, group);
    }
    group.runIds.add(finding.runId);
    if (finding.severity === "critical") {
      group.criticalCount += 1;
    }
    if (!group.sampleDiagnosis && finding.gapDiagnosis) {
      group.sampleDiagnosis = finding.gapDiagnosis;
    }
  }

  for (const group of groups.values()) {
    const meetsThreshold =
      group.runIds.size >= minRecurrence ||
      group.criticalCount >= minCriticalRecurrence;
    if (!meetsThreshold) continue;

    const evidenceRunIds = Array.from(group.runIds).sort();
    const targetKind = targetKindForBucket(group.bucket);

    proposals.push({
      workspaceId: group.workspaceId,
      templateId: group.templateId,
      packageId: group.packageId,
      targetKind,
      failureBucket: group.bucket,
      title: `Address recurring ${group.bucket.replace(/_/g, " ")} on ${group.controlCode}`,
      rationale: `Control "${group.controlCode}" failed or lacked evidence across ${evidenceRunIds.length} run(s) (${group.criticalCount} critical). ${group.sampleDiagnosis ?? ""}`.trim(),
      evidenceRunIds,
      proposedPayload: {
        controlCode: group.controlCode,
        packageId: group.packageId,
        suggestedAction:
          targetKind === "workspace_memory"
            ? "Add missing fact/policy constraint to workspace memory"
            : targetKind === "template_version"
              ? "Draft new template version adding required section/evidence check"
              : "Request human evidence review or dispute resolution",
        memoryKey: `gap-${group.controlCode.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
        memoryValue: `Document evidence satisfying ${group.controlCode}: ${group.sampleDiagnosis ?? "see linked runs"}.`,
      },
      status: "pending",
      requiresHumanApproval: true,
    });
  }

  // 2. Rubric drift detection from human feedback signals.
  const driftSignals = input.signals.filter(
    (s) =>
      detectRubricCalibrationDrift({
        automatedScore: s.automatedScore,
        editDistanceRatio: s.editDistanceRatio,
        overrideCount: s.overrideCount,
        citationIssueCount: s.citationIssueCount,
      }).driftDetected,
  );

  if (driftSignals.length > 0) {
    const first = driftSignals[0];
    const runIds = Array.from(
      new Set(driftSignals.map((s) => s.assessmentRunId)),
    ).sort();
    const details = detectRubricCalibrationDrift({
      automatedScore: first.automatedScore,
      editDistanceRatio: first.editDistanceRatio,
      overrideCount: first.overrideCount,
      citationIssueCount: first.citationIssueCount,
    });

    proposals.push({
      workspaceId: first.workspaceId,
      templateId: first.templateId,
      packageId: first.packageId,
      targetKind: "rubric_calibration",
      failureBucket: "rubric_drift",
      title: `Calibrate scoring rubric (${runIds.length} diverged run${runIds.length === 1 ? "" : "s"})`,
      rationale:
        details.reason ??
        "High automated assessment scores diverged from human edits/overrides.",
      evidenceRunIds: runIds,
      proposedPayload: {
        action: "tighten_rubric_thresholds",
        suggestedQualityThresholdDelta: 0.05,
        affectedRunCount: runIds.length,
      },
      status: "pending",
      requiresHumanApproval: true,
    });
  }

  return proposals;
}

export type TemplateVariantMetrics = {
  readonly avgScore: number;
  readonly firstPassMeetsRate: number;
  readonly avgEditDistanceRatio: number;
  readonly avgCostUsd: number;
  readonly runCount: number;
};

export type TemplateGraduationDecision = {
  readonly graduate: boolean;
  readonly scoreGain: number;
  readonly firstPassDelta: number;
  readonly editDistanceReduction: number;
  readonly costMultiplier: number;
  readonly rationale: string;
};

export function evaluateTemplateExperimentGraduation(input: {
  readonly activeVariant: TemplateVariantMetrics;
  readonly experimentVariant: TemplateVariantMetrics;
  readonly minScoreGain?: number;
  readonly maxCostMultiplier?: number;
}): TemplateGraduationDecision {
  const minScoreGain = input.minScoreGain ?? 0.05;
  const maxCostMultiplier = input.maxCostMultiplier ?? 2.5;

  const scoreGain = round4(
    input.experimentVariant.avgScore - input.activeVariant.avgScore,
  );
  const firstPassDelta = round4(
    input.experimentVariant.firstPassMeetsRate -
      input.activeVariant.firstPassMeetsRate,
  );
  const editDistanceReduction = round4(
    input.activeVariant.avgEditDistanceRatio -
      input.experimentVariant.avgEditDistanceRatio,
  );
  const costMultiplier =
    input.activeVariant.avgCostUsd > 0
      ? Math.round(
          (input.experimentVariant.avgCostUsd / input.activeVariant.avgCostUsd) *
            100,
        ) / 100
      : 1;

  if (input.experimentVariant.runCount < 1) {
    return {
      graduate: false,
      scoreGain,
      firstPassDelta,
      editDistanceReduction,
      costMultiplier,
      rationale: "Experiment variant has zero completed runs.",
    };
  }

  const improved =
    scoreGain >= minScoreGain ||
    firstPassDelta >= minScoreGain ||
    editDistanceReduction >= 0.1;
  const costOk = costMultiplier <= maxCostMultiplier;
  const noRegression = scoreGain >= 0 && firstPassDelta >= -0.02;

  const graduate = improved && costOk && noRegression;
  return {
    graduate,
    scoreGain,
    firstPassDelta,
    editDistanceReduction,
    costMultiplier,
    rationale: graduate
      ? `Experiment improves outcomes net of cost (${costMultiplier}x cost, +${Math.round(scoreGain * 100)}% score, -${Math.round(editDistanceReduction * 100)}% edit distance).`
      : `Hold experiment: improved=${String(improved)}, costOk=${String(costOk)} (${costMultiplier}x <= ${maxCostMultiplier}x), noRegression=${String(noRegression)}.`,
  };
}
