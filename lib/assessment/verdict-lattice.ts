import type {
  AssessmentDimension,
  AssessmentDimensionSummary,
  AssessmentFindingOverrideRecord,
  AssessmentFindingRecord,
  ConfidenceLabel,
  ControlVerdict,
  EvaluatorTier,
  OverallVerdict,
  StandardControlDef,
} from "./types.ts";

export const DEFAULT_MAX_UNASSESSABLE_RATIO = 0.25;

export type EffectiveFindingResolution = {
  readonly verdict: ControlVerdict;
  readonly evaluatorTier: EvaluatorTier;
  readonly overridden: boolean;
  readonly latestOverride: AssessmentFindingOverrideRecord | null;
};

export type HardGateVerdictInput = {
  readonly findings: readonly AssessmentFindingRecord[];
  readonly controlsById: ReadonlyMap<string, StandardControlDef>;
  readonly overridesByFindingId?: ReadonlyMap<
    string,
    readonly AssessmentFindingOverrideRecord[]
  >;
  readonly criticalRiskCount?: number;
  readonly unresolvedDisputeCount?: number;
  readonly targetMaturityLevel?: number | null;
  readonly observedMaturityLevel?: number | null;
  readonly maxUnassessableRatio?: number;
  readonly minCompletenessScore?: number | null;
  readonly completenessScore?: number | null;
  readonly minEvidenceScore?: number | null;
  readonly evidenceScore?: number | null;
};

export type HardGateVerdictResult = {
  readonly overallVerdict: OverallVerdict;
  readonly applicableCount: number;
  readonly assessedCount: number;
  readonly failedMandatoryControlCodes: readonly string[];
  readonly unassessableMandatoryControlCodes: readonly string[];
  readonly failedOptionalControlCodes: readonly string[];
  readonly partialControlCodes: readonly string[];
  readonly unassessableOptionalControlCodes: readonly string[];
  readonly nonMandatoryUnassessableRatio: number;
  readonly gatingReasons: readonly string[];
};

export type ConfidenceInput = {
  readonly findings: readonly AssessmentFindingRecord[];
  readonly overridesByFindingId?: ReadonlyMap<
    string,
    readonly AssessmentFindingOverrideRecord[]
  >;
  readonly staleEvidenceCount?: number;
  readonly unresolvedDisputeCount?: number;
};

export type ConfidenceResult = {
  readonly score: number;
  readonly label: ConfidenceLabel;
  readonly applicableCount: number;
  readonly assessedCount: number;
  readonly coverageRatio: number;
  readonly deterministicRatio: number;
  readonly stalePenalty: number;
  readonly disputePenalty: number;
};

function round4(value: number): number {
  return Math.round(value * 10000) / 10000;
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.max(0, Math.min(1, value));
}

function pickLatestOverride(
  overrides: readonly AssessmentFindingOverrideRecord[] | undefined,
): AssessmentFindingOverrideRecord | null {
  if (!overrides || overrides.length === 0) {
    return null;
  }

  let bestIndex = 0;
  let bestTime = Date.parse(overrides[0].createdAt);

  for (let i = 1; i < overrides.length; i += 1) {
    const candidateTime = Date.parse(overrides[i].createdAt);
    const bestValid = Number.isFinite(bestTime);
    const candValid = Number.isFinite(candidateTime);

    if (
      (candValid && bestValid && candidateTime >= bestTime) ||
      (candValid && !bestValid) ||
      (!candValid && !bestValid)
    ) {
      bestIndex = i;
      bestTime = candidateTime;
    }
  }

  return overrides[bestIndex];
}

/**
 * Resolves the effective verdict for an immutable `assessment_finding` by
 * applying the latest append-only `assessment_finding_override` (if any)
 * without mutating the underlying finding record.
 */
export function resolveEffectiveFindingVerdict(
  finding: AssessmentFindingRecord,
  overridesByFindingId?: ReadonlyMap<
    string,
    readonly AssessmentFindingOverrideRecord[]
  >,
): EffectiveFindingResolution {
  const latest = pickLatestOverride(overridesByFindingId?.get(finding.id));
  if (!latest) {
    return {
      verdict: finding.verdict,
      evaluatorTier: finding.evaluatorTier,
      overridden: false,
      latestOverride: null,
    };
  }

  return {
    verdict: latest.overrideVerdict,
    evaluatorTier: "human_override",
    overridden: true,
    latestOverride: latest,
  };
}

/**
 * Evaluates the v1.1 mandatory-first hard-gate verdict lattice:
 *   1. `blocked_mandatory_failure`: any applicable mandatory control failed,
 *      or any critical residual risk is open.
 *   2. `unassessable_evidence_gap`: no Priority 1 failure, but any applicable
 *      mandatory control is unassessable, OR zero controls were applicable.
 *   3. `conditional_remediation_required`: no Priority 1-2 trigger, but any
 *      control is partial, any optional control failed, non-mandatory
 *      unassessable ratio exceeds `maxUnassessableRatio`, unresolved disputes
 *      exist, or maturity/completeness/evidence thresholds are unmet.
 *   4. `meets_criteria`: all applicable mandatory controls satisfied, >= 1
 *      applicable control assessed, zero open critical risks, zero unresolved
 *      disputes, and all configured thresholds met.
 */
export function evaluateHardGateVerdict(
  input: HardGateVerdictInput,
): HardGateVerdictResult {
  const maxUnassessableRatio =
    input.maxUnassessableRatio ?? DEFAULT_MAX_UNASSESSABLE_RATIO;
  const criticalRiskCount = Math.max(0, input.criticalRiskCount ?? 0);
  const unresolvedDisputeCount = Math.max(0, input.unresolvedDisputeCount ?? 0);

  const failedMandatoryControlCodes: string[] = [];
  const unassessableMandatoryControlCodes: string[] = [];
  const failedOptionalControlCodes: string[] = [];
  const partialControlCodes: string[] = [];
  const unassessableOptionalControlCodes: string[] = [];

  let applicableCount = 0;
  let assessedCount = 0;
  let nonMandatoryApplicableCount = 0;

  for (const finding of input.findings) {
    const control = input.controlsById.get(finding.controlId);
    if (!control) {
      continue;
    }

    const effective = resolveEffectiveFindingVerdict(
      finding,
      input.overridesByFindingId,
    );
    const code = control.controlCode;

    if (effective.verdict === "not_applicable") {
      continue;
    }

    applicableCount += 1;
    if (!control.mandatory) {
      nonMandatoryApplicableCount += 1;
    }

    if (effective.verdict !== "unassessable") {
      assessedCount += 1;
    }

    if (effective.verdict === "failed") {
      if (control.mandatory) {
        failedMandatoryControlCodes.push(code);
      } else {
        failedOptionalControlCodes.push(code);
      }
    } else if (effective.verdict === "unassessable") {
      if (control.mandatory) {
        unassessableMandatoryControlCodes.push(code);
      } else {
        unassessableOptionalControlCodes.push(code);
      }
    } else if (effective.verdict === "partial") {
      partialControlCodes.push(code);
    }
  }

  const nonMandatoryUnassessableRatio =
    nonMandatoryApplicableCount > 0
      ? round4(
          unassessableOptionalControlCodes.length / nonMandatoryApplicableCount,
        )
      : 0;

  const priority1Reasons: string[] = [];
  if (failedMandatoryControlCodes.length > 0) {
    priority1Reasons.push(
      `Mandatory control(s) failed: ${failedMandatoryControlCodes.join(", ")}.`,
    );
  }
  if (criticalRiskCount > 0) {
    priority1Reasons.push(
      `${criticalRiskCount} open critical residual risk(s) block approval.`,
    );
  }

  const priority2Reasons: string[] = [];
  if (input.controlsById.size === 0 || applicableCount === 0) {
    priority2Reasons.push(
      "Zero applicable controls evaluated; vacuous pass is prohibited.",
    );
  } else if (assessedCount === 0) {
    priority2Reasons.push(
      "Zero applicable controls could be assessed due to missing evidence.",
    );
  }
  if (unassessableMandatoryControlCodes.length > 0) {
    priority2Reasons.push(
      `Mandatory control(s) unassessable due to missing evidence: ${unassessableMandatoryControlCodes.join(", ")}.`,
    );
  }

  const priority3Reasons: string[] = [];
  if (partialControlCodes.length > 0) {
    priority3Reasons.push(
      `Control(s) partially satisfied: ${partialControlCodes.join(", ")}.`,
    );
  }
  if (failedOptionalControlCodes.length > 0) {
    priority3Reasons.push(
      `Non-mandatory control(s) failed: ${failedOptionalControlCodes.join(", ")}.`,
    );
  }
  if (nonMandatoryUnassessableRatio > maxUnassessableRatio) {
    priority3Reasons.push(
      `Non-mandatory unassessable ratio (${nonMandatoryUnassessableRatio}) exceeds threshold (${maxUnassessableRatio}).`,
    );
  }
  if (unresolvedDisputeCount > 0) {
    priority3Reasons.push(
      `${unresolvedDisputeCount} unresolved evidence dispute(s) require resolution.`,
    );
  }
  if (input.targetMaturityLevel != null) {
    if (
      input.observedMaturityLevel == null ||
      input.observedMaturityLevel < input.targetMaturityLevel
    ) {
      priority3Reasons.push(
        `Observed maturity level (${input.observedMaturityLevel ?? "unassessed"}) is below target (${input.targetMaturityLevel}).`,
      );
    }
  }
  if (input.minCompletenessScore != null) {
    if (
      input.completenessScore == null ||
      input.completenessScore < input.minCompletenessScore
    ) {
      priority3Reasons.push(
        `Completeness score (${input.completenessScore ?? "unassessed"}) is below threshold (${input.minCompletenessScore}).`,
      );
    }
  }
  if (input.minEvidenceScore != null) {
    if (
      input.evidenceScore == null ||
      input.evidenceScore < input.minEvidenceScore
    ) {
      priority3Reasons.push(
        `Evidence sufficiency score (${input.evidenceScore ?? "unassessed"}) is below threshold (${input.minEvidenceScore}).`,
      );
    }
  }

  let overallVerdict: OverallVerdict;
  let gatingReasons: readonly string[];

  if (priority1Reasons.length > 0) {
    overallVerdict = "blocked_mandatory_failure";
    gatingReasons = priority1Reasons;
  } else if (priority2Reasons.length > 0) {
    overallVerdict = "unassessable_evidence_gap";
    gatingReasons = priority2Reasons;
  } else if (priority3Reasons.length > 0) {
    overallVerdict = "conditional_remediation_required";
    gatingReasons = priority3Reasons;
  } else {
    overallVerdict = "meets_criteria";
    gatingReasons = [
      "All applicable mandatory controls satisfied with zero open critical risks, disputes, or unmet thresholds.",
    ];
  }

  return {
    overallVerdict,
    applicableCount,
    assessedCount,
    failedMandatoryControlCodes,
    unassessableMandatoryControlCodes,
    failedOptionalControlCodes,
    partialControlCodes,
    unassessableOptionalControlCodes,
    nonMandatoryUnassessableRatio,
    gatingReasons,
  };
}

/**
 * Deterministic confidence calculation (0..1 + low/moderate/high label) based on:
 * - assessed coverage ratio across applicable controls
 * - grounding mix (deterministic / hybrid / human_override vs pure critic)
 * - stale evidence penalty
 * - unresolved dispute penalty
 */
export function computeAssessmentConfidence(
  input: ConfidenceInput,
): ConfidenceResult {
  const staleEvidenceCount = Math.max(0, input.staleEvidenceCount ?? 0);
  const unresolvedDisputeCount = Math.max(0, input.unresolvedDisputeCount ?? 0);

  let applicableCount = 0;
  let assessedCount = 0;
  let groundedWeightSum = 0;

  for (const finding of input.findings) {
    const effective = resolveEffectiveFindingVerdict(
      finding,
      input.overridesByFindingId,
    );
    if (effective.verdict === "not_applicable") {
      continue;
    }

    applicableCount += 1;
    if (effective.verdict === "unassessable") {
      continue;
    }

    assessedCount += 1;
    if (
      effective.evaluatorTier === "deterministic" ||
      effective.evaluatorTier === "human_override"
    ) {
      groundedWeightSum += 1.0;
    } else if (effective.evaluatorTier === "hybrid") {
      groundedWeightSum += 0.9;
    } else {
      groundedWeightSum += 0.72;
    }
  }

  if (applicableCount === 0 || assessedCount === 0) {
    return {
      score: 0,
      label: "low",
      applicableCount,
      assessedCount,
      coverageRatio: 0,
      deterministicRatio: 0,
      stalePenalty: 0,
      disputePenalty: 0,
    };
  }

  const coverageRatio = assessedCount / applicableCount;
  const deterministicRatio = groundedWeightSum / assessedCount;
  const baseScore = 0.65 * coverageRatio + 0.35 * deterministicRatio;

  const stalePenalty = Math.min(0.3, staleEvidenceCount * 0.08);
  const disputePenalty = Math.min(0.3, unresolvedDisputeCount * 0.1);

  const score = round4(clamp01(baseScore - stalePenalty - disputePenalty));
  const label: ConfidenceLabel =
    score >= 0.8 ? "high" : score >= 0.55 ? "moderate" : "low";

  return {
    score,
    label,
    applicableCount,
    assessedCount,
    coverageRatio: round4(coverageRatio),
    deterministicRatio: round4(deterministicRatio),
    stalePenalty: round4(stalePenalty),
    disputePenalty: round4(disputePenalty),
  };
}

/**
 * Aggregates findings strictly within each individual assessment dimension.
 * Never collapses distinct dimensions into a single cross-dimension average.
 */
export function aggregateDimensionSummaries(input: {
  readonly findings: readonly AssessmentFindingRecord[];
  readonly controlsById: ReadonlyMap<string, StandardControlDef>;
  readonly overridesByFindingId?: ReadonlyMap<
    string,
    readonly AssessmentFindingOverrideRecord[]
  >;
}): readonly AssessmentDimensionSummary[] {
  const buckets = new Map<
    AssessmentDimension,
    {
      totalControls: number;
      applicableCount: number;
      satisfiedCount: number;
      partialCount: number;
      failedCount: number;
      unassessableCount: number;
      notApplicableCount: number;
      mandatoryFailures: number;
      mandatoryUnassessable: number;
      weightedNumerator: number;
      weightedDenominator: number;
    }
  >();

  for (const finding of input.findings) {
    const control = input.controlsById.get(finding.controlId);
    if (!control) {
      continue;
    }

    let bucket = buckets.get(control.dimension);
    if (!bucket) {
      bucket = {
        totalControls: 0,
        applicableCount: 0,
        satisfiedCount: 0,
        partialCount: 0,
        failedCount: 0,
        unassessableCount: 0,
        notApplicableCount: 0,
        mandatoryFailures: 0,
        mandatoryUnassessable: 0,
        weightedNumerator: 0,
        weightedDenominator: 0,
      };
      buckets.set(control.dimension, bucket);
    }

    const effective = resolveEffectiveFindingVerdict(
      finding,
      input.overridesByFindingId,
    );
    const weight =
      Number.isFinite(control.weight) && control.weight > 0
        ? control.weight
        : 1;

    bucket.totalControls += 1;

    if (effective.verdict === "not_applicable") {
      bucket.notApplicableCount += 1;
      continue;
    }

    bucket.applicableCount += 1;

    if (effective.verdict === "satisfied") {
      bucket.satisfiedCount += 1;
      bucket.weightedNumerator +=
        weight * (finding.score != null && !effective.overridden ? clamp01(finding.score) : 1);
      bucket.weightedDenominator += weight;
    } else if (effective.verdict === "partial") {
      bucket.partialCount += 1;
      bucket.weightedNumerator +=
        weight * (finding.score != null && !effective.overridden ? clamp01(finding.score) : 0.5);
      bucket.weightedDenominator += weight;
    } else if (effective.verdict === "failed") {
      bucket.failedCount += 1;
      if (control.mandatory) {
        bucket.mandatoryFailures += 1;
      }
      bucket.weightedNumerator +=
        weight * (finding.score != null && !effective.overridden ? clamp01(finding.score) : 0);
      bucket.weightedDenominator += weight;
    } else if (effective.verdict === "unassessable") {
      bucket.unassessableCount += 1;
      if (control.mandatory) {
        bucket.mandatoryUnassessable += 1;
      }
    }
  }

  return Array.from(buckets.entries())
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([dimension, bucket]) => ({
      dimension,
      totalControls: bucket.totalControls,
      applicableCount: bucket.applicableCount,
      satisfiedCount: bucket.satisfiedCount,
      partialCount: bucket.partialCount,
      failedCount: bucket.failedCount,
      unassessableCount: bucket.unassessableCount,
      notApplicableCount: bucket.notApplicableCount,
      mandatoryFailures: bucket.mandatoryFailures,
      mandatoryUnassessable: bucket.mandatoryUnassessable,
      coverageRatio:
        bucket.applicableCount > 0
          ? round4(
              (bucket.satisfiedCount + 0.5 * bucket.partialCount) /
                bucket.applicableCount,
            )
          : null,
      weightedScore:
        bucket.weightedDenominator > 0
          ? round4(bucket.weightedNumerator / bucket.weightedDenominator)
          : null,
    }));
}
