import type {
  ControlVerdict,
  DeterministicRuleSpec,
  EvidenceRef,
  StandardControlDef,
} from "./types.ts";

export type DeterministicSubjectInput = {
  readonly text?: string | null;
  readonly evidenceRefs?: readonly EvidenceRef[];
  readonly citationCount?: number;
  readonly unresolvedDisputeCount?: number;
  readonly evidenceAgesDays?: readonly number[];
  readonly formulaCount?: number;
};

export type RuleEvaluationStatus = "passed" | "failed" | "unassessable";

export type DeterministicRuleResult = {
  readonly ruleId: string;
  readonly kind: DeterministicRuleSpec["kind"];
  readonly mandatory: boolean;
  readonly status: RuleEvaluationStatus;
  readonly detail: string;
};

export type DeterministicControlEvaluation = {
  readonly controlId: string;
  readonly controlCode: string;
  readonly verdict: ControlVerdict;
  readonly evaluatorTier: "deterministic";
  readonly score: number | null;
  readonly ruleResults: readonly DeterministicRuleResult[];
  readonly evidenceRefs: readonly EvidenceRef[];
  readonly gapDiagnosis: string | null;
};

function round4(value: number): number {
  return Math.round(value * 10000) / 10000;
}

function countUniqueCitationsInText(text: string): number {
  const markers = new Set<string>();
  const bracketMatches = text.matchAll(/\[(\d{1,4})\]/g);
  for (const match of bracketMatches) {
    markers.add(`b:${match[1]}`);
  }
  const eveCiteMatches = text.matchAll(/#eve-cite-(\d{1,4})/gi);
  for (const match of eveCiteMatches) {
    markers.add(`e:${match[1]}`);
  }
  return markers.size;
}

function evaluateSingleRule(
  rule: DeterministicRuleSpec,
  subject: DeterministicSubjectInput,
): DeterministicRuleResult {
  const mandatory = rule.mandatory ?? true;

  switch (rule.kind) {
    case "required_section": {
      if (typeof subject.text !== "string" || subject.text.trim().length === 0) {
        return {
          ruleId: rule.id,
          kind: rule.kind,
          mandatory,
          status: "unassessable",
          detail: "Subject text is missing; cannot verify required section.",
        };
      }

      let headingRegex: RegExp;
      try {
        headingRegex = new RegExp(
          `^#{1,6}\\s+.*(?:${rule.headingPattern}).*$`,
          "im",
        );
      } catch {
        return {
          ruleId: rule.id,
          kind: rule.kind,
          mandatory,
          status: "failed",
          detail: `Invalid headingPattern regex: "${rule.headingPattern}".`,
        };
      }

      const match = headingRegex.exec(subject.text);
      if (!match) {
        return {
          ruleId: rule.id,
          kind: rule.kind,
          mandatory,
          status: "failed",
          detail: `Required section matching /${rule.headingPattern}/i was not found.`,
        };
      }

      const minChars = rule.minCharsAfterHeading ?? 0;
      if (minChars > 0) {
        const afterStart = match.index + match[0].length;
        const remainder = subject.text.slice(afterStart);
        const nextHeadingOffset = remainder.search(/^#{1,6}\s+/m);
        const sectionBody = (
          nextHeadingOffset >= 0 ? remainder.slice(0, nextHeadingOffset) : remainder
        ).trim();

        if (sectionBody.length < minChars) {
          return {
            ruleId: rule.id,
            kind: rule.kind,
            mandatory,
            status: "failed",
            detail: `Section "${match[0].trim()}" has ${sectionBody.length} chars; requires at least ${minChars}.`,
          };
        }
      }

      return {
        ruleId: rule.id,
        kind: rule.kind,
        mandatory,
        status: "passed",
        detail: `Found required section "${match[0].trim()}".`,
      };
    }

    case "regex_match": {
      if (typeof subject.text !== "string" || subject.text.trim().length === 0) {
        return {
          ruleId: rule.id,
          kind: rule.kind,
          mandatory,
          status: "unassessable",
          detail: "Subject text is missing; cannot evaluate regex rule.",
        };
      }

      let compiled: RegExp;
      try {
        compiled = new RegExp(rule.pattern, rule.flags ?? "i");
      } catch {
        return {
          ruleId: rule.id,
          kind: rule.kind,
          mandatory,
          status: "failed",
          detail: `Invalid regex pattern: "${rule.pattern}".`,
        };
      }

      const mustMatch = rule.mustMatch ?? true;
      const matched = compiled.test(subject.text);
      const passed = mustMatch ? matched : !matched;

      return {
        ruleId: rule.id,
        kind: rule.kind,
        mandatory,
        status: passed ? "passed" : "failed",
        detail: passed
          ? `Regex rule "${rule.id}" satisfied.`
          : `Regex rule "${rule.id}" failed (expected match=${String(mustMatch)}, got ${String(matched)}).`,
      };
    }

    case "min_citations": {
      const hasText = typeof subject.text === "string" && subject.text.trim().length > 0;
      const hasCount = typeof subject.citationCount === "number";
      const hasRefs = Array.isArray(subject.evidenceRefs);

      if (!hasText && !hasCount && !hasRefs) {
        return {
          ruleId: rule.id,
          kind: rule.kind,
          mandatory,
          status: "unassessable",
          detail: "No text, citation count, or evidence refs provided.",
        };
      }

      const textCount = hasText ? countUniqueCitationsInText(subject.text as string) : 0;
      const refCount = hasRefs ? (subject.evidenceRefs as readonly EvidenceRef[]).length : 0;
      const observed = Math.max(
        hasCount ? (subject.citationCount as number) : 0,
        textCount,
        refCount,
      );

      return {
        ruleId: rule.id,
        kind: rule.kind,
        mandatory,
        status: observed >= rule.minCount ? "passed" : "failed",
        detail: `Observed ${observed} citation(s); requires at least ${rule.minCount}.`,
      };
    }

    case "max_unresolved_disputes": {
      if (typeof subject.unresolvedDisputeCount !== "number") {
        return {
          ruleId: rule.id,
          kind: rule.kind,
          mandatory,
          status: "unassessable",
          detail: "Unresolved dispute count not provided.",
        };
      }

      return {
        ruleId: rule.id,
        kind: rule.kind,
        mandatory,
        status:
          subject.unresolvedDisputeCount <= rule.maxCount ? "passed" : "failed",
        detail: `Observed ${subject.unresolvedDisputeCount} unresolved dispute(s); maximum allowed is ${rule.maxCount}.`,
      };
    }

    case "freshness_max_days": {
      if (
        !Array.isArray(subject.evidenceAgesDays) ||
        subject.evidenceAgesDays.length === 0
      ) {
        return {
          ruleId: rule.id,
          kind: rule.kind,
          mandatory,
          status: "unassessable",
          detail: "No evidence age measurements provided.",
        };
      }

      const oldest = Math.max(...subject.evidenceAgesDays);
      return {
        ruleId: rule.id,
        kind: rule.kind,
        mandatory,
        status: oldest <= rule.maxDays ? "passed" : "failed",
        detail: `Oldest evidence is ${oldest} day(s) old; maximum allowed is ${rule.maxDays} day(s).`,
      };
    }

    case "sheet_formula_required": {
      if (typeof subject.formulaCount !== "number") {
        return {
          ruleId: rule.id,
          kind: rule.kind,
          mandatory,
          status: "unassessable",
          detail: "Spreadsheet formula count not provided.",
        };
      }

      return {
        ruleId: rule.id,
        kind: rule.kind,
        mandatory,
        status: subject.formulaCount >= rule.minFormulaCount ? "passed" : "failed",
        detail: `Observed ${subject.formulaCount} formula(s); requires at least ${rule.minFormulaCount}.`,
      };
    }
  }
}

/**
 * Tier A ($0) deterministic evaluator for a single control. Runs every
 * configured `deterministicRules` check without invoking any LLM.
 */
export function evaluateDeterministicControlRules(
  control: Pick<StandardControlDef, "id" | "controlCode" | "deterministicRules">,
  subject: DeterministicSubjectInput,
): DeterministicControlEvaluation {
  const evidenceRefs = subject.evidenceRefs ?? [];

  if (control.deterministicRules.length === 0) {
    return {
      controlId: control.id,
      controlCode: control.controlCode,
      verdict: "unassessable",
      evaluatorTier: "deterministic",
      score: null,
      ruleResults: [],
      evidenceRefs,
      gapDiagnosis: "No deterministic rules configured for this control.",
    };
  }

  const ruleResults = control.deterministicRules.map((rule) =>
    evaluateSingleRule(rule, subject),
  );

  const passedCount = ruleResults.filter((r) => r.status === "passed").length;
  const failedCount = ruleResults.filter((r) => r.status === "failed").length;
  const unassessableCount = ruleResults.filter(
    (r) => r.status === "unassessable",
  ).length;
  const mandatoryFailed = ruleResults.some(
    (r) => r.mandatory && r.status === "failed",
  );
  const mandatoryUnassessable = ruleResults.some(
    (r) => r.mandatory && r.status === "unassessable",
  );

  let verdict: ControlVerdict;
  let score: number | null;

  if (mandatoryFailed) {
    verdict = "failed";
    score = round4(passedCount / ruleResults.length);
  } else if (mandatoryUnassessable || unassessableCount === ruleResults.length) {
    verdict = "unassessable";
    score = null;
  } else if (passedCount === ruleResults.length) {
    verdict = "satisfied";
    score = 1;
  } else if (failedCount === ruleResults.length) {
    verdict = "failed";
    score = 0;
  } else {
    verdict = "partial";
    score = round4(passedCount / ruleResults.length);
  }

  const issues = ruleResults
    .filter((r) => r.status !== "passed")
    .map((r) => `[${r.status}] ${r.detail}`);

  return {
    controlId: control.id,
    controlCode: control.controlCode,
    verdict,
    evaluatorTier: "deterministic",
    score,
    ruleResults,
    evidenceRefs,
    gapDiagnosis: issues.length > 0 ? issues.join(" ") : null,
  };
}
