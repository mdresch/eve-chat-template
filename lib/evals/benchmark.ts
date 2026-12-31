import {
  reconcilePerModelUsage,
  type ModelUsageEntry,
  type ReconciledUsageReport,
} from "../telemetry/model-usage.ts";

export type EvalTopology = "single" | "parallel_subagents";

export type EvalCaseResult = {
  readonly caseId: string;
  readonly qualityScore: number; // 0..1
  readonly firstPassSuccess: boolean;
  readonly requiredManualIntervention: boolean;
  readonly usageEntries: readonly ModelUsageEntry[];
  readonly durationMs: number;
};

export type EvalRunSummary = {
  readonly suiteName: string;
  readonly topology: EvalTopology;
  readonly caseCount: number;
  readonly qualityScore: number;
  readonly firstPassSuccessRate: number;
  readonly manualInterventionRate: number;
  readonly avgDurationMs: number;
  readonly totalDurationMs: number;
  readonly totalCostUsd: number;
  readonly modelBreakdown: ReconciledUsageReport;
};

export function summarizeEvalRun(
  suiteName: string,
  topology: EvalTopology,
  results: readonly EvalCaseResult[],
): EvalRunSummary {
  const caseCount = results.length;
  if (caseCount === 0) {
    return {
      suiteName,
      topology,
      caseCount: 0,
      qualityScore: 0,
      firstPassSuccessRate: 0,
      manualInterventionRate: 0,
      avgDurationMs: 0,
      totalDurationMs: 0,
      totalCostUsd: 0,
      modelBreakdown: reconcilePerModelUsage([]),
    };
  }

  let qualitySum = 0;
  let firstPassCount = 0;
  let interventionCount = 0;
  let totalDurationMs = 0;
  const allUsage: ModelUsageEntry[] = [];

  for (const r of results) {
    qualitySum += r.qualityScore;
    if (r.firstPassSuccess) firstPassCount += 1;
    if (r.requiredManualIntervention) interventionCount += 1;
    totalDurationMs += r.durationMs;
    allUsage.push(...r.usageEntries);
  }

  const modelBreakdown = reconcilePerModelUsage(allUsage);

  return {
    suiteName,
    topology,
    caseCount,
    qualityScore: Number((qualitySum / caseCount).toFixed(4)),
    firstPassSuccessRate: Number((firstPassCount / caseCount).toFixed(4)),
    manualInterventionRate: Number((interventionCount / caseCount).toFixed(4)),
    avgDurationMs: Math.round(totalDurationMs / caseCount),
    totalDurationMs,
    totalCostUsd: modelBreakdown.totalCostUsd,
    modelBreakdown,
  };
}

export type MultiAgentGraduationDecision = {
  readonly graduated: boolean;
  readonly qualityGain: number;
  readonly costMultiplier: number;
  readonly firstPassDelta: number;
  readonly interventionDelta: number;
  readonly rationale: string;
};

export function evaluateMultiAgentGraduation(input: {
  readonly singleBaseline: EvalRunSummary;
  readonly multiAgentCandidate: EvalRunSummary;
  readonly minQualityGain?: number;
  readonly maxCostMultiplier?: number;
}): MultiAgentGraduationDecision {
  const minQualityGain = input.minQualityGain ?? 0.08;
  const maxCostMultiplier = input.maxCostMultiplier ?? 3.5;

  const qualityGain = Number(
    (
      input.multiAgentCandidate.qualityScore -
      input.singleBaseline.qualityScore
    ).toFixed(4),
  );
  const costMultiplier =
    input.singleBaseline.totalCostUsd > 0
      ? Number(
          (
            input.multiAgentCandidate.totalCostUsd /
            input.singleBaseline.totalCostUsd
          ).toFixed(2),
        )
      : 1;
  const firstPassDelta = Number(
    (
      input.multiAgentCandidate.firstPassSuccessRate -
      input.singleBaseline.firstPassSuccessRate
    ).toFixed(4),
  );
  const interventionDelta = Number(
    (
      input.multiAgentCandidate.manualInterventionRate -
      input.singleBaseline.manualInterventionRate
    ).toFixed(4),
  );

  const beatsQuality = qualityGain >= minQualityGain;
  const withinCost = costMultiplier <= maxCostMultiplier;
  const improvesOutcomes = firstPassDelta >= 0 && interventionDelta <= 0;
  const graduated = beatsQuality && withinCost && improvesOutcomes;

  const rationale = graduated
    ? `Graduated: +${(qualityGain * 100).toFixed(1)}% quality gain at ${costMultiplier}x cost with ${(firstPassDelta * 100).toFixed(1)}% first-pass delta.`
    : `Kept single-agent baseline: qualityGain=${(qualityGain * 100).toFixed(1)}% (min ${(minQualityGain * 100).toFixed(1)}%), costMultiplier=${costMultiplier}x (max ${maxCostMultiplier}x), firstPassDelta=${(firstPassDelta * 100).toFixed(1)}%, interventionDelta=${(interventionDelta * 100).toFixed(1)}%.`;

  return {
    graduated,
    qualityGain,
    costMultiplier,
    firstPassDelta,
    interventionDelta,
    rationale,
  };
}
