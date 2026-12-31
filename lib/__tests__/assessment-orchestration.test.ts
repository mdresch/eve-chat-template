import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  extractArtifactTextAndMetrics,
  renderAssessmentMarkdownReport,
  runDeterministicAssessmentEvaluation,
  toAssessmentOpenLineageEvent,
} from "../assessment/engine.ts";
import { getStarterCatalogBundle } from "../assessment/starter-catalog.ts";
import { NON_CERTIFICATION_NOTICE } from "../assessment/types.ts";

describe("extractArtifactTextAndMetrics", () => {
  it("extracts text, citations, and formula counts across document, sheet, slides, and board", () => {
    const doc = extractArtifactTextAndMetrics("document", {
      kind: "document",
      markdown: "# Risk Assessment\nMitigations verified [1] and [2].",
    });
    assert.match(doc.text, /Risk Assessment/);
    assert.equal(doc.citationCount, 2);
    assert.equal(doc.formulaCount, 0);

    const sheet = extractArtifactTextAndMetrics("sheet", {
      kind: "sheet",
      sheets: [
        {
          id: "s1",
          name: "KPIs",
          columns: [{ key: "A" }, { key: "B" }],
          cells: {
            A1: { raw: "Total" },
            B1: { raw: "100", formula: "=SUM(B2:B4)" },
            B2: { raw: "=AVERAGE(C1:C5)" },
          },
        },
      ],
    });
    assert.equal(sheet.formulaCount, 2);
    assert.match(sheet.text, /# KPIs/);

    const slides = extractArtifactTextAndMetrics("slides", {
      kind: "slides",
      theme: { id: "clean-light" },
      slides: [
        {
          id: "sl1",
          layout: "title",
          title: "AI Governance Review",
          blocks: [
            { id: "b1", type: "bullets", items: ["Human oversight verified [1]"] },
            { id: "b2", type: "metrics", items: [{ label: "Coverage", value: "91%" }] },
          ],
          speakerNotes: "Reviewed by committee.",
        },
      ],
    });
    assert.match(slides.text, /AI Governance Review/);
    assert.match(slides.text, /Human oversight verified/);
    assert.equal(slides.citationCount, 1);

    const board = extractArtifactTextAndMetrics("board", {
      kind: "board",
      view: "kanban",
      columns: [{ id: "todo", title: "To Do" }],
      items: [
        {
          id: "i1",
          columnId: "todo",
          title: "Complete DPIA",
          owner: "Alice",
          riskLevel: "high",
        },
      ],
    });
    assert.match(board.text, /Complete DPIA/);
    assert.match(board.text, /Owner: Alice/);
  });
});

describe("runDeterministicAssessmentEvaluation (multi-standard)", () => {
  it("evaluates 4 starter standards simultaneously with zero compliance auto-inheritance and computes v1->v2 drift", () => {
    const bundle = getStarterCatalogBundle();
    const targetSlugs = new Set([
      "iso-42001",
      "nist-ai-rmf",
      "iso-27001",
      "eu-ai-act",
    ]);
    const packages = bundle.packages.filter((p) => targetSlugs.has(p.slug));
    const pkgIds = new Set(packages.map((p) => p.id));
    const controls = bundle.controls.filter((c) => pkgIds.has(c.packageId));
    const mappings = bundle.mappings;

    assert.equal(packages.length, 4);

    // v1: sparse draft missing required regulatory & impact assessment sections
    const v1 = runDeterministicAssessmentEvaluation({
      runId: "run-v1",
      subject: {
        id: "subj-v1",
        title: "AI Policy Draft",
        subjectKind: "external_document",
        sourceSystem: "adpa",
        contentHash: "1".repeat(64),
      },
      packages,
      controls,
      mappings,
      subjectInput: {
        text: "# Overview\nInitial placeholder draft.",
        unresolvedDisputeCount: 0,
      },
      generatedAt: "2026-12-31T10:00:00.000Z",
    });

    assert.equal(v1.hardGate.overallVerdict, "blocked_mandatory_failure");
    assert.equal(v1.attestation.isCertification, false);
    assert.equal(v1.drift, null);

    // Every cross-standard plan must refuse verdict auto-inheritance
    for (const plan of v1.crossStandardPlans) {
      assert.equal(plan.inheritedVerdict, null);
      assert.equal(plan.requiresIndependentEvaluation, true);
    }

    // Separate per-dimension summaries must stay uncollapsed
    assert.ok(v1.dimensionSummaries.length >= 3);

    // v2: remediated document satisfying required sections, citations, and human oversight
    const v2 = runDeterministicAssessmentEvaluation({
      runId: "run-v2",
      subject: {
        id: "subj-v2",
        title: "AI Policy Draft v2",
        subjectKind: "external_document",
        sourceSystem: "adpa",
        contentHash: "2".repeat(64),
      },
      packages,
      controls,
      mappings,
      subjectInput: {
        text: [
          "# Context and Scope",
          "Our organization acts as an AI deployer and provider across internal analytics workflows.",
          "# Security Policy and Governance",
          "Ownership rests with the Chief Information Security Officer, reviewed quarterly with documented approval.",
          "# Legal and Regulatory Compliance",
          "Applicable EU AI Act, GDPR, and contractual obligations are registered and tracked with human oversight [1].",
          "# AI Impact Assessment and Intended Use",
          "Potential impacts on individuals and society were evaluated prior to deployment, with residual risk mitigations and human-in-the-loop override controls [2].",
          "# Risk Management",
          "A continuous lifecycle AI risk management system identifies, scores, and treats foreseeable risks with logged audit trails.",
        ].join("\n"),
        unresolvedDisputeCount: 0,
        evidenceAgesDays: [14],
      },
      previousFindings: v1.findings,
      generatedAt: "2026-12-31T12:00:00.000Z",
    });

    assert.equal(v2.hardGate.failedMandatoryControlCodes.length, 0);
    assert.ok(v2.drift);
    assert.ok(v2.drift.summary.improvedCount >= 4);
    assert.equal(v2.drift.summary.regressedCount, 0);

    // Ensure reused evidence refs are annotated without inheriting verdicts
    const art9Finding = v2.findings.find(
      (f) => f.controlId === "sys-ctrl-euai-art-9",
    );
    assert.ok(art9Finding);
    assert.ok(
      art9Finding.evidenceRefs.some(
        (ref) => ref.reusedFromControlId === "sys-ctrl-iso42001-6-1-2",
      ),
    );

    const olEvent = toAssessmentOpenLineageEvent({
      runId: "run-v2",
      eventTime: "2026-12-31T12:00:00.000Z",
      subject: {
        id: "subj-v2",
        title: "AI Policy Draft v2",
        subjectKind: "external_document",
        sourceSystem: "adpa",
        contentHash: "2".repeat(64),
      },
      packageIds: Array.from(pkgIds),
      evidenceHashes: ["2".repeat(64)],
      rubricVersion: "1.1",
      overallVerdict: v2.hardGate.overallVerdict,
      confidenceScore: v2.confidence.score,
      confidenceLabel: v2.confidence.label,
    });
    assert.equal(olEvent.eventType, "COMPLETE");
    assert.equal(olEvent.producer, "eve-assessment-engine");
    assert.equal(
      (olEvent.run.facets.assessment as Record<string, unknown>).isCertification,
      false,
    );

    const markdown = renderAssessmentMarkdownReport({
      runId: "run-v2",
      createdAt: "2026-12-31T12:00:00.000Z",
      subject: {
        id: "subj-v2",
        title: "AI Policy Draft v2",
        subjectKind: "external_document",
        sourceSystem: "adpa",
        contentHash: "2".repeat(64),
      },
      packages,
      overallVerdict: v2.hardGate.overallVerdict,
      confidenceScore: v2.confidence.score,
      confidenceLabel: v2.confidence.label,
      dimensionSummaries: v2.dimensionSummaries,
      findings: v2.findings,
      drift: v2.drift,
    });
    assert.equal(
      markdown.toLowerCase().includes("certified compliant"),
      false,
    );
    assert.ok(markdown.includes("Requirement Conformance"));
    assert.ok(markdown.includes("Guidance Alignment"));
    assert.ok(markdown.includes("Regulatory Readiness"));
    assert.ok(markdown.includes(NON_CERTIFICATION_NOTICE));
  });
});
