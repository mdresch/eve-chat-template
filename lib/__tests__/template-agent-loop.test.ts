import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildIsolatedCriticPayload,
  evaluateContextReadiness,
  normalizeTemplateAgentSpec,
  runClosedLoopTemplateAgent,
  shouldContinueRefinement,
} from "../templates/agent-loop.ts";
import type { AssessmentFindingRecord } from "../assessment/types.ts";

function makeFinding(
  controlId: string,
  controlCode: string,
  verdict: AssessmentFindingRecord["verdict"],
  score: number | null,
  failureBucket: AssessmentFindingRecord["failureBucket"] = "template_gap",
): AssessmentFindingRecord {
  return {
    id: `f-${controlId}`,
    runId: "r-1",
    packageId: "pkg-iso-42001",
    controlId,
    controlCode,
    verdict,
    evaluatorTier: "deterministic",
    score,
    evidenceRefs: [],
    failureBucket,
    createdAt: "2026-12-31T00:00:00.000Z",
  };
}

describe("template agent closed-loop validation (Phase 4B)", () => {
  it("flags missing required memory/folder inputs and halts before drafting", async () => {
    const readiness = evaluateContextReadiness({
      contextContract: {
        requiredMemoryKeys: ["ai-scope", "risk-owner"],
        requiredFolderPaths: ["/policies"],
        requiredAttachmentMimes: ["application/pdf"],
        blockOnMissingRequired: true,
      },
      availableMemoryKeys: ["ai-scope"],
      availableFolderPaths: ["/drafts"],
      availableAttachmentMimes: [],
      staleInputIds: ["doc-old-1"],
      unresolvedDisputeCount: 0,
    });

    assert.equal(readiness.status, "blocked");
    assert.deepEqual(readiness.missingInputs, [
      "memory:risk-owner",
      "folder:/policies",
      "attachment_mime:application/pdf",
    ]);
    assert.deepEqual(readiness.staleInputs, ["doc-old-1"]);

    let draftCalls = 0;
    const result = await runClosedLoopTemplateAgent({
      agentSpec: { mode: "template_agent", maxRefinementLoops: 2 },
      readiness,
      controlIds: ["c-1"],
      generateInitialDraft: async () => {
        draftCalls += 1;
        return {
          artifactId: "art-1",
          versionId: "ver-1",
          subjectTitle: "Draft",
          subjectText: "Text",
        };
      },
      assessVersion: async () => {
        throw new Error("Should not assess when blocked");
      },
      generateRemediationDraft: async () => {
        throw new Error("Should not remediate when blocked");
      },
    });

    assert.equal(draftCalls, 0);
    assert.equal(result.stopReason, "awaiting_human_input");
    assert.equal(result.artifactId, null);
  });

  it("isolates critic payload from writer chain-of-thought and scratchpad", () => {
    const payload = buildIsolatedCriticPayload({
      subjectTitle: "AI Impact Memo",
      subjectText: "# Scope\nClean deliverable.",
      controlIds: ["c-1", "c-2"],
      evidenceRefs: [
        { excerpt: "Approved scope.", contentHash: "abc123" },
      ],
      writerChainOfThought: "SECRET_REASONING_SHOULD_NOT_LEAK",
      writerPrompt: "SYSTEM_PROMPT_SHOULD_NOT_LEAK",
      draftNotes: "NOTES_SHOULD_NOT_LEAK",
      scratchpad: "SCRATCH_SHOULD_NOT_LEAK",
    });

    assert.deepEqual(Object.keys(payload).sort(), [
      "controlIds",
      "evidenceRefs",
      "subjectText",
      "subjectTitle",
    ]);
    assert.equal(
      JSON.stringify(payload).includes("SHOULD_NOT_LEAK"),
      false,
    );
  });

  it("stops strictly at maxRefinementLoops and preserves immutable v1 alongside v2 drift", async () => {
    const versions = new Map<string, string>();
    const readiness = evaluateContextReadiness({});
    assert.equal(readiness.status, "ready");

    const normalized = normalizeTemplateAgentSpec({
      mode: "template_agent",
      maxRefinementLoops: 99,
      maxCostUsd: 5.0,
    });
    assert.equal(normalized.maxRefinementLoops, 2);

    const result = await runClosedLoopTemplateAgent({
      agentSpec: {
        mode: "template_agent",
        maxRefinementLoops: 1,
        maxCostUsd: 5.0,
        passPolicy: "meets_criteria",
      },
      readiness,
      controlIds: ["c-1", "c-2"],
      estimatedLoopCostUsd: 0.01,
      generateInitialDraft: async () => {
        versions.set("v1", "# Initial\nSparse draft.");
        return {
          artifactId: "art-1",
          versionId: "v1",
          subjectTitle: "Policy Draft",
          subjectText: versions.get("v1")!,
          usageEntries: [
            {
              modelId: "google/gemini-2.5-flash",
              kind: "llm",
              promptTokens: 1000,
              completionTokens: 500,
            },
          ],
        };
      },
      assessVersion: async (draft, criticPayload, previousAssessmentId) => {
        assert.equal("writerChainOfThought" in criticPayload, false);
        if (!previousAssessmentId) {
          return {
            assessmentId: "assess-1",
            overallVerdict: "blocked_mandatory_failure",
            findings: [
              makeFinding("c-1", "A.6.1.2", "failed", 0),
              makeFinding("c-2", "MAP-1.1", "partial", 0.5),
            ],
            usageEntries: [
              {
                modelId: "anthropic/claude-sonnet-5",
                kind: "llm",
                promptTokens: 800,
                completionTokens: 200,
              },
            ],
          };
        }
        return {
          assessmentId: "assess-2",
          overallVerdict: "conditional_remediation_required",
          findings: [
            makeFinding("c-1", "A.6.1.2", "satisfied", 1),
            makeFinding("c-2", "MAP-1.1", "partial", 0.5),
          ],
          usageEntries: [
            {
              modelId: "anthropic/claude-sonnet-5",
              kind: "llm",
              promptTokens: 900,
              completionTokens: 200,
            },
          ],
        };
      },
      generateRemediationDraft: async ({ artifactId, previousVersionId, iteration }) => {
        assert.equal(artifactId, "art-1");
        assert.equal(previousVersionId, "v1");
        const nextId = `v${iteration + 1}`;
        versions.set(nextId, "# Remediated\nAdded impact assessment.");
        return {
          artifactId,
          versionId: nextId,
          subjectTitle: "Policy Draft",
          subjectText: versions.get(nextId)!,
          usageEntries: [
            {
              modelId: "google/gemini-2.5-flash",
              kind: "llm",
              promptTokens: 1200,
              completionTokens: 600,
            },
          ],
        };
      },
    });

    // v1 remains immutable in store alongside v2
    assert.equal(versions.get("v1"), "# Initial\nSparse draft.");
    assert.equal(versions.get("v2"), "# Remediated\nAdded impact assessment.");
    assert.equal(result.initialVersionId, "v1");
    assert.equal(result.finalVersionId, "v2");
    assert.equal(result.refinementIterations, 1);
    assert.equal(result.stopReason, "max_loops_reached");
    assert.ok(result.drift);
    assert.equal(result.drift.summary.improvedCount, 1);
    assert.equal(result.drift.summary.unchangedCount, 1);
    assert.equal(result.usageReport.byModel.length, 2);
    assert.ok(result.usageReport.totalCostUsd > 0);
  });

  it("halts strictly on budget_cap_reached and on evidence_conflict", () => {
    const budgetStop = shouldContinueRefinement({
      overallVerdict: "blocked_mandatory_failure",
      findings: [makeFinding("c-1", "A.6.1.2", "failed", 0, "template_gap")],
      passPolicy: "meets_criteria",
      iterationCount: 0,
      maxRefinementLoops: 2,
      remainingBudgetUsd: 0.01,
      estimatedNextLoopCostUsd: 0.05,
    });
    assert.equal(budgetStop.continue, false);
    assert.equal(budgetStop.stopReason, "budget_cap_reached");

    const conflictStop = shouldContinueRefinement({
      overallVerdict: "conditional_remediation_required",
      findings: [
        makeFinding("c-1", "MEAS-2.5", "partial", 0.5, "evidence_conflict"),
      ],
      passPolicy: "meets_criteria",
      iterationCount: 0,
      maxRefinementLoops: 2,
      remainingBudgetUsd: 5.0,
      estimatedNextLoopCostUsd: 0.01,
    });
    assert.equal(conflictStop.continue, false);
    assert.equal(conflictStop.stopReason, "awaiting_human_input");
  });
});
