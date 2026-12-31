import type {
  AssessmentFindingOverrideRecord,
  AssessmentFindingRecord,
  ControlVerdict,
} from "./types.ts";
import { resolveEffectiveFindingVerdict } from "./verdict-lattice.ts";

export type FindingDriftStatus =
  | "improved"
  | "regressed"
  | "unchanged"
  | "newly_applicable"
  | "no_longer_applicable";

export type FindingDriftEntry = {
  readonly controlId: string;
  readonly controlCode: string | null;
  readonly previousVerdict: ControlVerdict | null;
  readonly nextVerdict: ControlVerdict | null;
  readonly status: FindingDriftStatus;
  readonly scoreDelta: number | null;
};

export type FindingDriftSummary = {
  readonly improvedCount: number;
  readonly regressedCount: number;
  readonly unchangedCount: number;
  readonly newlyApplicableCount: number;
  readonly noLongerApplicableCount: number;
  readonly netDelta: number;
};

export type FindingDriftResult = {
  readonly entries: readonly FindingDriftEntry[];
  readonly summary: FindingDriftSummary;
};

const VERDICT_RANK: Record<Exclude<ControlVerdict, "not_applicable">, number> = {
  failed: 0,
  unassessable: 1,
  partial: 2,
  satisfied: 3,
};

function round4(value: number): number {
  return Math.round(value * 10000) / 10000;
}

function isApplicable(verdict: ControlVerdict | null): boolean {
  return verdict !== null && verdict !== "not_applicable";
}

function classifyDrift(
  previousVerdict: ControlVerdict | null,
  nextVerdict: ControlVerdict | null,
): FindingDriftStatus {
  const prevApplicable = isApplicable(previousVerdict);
  const nextApplicable = isApplicable(nextVerdict);

  if (!prevApplicable && nextApplicable) {
    return "newly_applicable";
  }
  if (prevApplicable && !nextApplicable) {
    return "no_longer_applicable";
  }
  if (!prevApplicable && !nextApplicable) {
    return "unchanged";
  }

  const prevRank = VERDICT_RANK[previousVerdict as Exclude<ControlVerdict, "not_applicable">];
  const nextRank = VERDICT_RANK[nextVerdict as Exclude<ControlVerdict, "not_applicable">];

  if (nextRank > prevRank) {
    return "improved";
  }
  if (nextRank < prevRank) {
    return "regressed";
  }
  return "unchanged";
}

/**
 * Computes deterministic `v1 -> v2` finding drift between two immutable
 * assessment runs, optionally resolving append-only human overrides for each run.
 */
export function computeAssessmentFindingDrift(
  previousFindings: readonly AssessmentFindingRecord[],
  nextFindings: readonly AssessmentFindingRecord[],
  options?: {
    readonly previousOverridesByFindingId?: ReadonlyMap<
      string,
      readonly AssessmentFindingOverrideRecord[]
    >;
    readonly nextOverridesByFindingId?: ReadonlyMap<
      string,
      readonly AssessmentFindingOverrideRecord[]
    >;
  },
): FindingDriftResult {
  const prevByControl = new Map<string, AssessmentFindingRecord>();
  for (const finding of previousFindings) {
    prevByControl.set(finding.controlId, finding);
  }

  const nextByControl = new Map<string, AssessmentFindingRecord>();
  for (const finding of nextFindings) {
    nextByControl.set(finding.controlId, finding);
  }

  const allControlIds = Array.from(
    new Set([...prevByControl.keys(), ...nextByControl.keys()]),
  ).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

  let improvedCount = 0;
  let regressedCount = 0;
  let unchangedCount = 0;
  let newlyApplicableCount = 0;
  let noLongerApplicableCount = 0;

  const entries: FindingDriftEntry[] = allControlIds.map((controlId) => {
    const prev = prevByControl.get(controlId) ?? null;
    const next = nextByControl.get(controlId) ?? null;

    const previousVerdict = prev
      ? resolveEffectiveFindingVerdict(
          prev,
          options?.previousOverridesByFindingId,
        ).verdict
      : null;
    const nextVerdict = next
      ? resolveEffectiveFindingVerdict(next, options?.nextOverridesByFindingId)
          .verdict
      : null;

    const status = classifyDrift(previousVerdict, nextVerdict);
    if (status === "improved") {
      improvedCount += 1;
    } else if (status === "regressed") {
      regressedCount += 1;
    } else if (status === "newly_applicable") {
      newlyApplicableCount += 1;
    } else if (status === "no_longer_applicable") {
      noLongerApplicableCount += 1;
    } else {
      unchangedCount += 1;
    }

    const scoreDelta =
      prev?.score != null && next?.score != null
        ? round4(next.score - prev.score)
        : null;

    return {
      controlId,
      controlCode: next?.controlCode ?? prev?.controlCode ?? null,
      previousVerdict,
      nextVerdict,
      status,
      scoreDelta,
    };
  });

  return {
    entries,
    summary: {
      improvedCount,
      regressedCount,
      unchangedCount,
      newlyApplicableCount,
      noLongerApplicableCount,
      netDelta: improvedCount - regressedCount,
    },
  };
}
