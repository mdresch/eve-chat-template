import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  resolveCrossStandardEvidenceReuse,
  validateControlMapping,
} from "../assessment/standards-mapping.ts";
import type {
  AssessmentFindingRecord,
  StandardControlDef,
  StandardControlMappingDef,
} from "../assessment/types.ts";

function makeTargetControl(
  id: string,
  packageId: string,
  controlCode: string,
): StandardControlDef {
  return {
    id,
    packageId,
    controlCode,
    dimension: "iso_alignment",
    title: controlCode,
    authoritativeRef: `${packageId}:${controlCode}`,
    interpretationSummary: `Objective for ${controlCode}.`,
    assessmentQuestions: [],
    evidenceRequirements: [],
    deterministicRules: [],
    mandatory: true,
    severity: "high",
    weight: 1,
  };
}

describe("cross-standard mapping resolver", () => {
  it("rejects self-mappings and blank IDs", () => {
    const selfMap = validateControlMapping({
      id: "m-self",
      sourceControlId: "iso42001:A.6.1.2",
      targetControlId: "iso42001:A.6.1.2",
      relationship: "equivalent_intent",
    });
    assert.equal(selfMap.valid, false);
    assert.match(selfMap.errors[0], /Self-mapping/i);

    const blankMap = validateControlMapping({
      id: "m-blank",
      sourceControlId: " ",
      targetControlId: "nist:MAP-1.1",
      relationship: "supports",
    });
    assert.equal(blankMap.valid, false);

    const validMap = validateControlMapping({
      id: "m-ok",
      sourceControlId: "iso42001:A.6.1.2",
      targetControlId: "nist:MAP-1.1",
      relationship: "equivalent_intent",
    });
    assert.equal(validMap.valid, true);
  });

  it("reuses deduplicated evidence across ISO 42001, NIST AI RMF, ISO 27001 & EU AI Act with zero compliance auto-inheritance", () => {
    const sharedEvidence = {
      chunkId: "chunk-impact-01",
      artifactId: "art-policy-01",
      pageOrRow: "p.4",
      excerpt: "AI impact assessment approved by Risk Committee.",
      contentHash: "a1b2c3d4e5f6",
    };

    const primaryFindings: AssessmentFindingRecord[] = [
      {
        id: "find-iso42001",
        runId: "run-1",
        packageId: "pkg-iso-42001",
        controlId: "iso42001:A.6.1.2",
        verdict: "satisfied",
        evaluatorTier: "deterministic",
        score: 1,
        evidenceRefs: [sharedEvidence],
        createdAt: "2026-11-01T10:00:00.000Z",
      },
      {
        id: "find-iso27001",
        runId: "run-1",
        packageId: "pkg-iso-27001",
        controlId: "iso27001:A.5.31",
        verdict: "satisfied",
        evaluatorTier: "hybrid",
        score: 1,
        evidenceRefs: [sharedEvidence],
        createdAt: "2026-11-01T10:00:00.000Z",
      },
    ];

    const targetControls: StandardControlDef[] = [
      makeTargetControl("nist:MAP-1.1", "pkg-nist-ai-rmf", "MAP-1.1"),
      makeTargetControl("eu-ai-act:Art.9", "pkg-eu-ai-act", "Art.9"),
      makeTargetControl("eu-ai-act:Art.13", "pkg-eu-ai-act", "Art.13"),
    ];

    const mappings: StandardControlMappingDef[] = [
      // Bidirectional equivalent_intent (target listed as source)
      {
        id: "m1",
        sourceControlId: "nist:MAP-1.1",
        targetControlId: "iso42001:A.6.1.2",
        relationship: "equivalent_intent",
      },
      // Duplicate evidence via partial_overlap should be deduplicated
      {
        id: "m2",
        sourceControlId: "iso27001:A.5.31",
        targetControlId: "eu-ai-act:Art.9",
        relationship: "partial_overlap",
      },
      // Directional stricter_than -> EU AI Act Art.9
      {
        id: "m3",
        sourceControlId: "iso42001:A.6.1.2",
        targetControlId: "eu-ai-act:Art.9",
        relationship: "stricter_than",
      },
      // Directional supports in WRONG direction (should NOT match target Art.13)
      {
        id: "m4",
        sourceControlId: "eu-ai-act:Art.13",
        targetControlId: "iso42001:A.6.1.2",
        relationship: "supports",
      },
      // Invalid self-mapping must be ignored
      {
        id: "m5",
        sourceControlId: "eu-ai-act:Art.13",
        targetControlId: "eu-ai-act:Art.13",
        relationship: "equivalent_intent",
      },
    ];

    const plans = resolveCrossStandardEvidenceReuse({
      primaryFindings,
      targetControls,
      mappings,
    });
    const byTarget = new Map(plans.map((p) => [p.targetControlId, p]));

    const nistPlan = byTarget.get("nist:MAP-1.1");
    assert.ok(nistPlan);
    assert.equal(nistPlan.inheritedVerdict, null);
    assert.equal(nistPlan.requiresIndependentEvaluation, true);
    assert.equal(nistPlan.reusableEvidenceRefs.length, 1);
    assert.equal(
      nistPlan.reusableEvidenceRefs[0].reusedFromControlId,
      "iso42001:A.6.1.2",
    );
    assert.equal(
      nistPlan.reusableEvidenceRefs[0].mappingRelationship,
      "equivalent_intent",
    );

    const euArt9Plan = byTarget.get("eu-ai-act:Art.9");
    assert.ok(euArt9Plan);
    assert.equal(euArt9Plan.inheritedVerdict, null);
    assert.equal(euArt9Plan.requiresIndependentEvaluation, true);
    assert.equal(euArt9Plan.reusableEvidenceRefs.length, 1);
    assert.ok(
      euArt9Plan.mappingNotes.some((n) => n.toLowerCase().includes("stricter")),
    );

    const euArt13Plan = byTarget.get("eu-ai-act:Art.13");
    assert.ok(euArt13Plan);
    assert.equal(euArt13Plan.inheritedVerdict, null);
    assert.equal(euArt13Plan.requiresIndependentEvaluation, true);
    assert.equal(euArt13Plan.reusableEvidenceRefs.length, 0);
  });
});
