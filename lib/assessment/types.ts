import { computeContentHash } from "../canvas/lineage.ts";

export const ASSESSMENT_DIMENSIONS = [
  "requirements_compliance",
  "iso_alignment",
  "nist_alignment",
  "regulatory_compliance",
  "industry_standards",
  "organizational_policies",
  "maturity",
  "evidence_quality",
  "completeness",
  "consistency",
  "traceability",
  "risk_exposure",
  "operational_effectiveness",
  "deliverable_quality",
  "assessment_confidence",
] as const;
export type AssessmentDimension = (typeof ASSESSMENT_DIMENSIONS)[number];

export const CONTROL_VERDICTS = [
  "satisfied",
  "partial",
  "failed",
  "not_applicable",
  "unassessable",
] as const;
export type ControlVerdict = (typeof CONTROL_VERDICTS)[number];

export const OVERALL_VERDICTS = [
  "blocked_mandatory_failure",
  "unassessable_evidence_gap",
  "conditional_remediation_required",
  "meets_criteria",
] as const;
export type OverallVerdict = (typeof OVERALL_VERDICTS)[number];

export const CONFORMANCE_MODES = [
  "requirement_conformance",
  "regulatory_readiness",
  "guidance_alignment",
] as const;
export type ConformanceMode = (typeof CONFORMANCE_MODES)[number];

export const CONTENT_ORIGINS = [
  "public_authoritative",
  "licensed_text",
  "internal_interpretation",
] as const;
export type ContentOrigin = (typeof CONTENT_ORIGINS)[number];

export const PACKAGE_REVIEW_STATUSES = [
  "draft",
  "reviewed",
  "approved",
] as const;
export type PackageReviewStatus = (typeof PACKAGE_REVIEW_STATUSES)[number];

export const PACKAGE_STATUSES = [
  "draft",
  "active",
  "superseded",
  "archived",
] as const;
export type PackageStatus = (typeof PACKAGE_STATUSES)[number];

export const CONTROL_SEVERITIES = [
  "critical",
  "high",
  "medium",
  "low",
] as const;
export type ControlSeverity = (typeof CONTROL_SEVERITIES)[number];

export const CONTROL_MAPPING_RELATIONSHIPS = [
  "equivalent_intent",
  "partial_overlap",
  "supports",
  "stricter_than",
] as const;
export type ControlMappingRelationship =
  (typeof CONTROL_MAPPING_RELATIONSHIPS)[number];

export const SUBJECT_KINDS = [
  "workspace_artifact",
  "workspace_attachment",
  "external_document",
  "external_bundle",
  "process_record",
] as const;
export type SubjectKind = (typeof SUBJECT_KINDS)[number];

export const EVALUATOR_TIERS = [
  "deterministic",
  "critic",
  "hybrid",
  "human_override",
] as const;
export type EvaluatorTier = (typeof EVALUATOR_TIERS)[number];

export const AUTOMATED_EVALUATOR_TIERS = [
  "deterministic",
  "critic",
  "hybrid",
] as const;
export type AutomatedEvaluatorTier = (typeof AUTOMATED_EVALUATOR_TIERS)[number];

export const FAILURE_BUCKETS = [
  "context_gap",
  "template_gap",
  "evidence_conflict",
  "execution_gap",
  "rubric_drift",
  "none",
] as const;
export type FailureBucket = (typeof FAILURE_BUCKETS)[number];

export const RETENTION_POLICIES = [
  "standard",
  "ephemeral_source",
] as const;
export type RetentionPolicy = (typeof RETENTION_POLICIES)[number];

export const CONFIDENCE_LABELS = ["low", "moderate", "high"] as const;
export type ConfidenceLabel = (typeof CONFIDENCE_LABELS)[number];

export type DeterministicRuleSpec =
  | {
      readonly kind: "required_section";
      readonly id: string;
      readonly headingPattern: string;
      readonly minCharsAfterHeading?: number;
      readonly mandatory?: boolean;
      readonly description?: string;
    }
  | {
      readonly kind: "regex_match";
      readonly id: string;
      readonly pattern: string;
      readonly flags?: string;
      readonly mustMatch?: boolean;
      readonly mandatory?: boolean;
      readonly description?: string;
    }
  | {
      readonly kind: "min_citations";
      readonly id: string;
      readonly minCount: number;
      readonly mandatory?: boolean;
      readonly description?: string;
    }
  | {
      readonly kind: "max_unresolved_disputes";
      readonly id: string;
      readonly maxCount: number;
      readonly mandatory?: boolean;
      readonly description?: string;
    }
  | {
      readonly kind: "freshness_max_days";
      readonly id: string;
      readonly maxDays: number;
      readonly mandatory?: boolean;
      readonly description?: string;
    }
  | {
      readonly kind: "sheet_formula_required";
      readonly id: string;
      readonly minFormulaCount: number;
      readonly mandatory?: boolean;
      readonly description?: string;
    };

export type StandardPackageDef = {
  readonly id: string;
  readonly isSystem: boolean;
  readonly slug: string;
  readonly name: string;
  readonly edition: string;
  readonly issuingAuthority: string;
  readonly conformanceMode: ConformanceMode;
  readonly sourceEditionRef: string;
  readonly contentOrigin: ContentOrigin;
  readonly licenseNotice: string | null;
  readonly reviewStatus: PackageReviewStatus;
  readonly reviewedBy?: string | null;
  readonly reviewedAt?: string | null;
  readonly status: PackageStatus;
  readonly effectiveDate?: string | null;
  readonly supersededById?: string | null;
  readonly applicabilityCriteria?: Readonly<Record<string, unknown>>;
  readonly scoringMethodology?: Readonly<Record<string, unknown>>;
};

export type StandardControlDef = {
  readonly id: string;
  readonly packageId: string;
  readonly controlCode: string;
  readonly dimension: AssessmentDimension;
  readonly category?: string | null;
  readonly title: string;
  readonly authoritativeRef: string;
  readonly authoritativeText?: string | null;
  readonly interpretationSummary: string;
  readonly assessmentQuestions: readonly string[];
  readonly evidenceRequirements: readonly string[];
  readonly deterministicRules: readonly DeterministicRuleSpec[];
  readonly mandatory: boolean;
  readonly severity: ControlSeverity;
  readonly weight: number;
};

export type StandardControlMappingDef = {
  readonly id: string;
  readonly sourceControlId: string;
  readonly targetControlId: string;
  readonly relationship: ControlMappingRelationship;
  readonly rationale?: string | null;
};

export type EvidenceRef = {
  readonly chunkId?: string | null;
  readonly artifactId?: string | null;
  readonly pageOrRow?: string | null;
  readonly excerpt: string;
  readonly contentHash: string;
  readonly reusedFromControlId?: string | null;
  readonly mappingRelationship?: ControlMappingRelationship | null;
};

export type AssessmentFindingRecord = {
  readonly id: string;
  readonly runId: string;
  readonly packageId: string;
  readonly controlId: string;
  readonly controlCode?: string;
  readonly verdict: ControlVerdict;
  readonly evaluatorTier: AutomatedEvaluatorTier;
  readonly score: number | null;
  readonly maturityLevel?: number | null;
  readonly applicabilityRationale?: string | null;
  readonly evidenceRefs: readonly EvidenceRef[];
  readonly gapDiagnosis?: string | null;
  readonly remediation?: string | null;
  readonly failureBucket?: FailureBucket | null;
  readonly createdAt: string;
};

export type AssessmentFindingOverrideRecord = {
  readonly id: string;
  readonly findingId: string;
  readonly overrideVerdict: ControlVerdict;
  readonly applicabilityRationale: string;
  readonly overriddenBy: string;
  readonly auditEventId?: string | null;
  readonly createdAt: string;
};

export type AssessmentStaleReason = {
  readonly reason: "evidence_changed" | "standard_superseded";
  readonly detectedAt?: string;
  readonly details?: string;
  readonly changedIds?: readonly string[];
};

export type AssessmentRunStatusRecord = {
  readonly runId: string;
  readonly isStale: boolean;
  readonly staleReason: AssessmentStaleReason | null;
  readonly supersededByRunId: string | null;
  readonly updatedAt: string;
};

export type AssessmentDimensionSummary = {
  readonly dimension: AssessmentDimension;
  readonly totalControls: number;
  readonly applicableCount: number;
  readonly satisfiedCount: number;
  readonly partialCount: number;
  readonly failedCount: number;
  readonly unassessableCount: number;
  readonly notApplicableCount: number;
  readonly mandatoryFailures: number;
  readonly mandatoryUnassessable: number;
  readonly coverageRatio: number | null;
  readonly weightedScore: number | null;
};

export type AssessmentAttestationPackage = {
  readonly packageId: string;
  readonly slug: string;
  readonly name: string;
  readonly edition: string;
  readonly conformanceMode: ConformanceMode;
  readonly displayLabel: string;
  readonly contentOrigin: ContentOrigin;
  readonly reviewStatus: PackageReviewStatus;
};

export type AssessmentAttestation = {
  readonly statement: string;
  readonly isCertification: false;
  readonly generatedAt: string;
  readonly rubricVersion: string;
  readonly evaluatorVersions: Readonly<Record<string, string>>;
  readonly packages: readonly AssessmentAttestationPackage[];
};

export type AssessmentBundleManifestEntry = {
  readonly name: string;
  readonly mimeType: string;
  readonly contentHash: string;
  readonly attachmentId?: string | null;
};

export type AssessmentSubjectHashInput = {
  readonly subjectKind: SubjectKind;
  readonly sourceSystem: string;
  readonly content?: unknown;
  readonly bundleManifest?: readonly AssessmentBundleManifestEntry[] | null;
  readonly externalVersion?: string | null;
};

export type ProvenanceValidationResult = {
  readonly valid: boolean;
  readonly errors: readonly string[];
};

const CONFORMANCE_DISPLAY_LABELS: Record<ConformanceMode, string> = {
  requirement_conformance: "Requirement Conformance",
  regulatory_readiness: "Regulatory Readiness",
  guidance_alignment: "Guidance Alignment",
};

export function getConformanceDisplayLabel(mode: ConformanceMode): string {
  return CONFORMANCE_DISPLAY_LABELS[mode];
}

export const NON_CERTIFICATION_NOTICE =
  "This assessment reports internal coverage, readiness, and alignment metrics generated by eve. It is not a formal certification, audit opinion, or legal compliance determination issued by ISO, IEC, NIST, PMI, ISACA, or any regulatory authority.";

export function buildNonCertificationAttestation(input: {
  readonly packages: readonly Pick<
    StandardPackageDef,
    | "id"
    | "slug"
    | "name"
    | "edition"
    | "conformanceMode"
    | "contentOrigin"
    | "reviewStatus"
  >[];
  readonly rubricVersion: string;
  readonly evaluatorVersions?: Readonly<Record<string, string>>;
  readonly generatedAt?: string;
}): AssessmentAttestation {
  return {
    statement: NON_CERTIFICATION_NOTICE,
    isCertification: false,
    generatedAt: input.generatedAt ?? new Date().toISOString(),
    rubricVersion: input.rubricVersion,
    evaluatorVersions: {
      ...(input.evaluatorVersions ?? {}),
    },
    packages: input.packages.map((pkg) => ({
      packageId: pkg.id,
      slug: pkg.slug,
      name: pkg.name,
      edition: pkg.edition,
      conformanceMode: pkg.conformanceMode,
      displayLabel: getConformanceDisplayLabel(pkg.conformanceMode),
      contentOrigin: pkg.contentOrigin,
      reviewStatus: pkg.reviewStatus,
    })),
  };
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

/**
 * Validates package and control provenance & copyright boundaries:
 * - Every package requires a non-empty `sourceEditionRef`.
 * - `licensed_text` packages require a non-empty `licenseNotice`.
 * - `internal_interpretation` packages must not store verbatim `authoritativeText`.
 * - Every control requires `authoritativeRef` and `interpretationSummary`.
 */
export function validatePackageProvenance(
  pkg: StandardPackageDef,
  controls: readonly StandardControlDef[],
): ProvenanceValidationResult {
  const errors: string[] = [];

  if (!isNonEmptyString(pkg.sourceEditionRef)) {
    errors.push(
      `Package "${pkg.slug}" is missing required sourceEditionRef.`,
    );
  }

  if (
    pkg.contentOrigin === "licensed_text" &&
    !isNonEmptyString(pkg.licenseNotice)
  ) {
    errors.push(
      `Package "${pkg.slug}" with contentOrigin "licensed_text" requires a non-empty licenseNotice.`,
    );
  }

  for (const control of controls) {
    if (!isNonEmptyString(control.authoritativeRef)) {
      errors.push(
        `Control "${control.controlCode}" in package "${pkg.slug}" is missing required authoritativeRef.`,
      );
    }

    if (!isNonEmptyString(control.interpretationSummary)) {
      errors.push(
        `Control "${control.controlCode}" in package "${pkg.slug}" is missing required interpretationSummary.`,
      );
    }

    if (
      pkg.contentOrigin === "internal_interpretation" &&
      isNonEmptyString(control.authoritativeText)
    ) {
      errors.push(
        `Control "${control.controlCode}" in internal_interpretation package "${pkg.slug}" must not include verbatim authoritativeText.`,
      );
    }
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Computes a canonical SHA-256 hex digest over an assessment subject or
 * multi-file bundle manifest so findings bind immutably to exact input bytes.
 */
export function computeSubjectContentHash(
  input: AssessmentSubjectHashInput,
): string {
  const sortedBundle = input.bundleManifest
    ? [...input.bundleManifest]
        .map((entry) => ({
          name: entry.name.trim(),
          mimeType: entry.mimeType.trim().toLowerCase(),
          contentHash: entry.contentHash.trim().toLowerCase(),
          ...(entry.attachmentId ? { attachmentId: entry.attachmentId } : {}),
        }))
        .sort((a, b) => {
          const nameCmp = compareStrings(a.name, b.name);
          if (nameCmp !== 0) {
            return nameCmp;
          }
          return compareStrings(a.contentHash, b.contentHash);
        })
    : null;

  return computeContentHash({
    subjectKind: input.subjectKind,
    sourceSystem: input.sourceSystem.trim().toLowerCase(),
    externalVersion: input.externalVersion ?? null,
    content: input.content ?? null,
    bundleManifest: sortedBundle,
  });
}
