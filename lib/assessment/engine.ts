import type { OpenLineageEvent } from "../canvas/lineage.ts";
import type {
  WorkspaceArtifactContent,
  WorkspaceArtifactKind,
} from "../canvas/types.ts";
import {
  computeAssessmentFindingDrift,
  type FindingDriftResult,
} from "./drift.ts";
import {
  resolveCrossStandardEvidenceReuse,
  type CrossStandardReusePlan,
} from "./standards-mapping.ts";
import {
  NON_CERTIFICATION_NOTICE,
  buildNonCertificationAttestation,
  getConformanceDisplayLabel,
  type AssessmentAttestation,
  type AssessmentDimensionSummary,
  type AssessmentFindingOverrideRecord,
  type AssessmentFindingRecord,
  type EvidenceRef,
  type FailureBucket,
  type StandardControlDef,
  type StandardControlMappingDef,
  type StandardPackageDef,
  type SubjectKind,
} from "./types.ts";
import {
  evaluateDeterministicControlRules,
  type DeterministicSubjectInput,
} from "./validators.ts";
import {
  aggregateDimensionSummaries,
  computeAssessmentConfidence,
  evaluateHardGateVerdict,
  resolveEffectiveFindingVerdict,
  type ConfidenceResult,
  type HardGateVerdictResult,
} from "./verdict-lattice.ts";

export type ExtractedArtifactMetrics = {
  readonly text: string;
  readonly formulaCount: number;
  readonly citationCount: number;
};

function countCitationMarkers(text: string): number {
  const seen = new Set<string>();
  for (const match of text.matchAll(/\[(\d{1,4})\]/g)) {
    seen.add(`b:${match[1]}`);
  }
  for (const match of text.matchAll(/#eve-cite-(\d{1,4})/gi)) {
    seen.add(`e:${match[1]}`);
  }
  return seen.size;
}

/**
 * Extracts normalized plain/markdown text, spreadsheet formula count, and
 * citation marker count from any of the six canvas artifact kinds.
 */
export function extractArtifactTextAndMetrics(
  kind: WorkspaceArtifactKind,
  content: WorkspaceArtifactContent,
): ExtractedArtifactMetrics {
  let text = "";
  let formulaCount = 0;

  if (kind === "document" && content.kind === "document") {
    text = content.markdown ?? "";
  } else if (kind === "sheet" && content.kind === "sheet") {
    const lines: string[] = [];
    for (const tab of content.sheets) {
      lines.push(`# ${tab.name}`);
      const cellEntries = Object.entries(tab.cells).sort(([a], [b]) =>
        a < b ? -1 : a > b ? 1 : 0,
      );
      for (const [cellKey, cell] of cellEntries) {
        const formula = cell.formula?.trim();
        const raw = cell.raw?.trim() ?? "";
        if (formula && formula.startsWith("=")) {
          formulaCount += 1;
        } else if (raw.startsWith("=")) {
          formulaCount += 1;
        }
        if (raw || formula) {
          lines.push(`${cellKey}: ${raw}${formula ? ` (${formula})` : ""}`);
        }
      }
    }
    text = lines.join("\n");
  } else if (kind === "slides" && content.kind === "slides") {
    const parts: string[] = [];
    for (const slide of content.slides) {
      parts.push(`# ${slide.title}`);
      if (slide.subtitle) {
        parts.push(slide.subtitle);
      }
      for (const block of slide.blocks) {
        if (block.type === "text") {
          parts.push(block.markdown);
        } else if (block.type === "bullets") {
          for (const item of block.items) {
            parts.push(`- ${item}`);
          }
        } else if (block.type === "metrics") {
          for (const metric of block.items) {
            parts.push(
              `${metric.label}: ${metric.value}${metric.delta ? ` (${metric.delta})` : ""}`,
            );
          }
        } else if (block.type === "table") {
          parts.push(block.headers.join(" | "));
          for (const row of block.rows) {
            parts.push(row.join(" | "));
          }
        } else if (block.type === "image" && block.alt) {
          parts.push(`[Image: ${block.alt}]`);
        }
      }
      if (slide.speakerNotes) {
        parts.push(slide.speakerNotes);
      }
    }
    text = parts.join("\n");
  } else if (kind === "board" && content.kind === "board") {
    const colTitles = new Map(content.columns.map((c) => [c.id, c.title]));
    const lines: string[] = [];
    for (const col of content.columns) {
      lines.push(`## ${col.title}`);
      for (const item of content.items.filter((i) => i.columnId === col.id)) {
        const meta = [
          item.owner ? `Owner: ${item.owner}` : null,
          item.priority ? `Priority: ${item.priority}` : null,
          item.riskLevel ? `Risk: ${item.riskLevel}` : null,
          item.dueDate ? `Due: ${item.dueDate}` : null,
        ]
          .filter(Boolean)
          .join(", ");
        lines.push(
          `- ${item.title}${meta ? ` (${meta})` : ""}${item.description ? `\n  ${item.description}` : ""}`,
        );
      }
    }
    // Include any orphaned items defensively
    for (const item of content.items) {
      if (!colTitles.has(item.columnId)) {
        lines.push(`- ${item.title}${item.description ? `: ${item.description}` : ""}`);
      }
    }
    text = lines.join("\n");
  } else if (kind === "media" && content.kind === "media") {
    const lines: string[] = [];
    for (const item of content.items) {
      lines.push(`# ${item.title} (${item.mediaType})`);
      if (item.caption) {
        lines.push(item.caption);
      }
      if (item.sourceUrl) {
        lines.push(`Source: ${item.sourceUrl}`);
      }
      for (const ann of item.annotations ?? []) {
        lines.push(`- ${ann.label}: ${ann.note}`);
      }
    }
    text = lines.join("\n");
  } else if (kind === "browser" && content.kind === "browser") {
    const lines: string[] = [];
    if (content.title) {
      lines.push(`# ${content.title}`);
    }
    if (content.url) {
      lines.push(`URL: ${content.url}`);
    }
    if (content.snapshot?.excerptMarkdown) {
      lines.push(content.snapshot.excerptMarkdown);
    }
    text = lines.join("\n");
  }

  return {
    text,
    formulaCount,
    citationCount: countCitationMarkers(text),
  };
}

export type AssessmentEvaluationSubjectMeta = {
  readonly id: string;
  readonly title: string;
  readonly subjectKind: SubjectKind;
  readonly sourceSystem: string;
  readonly contentHash: string;
};

export type AssessmentEvaluationResult = {
  readonly findings: readonly AssessmentFindingRecord[];
  readonly hardGate: HardGateVerdictResult;
  readonly confidence: ConfidenceResult;
  readonly dimensionSummaries: readonly AssessmentDimensionSummary[];
  readonly attestation: AssessmentAttestation;
  readonly drift: FindingDriftResult | null;
  readonly crossStandardPlans: readonly CrossStandardReusePlan[];
};

function inferFailureBucket(
  verdict: AssessmentFindingRecord["verdict"],
  hasUnresolvedDisputes: boolean,
): FailureBucket {
  if (verdict === "satisfied" || verdict === "not_applicable") {
    return "none";
  }
  if (hasUnresolvedDisputes) {
    return "evidence_conflict";
  }
  if (verdict === "unassessable") {
    return "context_gap";
  }
  return "template_gap";
}

function buildExcerptSnippet(text: string | null | undefined): string {
  if (!text) {
    return "";
  }
  const normalized = text.replace(/\s+/g, " ").trim();
  return normalized.length > 220 ? `${normalized.slice(0, 217)}...` : normalized;
}

/**
 * Pure deterministic Tier A assessment orchestrator across one or more
 * versioned standard packages. Reuses mapped evidence observations while
 * guaranteeing zero compliance auto-inheritance across standards.
 */
export function runDeterministicAssessmentEvaluation(input: {
  readonly runId: string;
  readonly subject: AssessmentEvaluationSubjectMeta;
  readonly packages: readonly StandardPackageDef[];
  readonly controls: readonly StandardControlDef[];
  readonly mappings: readonly StandardControlMappingDef[];
  readonly subjectInput: DeterministicSubjectInput;
  readonly previousFindings?: readonly AssessmentFindingRecord[];
  readonly previousOverridesByFindingId?: ReadonlyMap<
    string,
    readonly AssessmentFindingOverrideRecord[]
  >;
  readonly criticalRiskCount?: number;
  readonly unresolvedDisputeCount?: number;
  readonly staleEvidenceCount?: number;
  readonly targetMaturityLevel?: number | null;
  readonly observedMaturityLevel?: number | null;
  readonly maxUnassessableRatio?: number;
  readonly minCompletenessScore?: number | null;
  readonly minEvidenceScore?: number | null;
  readonly rubricVersion?: string;
  readonly generatedAt?: string;
  readonly makeFindingId?: (controlId: string, index: number) => string;
}): AssessmentEvaluationResult {
  const generatedAt = input.generatedAt ?? new Date().toISOString();
  const rubricVersion = input.rubricVersion ?? "1.1";
  const packageIdSet = new Set(input.packages.map((p) => p.id));
  const selectedControls = input.controls.filter((c) =>
    packageIdSet.has(c.packageId),
  );
  const controlsById = new Map(selectedControls.map((c) => [c.id, c]));
  const hasDisputes = (input.unresolvedDisputeCount ?? 0) > 0;

  const baseRefs: EvidenceRef[] =
    input.subjectInput.evidenceRefs && input.subjectInput.evidenceRefs.length > 0
      ? [...input.subjectInput.evidenceRefs]
      : input.subjectInput.text && input.subjectInput.text.trim().length > 0
        ? [
            {
              excerpt: buildExcerptSnippet(input.subjectInput.text),
              contentHash: input.subject.contentHash,
            },
          ]
        : [];

  // Pass 1: Evaluate every control independently using Tier A deterministic rules.
  const primaryFindings: AssessmentFindingRecord[] = selectedControls.map(
    (control, index) => {
      const evaluation = evaluateDeterministicControlRules(control, {
        ...input.subjectInput,
        evidenceRefs: baseRefs,
      });

      const failedOrMissingRules = evaluation.ruleResults.filter(
        (r) => r.status !== "passed",
      );
      const remediation =
        failedOrMissingRules.length > 0
          ? failedOrMissingRules
              .map((r) => `Remediate rule "${r.ruleId}" (${r.kind}): ${r.detail}`)
              .join(" ")
          : null;

      return {
        id: input.makeFindingId
          ? input.makeFindingId(control.id, index)
          : `${input.runId}:finding:${index + 1}`,
        runId: input.runId,
        packageId: control.packageId,
        controlId: control.id,
        controlCode: control.controlCode,
        verdict: evaluation.verdict,
        evaluatorTier: "deterministic",
        score: evaluation.score,
        maturityLevel: null,
        applicabilityRationale:
          evaluation.verdict === "unassessable"
            ? "Deterministic evaluation lacked sufficient input evidence."
            : null,
        evidenceRefs:
          evaluation.verdict === "unassessable" ? [] : evaluation.evidenceRefs,
        gapDiagnosis: evaluation.gapDiagnosis,
        remediation,
        failureBucket: inferFailureBucket(evaluation.verdict, hasDisputes),
        createdAt: generatedAt,
      };
    },
  );

  // Pass 2: Attach deduplicated cross-standard evidence observations without inheriting verdicts.
  const crossStandardPlans = resolveCrossStandardEvidenceReuse({
    primaryFindings,
    targetControls: selectedControls,
    mappings: input.mappings,
  });
  const planByTargetId = new Map(
    crossStandardPlans.map((plan) => [plan.targetControlId, plan]),
  );

  const findings: AssessmentFindingRecord[] = primaryFindings.map((finding) => {
    const plan = planByTargetId.get(finding.controlId);
    if (!plan || plan.reusableEvidenceRefs.length === 0) {
      return finding;
    }

    const indexByKey = new Map<string, number>();
    const mergedRefs = [...finding.evidenceRefs];
    for (let i = 0; i < mergedRefs.length; i += 1) {
      const ref = mergedRefs[i];
      const key = `${ref.contentHash.toLowerCase()}|${ref.chunkId ?? ""}|${ref.artifactId ?? ""}|${ref.pageOrRow ?? ""}`;
      indexByKey.set(key, i);
    }
    for (const reused of plan.reusableEvidenceRefs) {
      const key = `${reused.contentHash.toLowerCase()}|${reused.chunkId ?? ""}|${reused.artifactId ?? ""}|${reused.pageOrRow ?? ""}`;
      const existingIndex = indexByKey.get(key);
      if (existingIndex === undefined) {
        indexByKey.set(key, mergedRefs.length);
        mergedRefs.push(reused);
      } else if (
        !mergedRefs[existingIndex].reusedFromControlId &&
        reused.reusedFromControlId
      ) {
        mergedRefs[existingIndex] = {
          ...mergedRefs[existingIndex],
          reusedFromControlId: reused.reusedFromControlId,
          mappingRelationship: reused.mappingRelationship ?? null,
        };
      }
    }

    return {
      ...finding,
      evidenceRefs: mergedRefs,
    };
  });

  const hardGate = evaluateHardGateVerdict({
    findings,
    controlsById,
    criticalRiskCount: input.criticalRiskCount,
    unresolvedDisputeCount: input.unresolvedDisputeCount,
    targetMaturityLevel: input.targetMaturityLevel,
    observedMaturityLevel: input.observedMaturityLevel,
    maxUnassessableRatio: input.maxUnassessableRatio,
    minCompletenessScore: input.minCompletenessScore,
    minEvidenceScore: input.minEvidenceScore,
  });

  const confidence = computeAssessmentConfidence({
    findings,
    staleEvidenceCount: input.staleEvidenceCount,
    unresolvedDisputeCount: input.unresolvedDisputeCount,
  });

  const dimensionSummaries = aggregateDimensionSummaries({
    findings,
    controlsById,
  });

  const attestation = buildNonCertificationAttestation({
    packages: input.packages,
    rubricVersion,
    evaluatorVersions: {
      tierA: "deterministic-v1.1",
      lattice: "mandatory-first-v1.1",
    },
    generatedAt,
  });

  const drift =
    input.previousFindings && input.previousFindings.length > 0
      ? computeAssessmentFindingDrift(input.previousFindings, findings, {
          previousOverridesByFindingId: input.previousOverridesByFindingId,
        })
      : null;

  return {
    findings,
    hardGate,
    confidence,
    dimensionSummaries,
    attestation,
    drift,
    crossStandardPlans,
  };
}

export function toAssessmentOpenLineageEvent(input: {
  readonly runId: string;
  readonly eventTime: string;
  readonly subject: AssessmentEvaluationSubjectMeta;
  readonly packageIds: readonly string[];
  readonly evidenceHashes: readonly string[];
  readonly rubricVersion: string;
  readonly overallVerdict: string;
  readonly confidenceScore: number;
  readonly confidenceLabel: string;
  readonly isStale?: boolean;
}): OpenLineageEvent {
  return {
    eventType: "COMPLETE",
    eventTime: input.eventTime,
    producer: "eve-assessment-engine",
    run: {
      runId: input.runId,
      facets: {
        assessment: {
          overallVerdict: input.overallVerdict,
          confidenceScore: input.confidenceScore,
          confidenceLabel: input.confidenceLabel,
          rubricVersion: input.rubricVersion,
          packageIds: [...input.packageIds],
          isCertification: false,
          isStale: Boolean(input.isStale),
        },
      },
    },
    job: {
      namespace: "eve.assessment",
      name: "multidimensional_assessment",
    },
    inputs: [
      {
        namespace: `eve.subject.${input.subject.sourceSystem}`,
        name: input.subject.id,
        facets: {
          subjectTitle: input.subject.title,
          subjectKind: input.subject.subjectKind,
          contentHash: input.subject.contentHash,
          evidenceHashes: [...input.evidenceHashes],
        },
      },
    ],
    outputs: [
      {
        namespace: "eve.assessment.scorecard",
        name: input.runId,
        facets: {
          overallVerdict: input.overallVerdict,
          confidenceLabel: input.confidenceLabel,
          isCertification: false,
        },
      },
    ],
  };
}

function formatPercent(value: number | null): string {
  if (value === null || !Number.isFinite(value)) {
    return "n/a";
  }
  return `${Math.round(value * 100)}%`;
}

/**
 * Renders a Markdown remediation report carrying conformance-mode labels
 * (never "certified compliant"), separate dimension scores, optional v1->v2
 * finding drift, and the mandatory non-certification attestation footer.
 */
export function renderAssessmentMarkdownReport(input: {
  readonly runId: string;
  readonly createdAt: string;
  readonly subject: AssessmentEvaluationSubjectMeta;
  readonly packages: readonly StandardPackageDef[];
  readonly overallVerdict: string;
  readonly confidenceScore: number;
  readonly confidenceLabel: string;
  readonly maturityLevel?: number | null;
  readonly dimensionSummaries: readonly AssessmentDimensionSummary[];
  readonly findings: readonly AssessmentFindingRecord[];
  readonly overridesByFindingId?: ReadonlyMap<
    string,
    readonly AssessmentFindingOverrideRecord[]
  >;
  readonly drift?: FindingDriftResult | null;
  readonly isStale?: boolean;
}): string {
  const packageById = new Map(input.packages.map((p) => [p.id, p]));
  const lines: string[] = [
    `# Assessment Report: ${input.subject.title}`,
    "",
    `- **Run ID:** \`${input.runId}\``,
    `- **Generated At:** ${input.createdAt}`,
    `- **Subject Source:** \`${input.subject.sourceSystem}\` (\`${input.subject.subjectKind}\`)`,
    `- **Subject SHA-256:** \`${input.subject.contentHash}\``,
    `- **Overall Verdict:** \`${input.overallVerdict}\``,
    `- **Assessment Confidence:** \`${input.confidenceLabel}\` (${formatPercent(input.confidenceScore)})`,
    ...(input.maturityLevel != null
      ? [`- **Maturity Level:** Level ${input.maturityLevel}/5`]
      : []),
    ...(input.isStale
      ? ["- **Lifecycle Status:** `stale` — upstream evidence or standard edition changed"]
      : []),
    "",
    "## Assessed Standard Packages",
    "",
    "| Package | Edition | Mode | Origin |",
    "| --- | --- | --- | --- |",
    ...input.packages.map(
      (pkg) =>
        `| ${pkg.name} | ${pkg.edition} | ${getConformanceDisplayLabel(pkg.conformanceMode)} | \`${pkg.contentOrigin}\` |`,
    ),
    "",
    "## Multidimensional Breakdown",
    "",
    "| Dimension | Applicable | Satisfied | Partial | Failed | Unassessable | Coverage | Score |",
    "| --- | --- | --- | --- | --- | --- | --- | --- |",
    ...input.dimensionSummaries.map(
      (dim) =>
        `| \`${dim.dimension}\` | ${dim.applicableCount} | ${dim.satisfiedCount} | ${dim.partialCount} | ${dim.failedCount} | ${dim.unassessableCount} | ${formatPercent(dim.coverageRatio)} | ${formatPercent(dim.weightedScore)} |`,
    ),
    "",
  ];

  if (input.drift) {
    lines.push(
      "## Finding Drift (Previous → Current)",
      "",
      `- Improved: ${input.drift.summary.improvedCount}`,
      `- Regressed: ${input.drift.summary.regressedCount}`,
      `- Unchanged: ${input.drift.summary.unchangedCount}`,
      `- Newly applicable: ${input.drift.summary.newlyApplicableCount}`,
      `- No longer applicable: ${input.drift.summary.noLongerApplicableCount}`,
      `- Net delta: ${input.drift.summary.netDelta >= 0 ? "+" : ""}${input.drift.summary.netDelta}`,
      "",
    );
  }

  lines.push(
    "## Control Findings & Remediation",
    "",
    "| Package | Control | Verdict | Tier | Reused Evidence | Gap / Remediation |",
    "| --- | --- | --- | --- | --- | --- |",
  );

  for (const finding of input.findings) {
    const pkg = packageById.get(finding.packageId);
    const effective = resolveEffectiveFindingVerdict(
      finding,
      input.overridesByFindingId,
    );
    const reusedFrom = Array.from(
      new Set(
        finding.evidenceRefs
          .map((ref) => ref.reusedFromControlId)
          .filter((id): id is string => Boolean(id)),
      ),
    );
    const notes = [
      finding.gapDiagnosis,
      finding.remediation,
      effective.overridden
        ? `Override rationale: ${effective.latestOverride?.applicabilityRationale ?? "provided"}`
        : null,
    ]
      .filter(Boolean)
      .join(" ")
      .replace(/\|/g, "\\|")
      .replace(/\r?\n/g, " ");

    lines.push(
      `| ${pkg?.name ?? finding.packageId} | \`${finding.controlCode ?? finding.controlId}\` | \`${effective.verdict}\` | \`${effective.evaluatorTier}\` | ${reusedFrom.length > 0 ? reusedFrom.join(", ") : "—"} | ${notes || "—"} |`,
    );
  }

  lines.push(
    "",
    "---",
    "",
    "## Non-Certification Attestation",
    "",
    NON_CERTIFICATION_NOTICE,
    "",
  );

  return lines.join("\n");
}
