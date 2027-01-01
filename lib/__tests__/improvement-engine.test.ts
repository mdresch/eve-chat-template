import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  classifyRecurringFailureBucket,
  computeHumanEditDistanceRatio,
  detectRubricCalibrationDrift,
  evaluateTemplateExperimentGraduation,
  synthesizeImprovementProposals,
} from "../assessment/improvement-engine.ts";

describe("Phase 4C improvement engine", () => {
  it("classifies all 5 root-cause failure buckets accurately", () => {
    assert.equal(
      classifyRecurringFailureBucket({ rubricDriftDetected: true }),
      "rubric_drift",
    );
    assert.equal(
      classifyRecurringFailureBucket({ hasEvidenceConflict: true }),
      "evidence_conflict",
    );
    assert.equal(
      classifyRecurringFailureBucket({ hasExecutionFailure: true }),
      "execution_gap",
    );
    assert.equal(
      classifyRecurringFailureBucket({ missingContext: true }),
      "context_gap",
    );
    assert.equal(classifyRecurringFailureBucket({}), "template_gap");
  });

  it("detects rubric drift when high automated score meets major human rewrite", () => {
    const edit = computeHumanEditDistanceRatio(
      {
        kind: "document",
        markdown: "# Policy\nInitial draft text covering basic scope.",
      },
      {
        kind: "document",
        markdown:
          "# Policy\nCompletely rewritten executive governance framework.\n\n## Oversight\nAdded human-in-the-loop approval gates and incident response protocols.\n\n## Logging\nSpecified tamper-evident audit retention.",
      },
    );

    assert.ok(edit.editDistanceRatio > 0.3, `Expected >0.3, got ${edit.editDistanceRatio}`);

    const drift = detectRubricCalibrationDrift({
      automatedScore: 0.92,
      editDistanceRatio: edit.editDistanceRatio,
      overrideCount: 0,
      citationIssueCount: 0,
    });
    assert.equal(drift.driftDetected, true);
    assert.match(drift.reason ?? "", /edit-distance/i);

    const noDriftLowScore = detectRubricCalibrationDrift({
      automatedScore: 0.65,
      editDistanceRatio: edit.editDistanceRatio,
    });
    assert.equal(noDriftLowScore.driftDetected, false);
  });

  it("emits strictly pending proposals requiring human approval (zero auto-mutations)", () => {
    const proposals = synthesizeImprovementProposals({
      minRecurrence: 3,
      minCriticalRecurrence: 2,
      findings: [
        {
          runId: "r-1",
          workspaceId: "ws-1",
          templateId: "tpl-1",
          packageId: "sys-pkg-iso-42001-2023",
          controlId: "c-1",
          controlCode: "A.6.1.2",
          severity: "critical",
          verdict: "failed",
          failureBucket: "template_gap",
          gapDiagnosis: "Missing Impact Assessment section.",
        },
        {
          runId: "r-2",
          workspaceId: "ws-1",
          templateId: "tpl-1",
          packageId: "sys-pkg-iso-42001-2023",
          controlId: "c-1",
          controlCode: "A.6.1.2",
          severity: "critical",
          verdict: "failed",
          failureBucket: "template_gap",
          gapDiagnosis: "Missing Impact Assessment section.",
        },
        {
          runId: "r-3",
          workspaceId: "ws-1",
          templateId: null,
          packageId: "sys-pkg-nist-ai-rmf-1-0",
          controlId: "c-2",
          controlCode: "MAP-1.1",
          severity: "medium",
          verdict: "unassessable",
          failureBucket: "context_gap",
          gapDiagnosis: "Intended use context missing.",
        },
      ],
      signals: [
        {
          assessmentRunId: "r-4",
          templateId: "tpl-1",
          packageId: "sys-pkg-eu-ai-act-2024",
          workspaceId: "ws-1",
          automatedScore: 0.9,
          editDistanceRatio: 0.45,
          overrideCount: 2,
          citationIssueCount: 0,
        },
      ],
    });

    assert.equal(proposals.length, 2);
    for (const proposal of proposals) {
      assert.equal(proposal.status, "pending");
      assert.equal(proposal.requiresHumanApproval, true);
      assert.ok(proposal.evidenceRunIds.length > 0);
    }

    assert.ok(proposals.some((p) => p.failureBucket === "template_gap"));
    assert.ok(proposals.some((p) => p.failureBucket === "rubric_drift"));
  });

  it("evaluates A/B template graduation net of cost multiplier", () => {
    const win = evaluateTemplateExperimentGraduation({
      activeVariant: {
        avgScore: 0.72,
        firstPassMeetsRate: 0.4,
        avgEditDistanceRatio: 0.35,
        avgCostUsd: 0.1,
        runCount: 10,
      },
      experimentVariant: {
        avgScore: 0.88,
        firstPassMeetsRate: 0.75,
        avgEditDistanceRatio: 0.12,
        avgCostUsd: 0.15,
        runCount: 10,
      },
    });
    assert.equal(win.graduate, true);

    const tooExpensive = evaluateTemplateExperimentGraduation({
      activeVariant: {
        avgScore: 0.72,
        firstPassMeetsRate: 0.4,
        avgEditDistanceRatio: 0.35,
        avgCostUsd: 0.1,
        runCount: 10,
      },
      experimentVariant: {
        avgScore: 0.88,
        firstPassMeetsRate: 0.75,
        avgEditDistanceRatio: 0.12,
        avgCostUsd: 0.5,
        runCount: 10,
      },
    });
    assert.equal(tooExpensive.graduate, false);
  });
});
