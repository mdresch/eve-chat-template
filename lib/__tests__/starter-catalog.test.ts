import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { getStarterCatalogBundle } from "../assessment/starter-catalog.ts";
import {
  resolveCrossStandardEvidenceReuse,
  validateControlMapping,
} from "../assessment/standards-mapping.ts";
import {
  validatePackageProvenance,
  type AssessmentFindingRecord,
  type ConformanceMode,
  type ContentOrigin,
} from "../assessment/types.ts";
import { evaluateDeterministicControlRules } from "../assessment/validators.ts";

const EXPECTED_PACKAGES: ReadonlyArray<{
  readonly slug: string;
  readonly conformanceMode: ConformanceMode;
  readonly contentOrigin: ContentOrigin;
}> = [
  { slug: "iso-9001", conformanceMode: "requirement_conformance", contentOrigin: "internal_interpretation" },
  { slug: "iso-27001", conformanceMode: "requirement_conformance", contentOrigin: "internal_interpretation" },
  { slug: "iso-42001", conformanceMode: "requirement_conformance", contentOrigin: "internal_interpretation" },
  { slug: "iso-31000", conformanceMode: "guidance_alignment", contentOrigin: "internal_interpretation" },
  { slug: "iso-21502", conformanceMode: "guidance_alignment", contentOrigin: "internal_interpretation" },
  { slug: "nist-csf-2", conformanceMode: "guidance_alignment", contentOrigin: "public_authoritative" },
  { slug: "nist-ai-rmf", conformanceMode: "guidance_alignment", contentOrigin: "public_authoritative" },
  { slug: "nist-800-53", conformanceMode: "guidance_alignment", contentOrigin: "public_authoritative" },
  { slug: "cobit-2019", conformanceMode: "guidance_alignment", contentOrigin: "internal_interpretation" },
  { slug: "pmbok-7", conformanceMode: "guidance_alignment", contentOrigin: "internal_interpretation" },
  { slug: "eu-ai-act", conformanceMode: "regulatory_readiness", contentOrigin: "public_authoritative" },
  { slug: "gdpr", conformanceMode: "regulatory_readiness", contentOrigin: "public_authoritative" },
];

describe("starter standards catalog", () => {
  it("contains all 12 required starter packages with exact conformanceMode and contentOrigin", () => {
    const { packages } = getStarterCatalogBundle();
    assert.equal(packages.length, 12);

    const bySlug = new Map(packages.map((p) => [p.slug, p]));
    for (const expected of EXPECTED_PACKAGES) {
      const actual = bySlug.get(expected.slug);
      assert.ok(actual, `Missing starter package "${expected.slug}"`);
      assert.equal(actual.isSystem, true);
      assert.equal(actual.conformanceMode, expected.conformanceMode);
      assert.equal(actual.contentOrigin, expected.contentOrigin);
      assert.equal(actual.status, "active");
    }
  });

  it("passes provenance validation with zero verbatim text on internal_interpretation packages", () => {
    const { packages, controls } = getStarterCatalogBundle();

    for (const pkg of packages) {
      const pkgControls = controls.filter((c) => c.packageId === pkg.id);
      assert.ok(
        pkgControls.length >= 3,
        `Starter package "${pkg.slug}" should define at least 3 controls`,
      );

      const validation = validatePackageProvenance(pkg, pkgControls);
      assert.equal(
        validation.valid,
        true,
        `Provenance validation failed for "${pkg.slug}": ${validation.errors.join("; ")}`,
      );

      if (pkg.contentOrigin === "internal_interpretation") {
        for (const ctrl of pkgControls) {
          assert.equal(
            ctrl.authoritativeText ?? null,
            null,
            `Control "${ctrl.controlCode}" in "${pkg.slug}" must not embed verbatim standard text`,
          );
        }
      }
    }
  });

  it("has unique (packageId, controlCode) keys and valid executable Tier A rules", () => {
    const { packages, controls } = getStarterCatalogBundle();
    const pkgIds = new Set(packages.map((p) => p.id));
    const seenPairs = new Set<string>();

    const sampleSubject = {
      text: [
        "# Scope and Context",
        "This system operates under defined organizational governance and AI lifecycle oversight.",
        "# Impact Assessment",
        "Potential societal, security, and privacy impacts have been evaluated with mitigations [1].",
        "# Regulatory Compliance",
        "Applicable obligations include legal, contractual, and data protection requirements with human oversight [2].",
        "# Risk Management",
        "Owner: Risk Lead. Risks, likelihood, residual treatment, and DPIA screening are reviewed quarterly.",
      ].join("\n"),
      unresolvedDisputeCount: 0,
      evidenceAgesDays: [30],
      formulaCount: 2,
    };

    for (const ctrl of controls) {
      assert.ok(pkgIds.has(ctrl.packageId), `Unknown packageId "${ctrl.packageId}"`);
      const pairKey = `${ctrl.packageId}::${ctrl.controlCode}`;
      assert.equal(
        seenPairs.has(pairKey),
        false,
        `Duplicate control key "${pairKey}"`,
      );
      seenPairs.add(pairKey);

      const evaluation = evaluateDeterministicControlRules(ctrl, sampleSubject);
      assert.equal(evaluation.evaluatorTier, "deterministic");
      for (const ruleResult of evaluation.ruleResults) {
        assert.equal(
          ruleResult.detail.toLowerCase().includes("invalid regex"),
          false,
          `Invalid regex in control "${ctrl.controlCode}" rule "${ruleResult.ruleId}"`,
        );
      }
    }
  });

  it("validates all starter mappings and guarantees zero compliance auto-inheritance", () => {
    const { controls, mappings } = getStarterCatalogBundle();
    const controlById = new Map(controls.map((c) => [c.id, c]));
    assert.ok(mappings.length >= 14);

    for (const mapping of mappings) {
      const validation = validateControlMapping(mapping);
      assert.equal(
        validation.valid,
        true,
        `Invalid starter mapping "${mapping.id}": ${validation.errors.join("; ")}`,
      );
      assert.ok(controlById.has(mapping.sourceControlId));
      assert.ok(controlById.has(mapping.targetControlId));
    }

    const sampleFindings: AssessmentFindingRecord[] = controls.map((ctrl) => ({
      id: `find-${ctrl.id}`,
      runId: "run-starter-test",
      packageId: ctrl.packageId,
      controlId: ctrl.id,
      controlCode: ctrl.controlCode,
      verdict: "satisfied",
      evaluatorTier: "deterministic",
      score: 1,
      evidenceRefs: [
        {
          artifactId: "art-1",
          excerpt: `Evidence for ${ctrl.controlCode}`,
          contentHash: `hash-${ctrl.id}`,
        },
      ],
      createdAt: "2026-12-31T00:00:00.000Z",
    }));

    const plans = resolveCrossStandardEvidenceReuse({
      primaryFindings: sampleFindings,
      targetControls: controls,
      mappings,
    });

    for (const plan of plans) {
      assert.equal(plan.inheritedVerdict, null);
      assert.equal(plan.requiresIndependentEvaluation, true);
    }

    assert.ok(
      plans.some((p) => p.reusableEvidenceRefs.length > 0),
      "Expected at least one mapped control to surface reusable evidence refs",
    );
  });
});
