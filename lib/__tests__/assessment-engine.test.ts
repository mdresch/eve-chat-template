import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildNonCertificationAttestation,
  computeSubjectContentHash,
  getConformanceDisplayLabel,
  validatePackageProvenance,
  type AssessmentFindingOverrideRecord,
  type AssessmentFindingRecord,
  type StandardControlDef,
  type StandardPackageDef,
} from "../assessment/types.ts";
import {
  aggregateDimensionSummaries,
  computeAssessmentConfidence,
  evaluateHardGateVerdict,
  resolveEffectiveFindingVerdict,
} from "../assessment/verdict-lattice.ts";
import { evaluateDeterministicControlRules } from "../assessment/validators.ts";
import { computeAssessmentFindingDrift } from "../assessment/drift.ts";

function makeControl(overrides: Partial<StandardControlDef>): StandardControlDef {
  return {
    id: overrides.id ?? "ctrl-1",
    packageId: overrides.packageId ?? "pkg-iso-42001",
    controlCode: overrides.controlCode ?? "A.6.1.2",
    dimension: overrides.dimension ?? "iso_alignment",
    category: overrides.category ?? "AI Impact",
    title: overrides.title ?? "Impact Assessment",
    authoritativeRef: overrides.authoritativeRef ?? "ISO/IEC 42001:2023 A.6.1.2",
    authoritativeText: overrides.authoritativeText ?? null,
    interpretationSummary:
      overrides.interpretationSummary ??
      "Assess societal and individual impacts of the AI system prior to deployment.",
    assessmentQuestions: overrides.assessmentQuestions ?? [
      "Is an impact assessment documented?",
    ],
    evidenceRequirements: overrides.evidenceRequirements ?? ["Signed impact memo"],
    deterministicRules: overrides.deterministicRules ?? [],
    mandatory: overrides.mandatory ?? false,
    severity: overrides.severity ?? "medium",
    weight: overrides.weight ?? 1,
  };
}

function makeFinding(
  overrides: Partial<AssessmentFindingRecord>,
): AssessmentFindingRecord {
  return {
    id: overrides.id ?? "find-1",
    runId: overrides.runId ?? "run-1",
    packageId: overrides.packageId ?? "pkg-iso-42001",
    controlId: overrides.controlId ?? "ctrl-1",
    controlCode: overrides.controlCode,
    verdict: overrides.verdict ?? "satisfied",
    evaluatorTier: overrides.evaluatorTier ?? "deterministic",
    score: overrides.score === undefined ? 1 : overrides.score,
    maturityLevel: overrides.maturityLevel ?? null,
    applicabilityRationale: overrides.applicabilityRationale ?? null,
    evidenceRefs: overrides.evidenceRefs ?? [],
    gapDiagnosis: overrides.gapDiagnosis ?? null,
    remediation: overrides.remediation ?? null,
    failureBucket: overrides.failureBucket ?? "none",
    createdAt: overrides.createdAt ?? "2026-11-01T10:00:00.000Z",
  };
}

describe("assessment types, provenance & non-certification attestation", () => {
  it("labels conformance modes accurately and never emits certified compliant", () => {
    const labels = [
      getConformanceDisplayLabel("requirement_conformance"),
      getConformanceDisplayLabel("regulatory_readiness"),
      getConformanceDisplayLabel("guidance_alignment"),
    ];

    assert.deepEqual(labels, [
      "Requirement Conformance",
      "Regulatory Readiness",
      "Guidance Alignment",
    ]);

    for (const label of labels) {
      assert.equal(
        label.toLowerCase().includes("certified compliant"),
        false,
        `Label "${label}" must never claim certified compliance`,
      );
    }

    const attestation = buildNonCertificationAttestation({
      packages: [
        {
          id: "pkg-iso-42001",
          slug: "iso-42001",
          name: "ISO/IEC 42001:2023",
          edition: "2023",
          conformanceMode: "requirement_conformance",
          contentOrigin: "internal_interpretation",
          reviewStatus: "reviewed",
        },
        {
          id: "pkg-nist-ai-rmf",
          slug: "nist-ai-rmf",
          name: "NIST AI RMF 1.0",
          edition: "1.0",
          conformanceMode: "guidance_alignment",
          contentOrigin: "public_authoritative",
          reviewStatus: "approved",
        },
      ],
      rubricVersion: "1.1",
      evaluatorVersions: { deterministic: "1.0", critic: "verification-auditor@1" },
      generatedAt: "2026-11-01T12:00:00.000Z",
    });

    assert.equal(attestation.isCertification, false);
    assert.equal(
      attestation.statement.toLowerCase().includes("certified compliant"),
      false,
    );
    assert.match(attestation.statement, /not a formal certification/i);
    assert.equal(attestation.packages[0].displayLabel, "Requirement Conformance");
    assert.equal(attestation.packages[1].displayLabel, "Guidance Alignment");
  });

  it("enforces package provenance and copyright boundaries", () => {
    const isoPkg: StandardPackageDef = {
      id: "pkg-iso-42001",
      isSystem: true,
      slug: "iso-42001",
      name: "ISO/IEC 42001:2023",
      edition: "2023",
      issuingAuthority: "ISO/IEC",
      conformanceMode: "requirement_conformance",
      sourceEditionRef: "ISO/IEC 42001:2023",
      contentOrigin: "internal_interpretation",
      licenseNotice: "Paraphrased internal interpretation only.",
      reviewStatus: "reviewed",
      status: "active",
    };

    const validResult = validatePackageProvenance(isoPkg, [makeControl({})]);
    assert.equal(validResult.valid, true);

    const leakedTextResult = validatePackageProvenance(isoPkg, [
      makeControl({ authoritativeText: "Verbatim copyrighted clause text." }),
    ]);
    assert.equal(leakedTextResult.valid, false);
    assert.match(leakedTextResult.errors[0], /must not include verbatim/i);

    const licensedMissingNotice: StandardPackageDef = {
      ...isoPkg,
      isSystem: false,
      contentOrigin: "licensed_text",
      licenseNotice: null,
    };
    const licensedResult = validatePackageProvenance(licensedMissingNotice, [
      makeControl({ authoritativeText: "Tenant-licensed text." }),
    ]);
    assert.equal(licensedResult.valid, false);
    assert.match(licensedResult.errors[0], /licenseNotice/i);

    const missingRefResult = validatePackageProvenance(
      { ...isoPkg, sourceEditionRef: "   " },
      [makeControl({ authoritativeRef: "", interpretationSummary: "" })],
    );
    assert.equal(missingRefResult.valid, false);
    assert.equal(missingRefResult.errors.length, 3);
  });

  it("computes deterministic subject hashes regardless of bundle file order", () => {
    const hashA = computeSubjectContentHash({
      subjectKind: "external_bundle",
      sourceSystem: "ADPA",
      bundleManifest: [
        { name: "b-evidence.pdf", mimeType: "application/pdf", contentHash: "AAA111" },
        { name: "a-policy.md", mimeType: "text/markdown", contentHash: "BBB222" },
      ],
    });
    const hashB = computeSubjectContentHash({
      subjectKind: "external_bundle",
      sourceSystem: "adpa",
      bundleManifest: [
        { name: "a-policy.md", mimeType: "TEXT/MARKDOWN", contentHash: "bbb222" },
        { name: "b-evidence.pdf", mimeType: "APPLICATION/PDF", contentHash: "aaa111" },
      ],
    });

    assert.equal(hashA, hashB);
    assert.match(hashA, /^[a-f0-9]{64}$/);
  });
});

describe("hard-gate verdict lattice (v1.1 mandatory-first precedence)", () => {
  it("blocks when a mandatory control fails even if overall quality is 95%", () => {
    const controls = [
      makeControl({ id: "c-mand", controlCode: "REQ-01", mandatory: true }),
      ...Array.from({ length: 19 }, (_, idx) =>
        makeControl({
          id: `c-opt-${idx}`,
          controlCode: `OPT-${idx + 1}`,
          dimension: "deliverable_quality",
          mandatory: false,
        }),
      ),
    ];
    const controlsById = new Map(controls.map((c) => [c.id, c]));
    const findings = [
      makeFinding({ id: "f-mand", controlId: "c-mand", verdict: "failed", score: 0 }),
      ...controls.slice(1).map((c, idx) =>
        makeFinding({
          id: `f-opt-${idx}`,
          controlId: c.id,
          verdict: "satisfied",
          score: 1,
        }),
      ),
    ];

    const result = evaluateHardGateVerdict({ findings, controlsById });
    assert.equal(result.overallVerdict, "blocked_mandatory_failure");
    assert.deepEqual(result.failedMandatoryControlCodes, ["REQ-01"]);

    const dims = aggregateDimensionSummaries({ findings, controlsById });
    const qualityDim = dims.find((d) => d.dimension === "deliverable_quality");
    const isoDim = dims.find((d) => d.dimension === "iso_alignment");
    assert.equal(qualityDim?.weightedScore, 1);
    assert.equal(isoDim?.mandatoryFailures, 1);
  });

  it("blocks when an open critical residual risk exists even if all controls pass", () => {
    const c1 = makeControl({ id: "c1", controlCode: "SEC-01", mandatory: true });
    const controlsById = new Map([[c1.id, c1]]);
    const findings = [makeFinding({ id: "f1", controlId: c1.id, verdict: "satisfied" })];

    const result = evaluateHardGateVerdict({
      findings,
      controlsById,
      criticalRiskCount: 1,
    });
    assert.equal(result.overallVerdict, "blocked_mandatory_failure");
  });

  it("ranks mandatory unassessable ABOVE optional partial findings", () => {
    const cMand = makeControl({ id: "c-mand", controlCode: "GOV-01", mandatory: true });
    const cOpt = makeControl({ id: "c-opt", controlCode: "DOC-02", mandatory: false });
    const controlsById = new Map([
      [cMand.id, cMand],
      [cOpt.id, cOpt],
    ]);
    const findings = [
      makeFinding({
        id: "f-mand",
        controlId: cMand.id,
        verdict: "unassessable",
        score: null,
      }),
      makeFinding({
        id: "f-opt",
        controlId: cOpt.id,
        verdict: "partial",
        score: 0.5,
      }),
    ];

    const result = evaluateHardGateVerdict({ findings, controlsById });
    assert.equal(result.overallVerdict, "unassessable_evidence_gap");
    assert.deepEqual(result.unassessableMandatoryControlCodes, ["GOV-01"]);
    assert.deepEqual(result.partialControlCodes, ["DOC-02"]);
  });

  it("prohibits vacuous passes when zero controls are applicable", () => {
    const c1 = makeControl({ id: "c1", controlCode: "NA-01", mandatory: true });
    const controlsById = new Map([[c1.id, c1]]);
    const findings = [
      makeFinding({
        id: "f1",
        controlId: c1.id,
        verdict: "not_applicable",
        score: null,
        applicabilityRationale: "No automated decisioning in scope.",
      }),
    ];

    const result = evaluateHardGateVerdict({ findings, controlsById });
    assert.equal(result.overallVerdict, "unassessable_evidence_gap");
    assert.equal(result.applicableCount, 0);

    const emptyResult = evaluateHardGateVerdict({
      findings: [],
      controlsById: new Map(),
    });
    assert.equal(emptyResult.overallVerdict, "unassessable_evidence_gap");
  });

  it("returns conditional_remediation_required for partial, optional fail, disputes, maturity, or excess unassessable ratio", () => {
    const cMand = makeControl({ id: "c-mand", controlCode: "M-1", mandatory: true });
    const cOpt1 = makeControl({ id: "c-opt1", controlCode: "O-1", mandatory: false });
    const cOpt2 = makeControl({ id: "c-opt2", controlCode: "O-2", mandatory: false });
    const controlsById = new Map([
      [cMand.id, cMand],
      [cOpt1.id, cOpt1],
      [cOpt2.id, cOpt2],
    ]);

    const partialResult = evaluateHardGateVerdict({
      findings: [
        makeFinding({ id: "f1", controlId: "c-mand", verdict: "satisfied" }),
        makeFinding({ id: "f2", controlId: "c-opt1", verdict: "partial", score: 0.5 }),
        makeFinding({ id: "f3", controlId: "c-opt2", verdict: "satisfied" }),
      ],
      controlsById,
    });
    assert.equal(partialResult.overallVerdict, "conditional_remediation_required");

    const unassessableRatioResult = evaluateHardGateVerdict({
      findings: [
        makeFinding({ id: "f1", controlId: "c-mand", verdict: "satisfied" }),
        makeFinding({ id: "f2", controlId: "c-opt1", verdict: "unassessable", score: null }),
        makeFinding({ id: "f3", controlId: "c-opt2", verdict: "satisfied" }),
      ],
      controlsById,
      maxUnassessableRatio: 0.25,
    });
    assert.equal(
      unassessableRatioResult.overallVerdict,
      "conditional_remediation_required",
    );
    assert.equal(unassessableRatioResult.nonMandatoryUnassessableRatio, 0.5);

    const disputeAndMaturityResult = evaluateHardGateVerdict({
      findings: [
        makeFinding({ id: "f1", controlId: "c-mand", verdict: "satisfied" }),
        makeFinding({ id: "f2", controlId: "c-opt1", verdict: "satisfied" }),
        makeFinding({ id: "f3", controlId: "c-opt2", verdict: "satisfied" }),
      ],
      controlsById,
      unresolvedDisputeCount: 1,
      targetMaturityLevel: 4,
      observedMaturityLevel: 3,
      minCompletenessScore: 0.9,
      completenessScore: 0.95,
      minEvidenceScore: 0.8,
      evidenceScore: 0.85,
    });
    assert.equal(
      disputeAndMaturityResult.overallVerdict,
      "conditional_remediation_required",
    );
    assert.equal(disputeAndMaturityResult.gatingReasons.length, 2);
  });

  it("returns meets_criteria when all mandatory gates and thresholds pass", () => {
    const cMand = makeControl({ id: "c-mand", controlCode: "M-1", mandatory: true });
    const cOpt = makeControl({ id: "c-opt", controlCode: "O-1", mandatory: false });
    const controlsById = new Map([
      [cMand.id, cMand],
      [cOpt.id, cOpt],
    ]);
    const findings = [
      makeFinding({ id: "f1", controlId: "c-mand", verdict: "satisfied" }),
      makeFinding({ id: "f2", controlId: "c-opt", verdict: "satisfied" }),
    ];

    const result = evaluateHardGateVerdict({
      findings,
      controlsById,
      targetMaturityLevel: 3,
      observedMaturityLevel: 4,
      minCompletenessScore: 0.9,
      completenessScore: 0.96,
      minEvidenceScore: 0.8,
      evidenceScore: 0.91,
    });
    assert.equal(result.overallVerdict, "meets_criteria");
  });

  it("applies append-only overrides without mutating immutable findings", () => {
    const cMand = makeControl({ id: "c-mand", controlCode: "M-1", mandatory: true });
    const controlsById = new Map([[cMand.id, cMand]]);
    const originalFinding = makeFinding({
      id: "f1",
      controlId: "c-mand",
      verdict: "failed",
      score: 0,
    });

    const overrides: AssessmentFindingOverrideRecord[] = [
      {
        id: "ovr-1",
        findingId: "f1",
        overrideVerdict: "unassessable",
        applicabilityRationale: "Pending external legal sign-off.",
        overriddenBy: "user-1",
        createdAt: "2026-11-01T11:00:00.000Z",
      },
      {
        id: "ovr-2",
        findingId: "f1",
        overrideVerdict: "satisfied",
        applicabilityRationale: "Legal sign-off attached and verified.",
        overriddenBy: "user-1",
        createdAt: "2026-11-01T12:00:00.000Z",
      },
    ];
    const overridesByFindingId = new Map([["f1", overrides]]);

    const resolved = resolveEffectiveFindingVerdict(
      originalFinding,
      overridesByFindingId,
    );
    assert.equal(originalFinding.verdict, "failed");
    assert.equal(resolved.verdict, "satisfied");
    assert.equal(resolved.evaluatorTier, "human_override");
    assert.equal(resolved.overridden, true);

    const verdict = evaluateHardGateVerdict({
      findings: [originalFinding],
      controlsById,
      overridesByFindingId,
    });
    assert.equal(verdict.overallVerdict, "meets_criteria");
  });
});

describe("confidence math", () => {
  it("computes high confidence for fresh deterministic full coverage and penalizes stale/disputed/unassessable", () => {
    const high = computeAssessmentConfidence({
      findings: [
        makeFinding({ id: "f1", controlId: "c1", evaluatorTier: "deterministic" }),
        makeFinding({ id: "f2", controlId: "c2", evaluatorTier: "hybrid" }),
      ],
    });
    assert.equal(high.label, "high");
    assert.ok(high.score >= 0.8);

    const degraded = computeAssessmentConfidence({
      findings: [
        makeFinding({ id: "f1", controlId: "c1", evaluatorTier: "critic" }),
        makeFinding({
          id: "f2",
          controlId: "c2",
          verdict: "unassessable",
          evaluatorTier: "critic",
          score: null,
        }),
      ],
      staleEvidenceCount: 2,
      unresolvedDisputeCount: 1,
    });
    assert.equal(degraded.label, "low");
    assert.ok(degraded.score < 0.55);

    const empty = computeAssessmentConfidence({ findings: [] });
    assert.equal(empty.score, 0);
    assert.equal(empty.label, "low");
  });
});

describe("Tier A deterministic validators", () => {
  it("evaluates all 6 deterministic rule kinds and returns unassessable when inputs are missing", () => {
    const control = makeControl({
      id: "c-det",
      controlCode: "DET-01",
      deterministicRules: [
        {
          kind: "required_section",
          id: "r-sec",
          headingPattern: "Risk\\s+Assessment",
          minCharsAfterHeading: 20,
          mandatory: true,
        },
        {
          kind: "regex_match",
          id: "r-reg",
          pattern: "Owner:\\s+\\w+",
          mandatory: true,
        },
        {
          kind: "min_citations",
          id: "r-cit",
          minCount: 2,
          mandatory: true,
        },
        {
          kind: "max_unresolved_disputes",
          id: "r-dis",
          maxCount: 0,
          mandatory: true,
        },
        {
          kind: "freshness_max_days",
          id: "r-fresh",
          maxDays: 90,
          mandatory: false,
        },
        {
          kind: "sheet_formula_required",
          id: "r-form",
          minFormulaCount: 1,
          mandatory: false,
        },
      ],
    });

    const missing = evaluateDeterministicControlRules(control, {});
    assert.equal(missing.verdict, "unassessable");
    assert.equal(missing.score, null);

    const passing = evaluateDeterministicControlRules(control, {
      text: "# Risk Assessment\nAll critical risks are scored and mitigated [1].\nOwner: Alice [2].",
      unresolvedDisputeCount: 0,
      evidenceAgesDays: [14, 45],
      formulaCount: 3,
    });
    assert.equal(passing.verdict, "satisfied");
    assert.equal(passing.score, 1);

    const partialOptional = evaluateDeterministicControlRules(control, {
      text: "# Risk Assessment\nAll critical risks are scored and mitigated [1].\nOwner: Alice [2].",
      unresolvedDisputeCount: 0,
      evidenceAgesDays: [120],
      formulaCount: 2,
    });
    assert.equal(partialOptional.verdict, "partial");
    assert.equal(partialOptional.score, 0.8333);

    const mandatoryFail = evaluateDeterministicControlRules(control, {
      text: "# Summary\nNo risk heading and no owner.",
      unresolvedDisputeCount: 1,
      evidenceAgesDays: [10],
      formulaCount: 2,
    });
    assert.equal(mandatoryFail.verdict, "failed");
    assert.ok(mandatoryFail.gapDiagnosis && mandatoryFail.gapDiagnosis.length > 0);
  });
});

describe("v1 -> v2 finding drift diff", () => {
  it("classifies improved, regressed, unchanged, newly_applicable, and no_longer_applicable controls", () => {
    const prev = [
      makeFinding({ id: "p1", controlId: "c1", controlCode: "C-1", verdict: "failed", score: 0 }),
      makeFinding({ id: "p2", controlId: "c2", controlCode: "C-2", verdict: "satisfied", score: 1 }),
      makeFinding({ id: "p3", controlId: "c3", controlCode: "C-3", verdict: "partial", score: 0.5 }),
      makeFinding({ id: "p4", controlId: "c4", controlCode: "C-4", verdict: "partial", score: 0.5 }),
    ];
    const next = [
      makeFinding({ id: "n1", controlId: "c1", controlCode: "C-1", verdict: "satisfied", score: 1 }),
      makeFinding({ id: "n2", controlId: "c2", controlCode: "C-2", verdict: "partial", score: 0.5 }),
      makeFinding({ id: "n3", controlId: "c3", controlCode: "C-3", verdict: "partial", score: 0.5 }),
      makeFinding({
        id: "n4",
        controlId: "c4",
        controlCode: "C-4",
        verdict: "not_applicable",
        score: null,
      }),
      makeFinding({ id: "n5", controlId: "c5", controlCode: "C-5", verdict: "unassessable", score: null }),
    ];

    const drift = computeAssessmentFindingDrift(prev, next);
    const byId = new Map(drift.entries.map((entry) => [entry.controlId, entry]));

    assert.equal(byId.get("c1")?.status, "improved");
    assert.equal(byId.get("c1")?.scoreDelta, 1);
    assert.equal(byId.get("c2")?.status, "regressed");
    assert.equal(byId.get("c2")?.scoreDelta, -0.5);
    assert.equal(byId.get("c3")?.status, "unchanged");
    assert.equal(byId.get("c4")?.status, "no_longer_applicable");
    assert.equal(byId.get("c5")?.status, "newly_applicable");

    assert.deepEqual(drift.summary, {
      improvedCount: 1,
      regressedCount: 1,
      unchangedCount: 1,
      newlyApplicableCount: 1,
      noLongerApplicableCount: 1,
      netDelta: 0,
    });
  });
});
