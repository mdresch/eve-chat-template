import { createHash, randomUUID } from "node:crypto";
import { del } from "@vercel/blob";
import { and, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import {
  extractArtifactTextAndMetrics,
  runDeterministicAssessmentEvaluation,
} from "@/lib/assessment/engine";
import { validateControlMapping } from "@/lib/assessment/standards-mapping";
import {
  computeSubjectContentHash,
  validatePackageProvenance,
  type AssessmentAttestation,
  type AssessmentBundleManifestEntry,
  type AssessmentDimensionSummary,
  type AssessmentFindingOverrideRecord,
  type AssessmentFindingRecord,
  type AssessmentRunStatusRecord,
  type AssessmentStaleReason,
  type ConfidenceLabel,
  type ConformanceMode,
  type ControlVerdict,
  type EvidenceRef,
  type OverallVerdict,
  type PackageStatus,
  type RetentionPolicy,
  type StandardControlDef,
  type StandardControlMappingDef,
  type StandardPackageDef,
  type SubjectKind,
} from "@/lib/assessment/types";
import {
  computeAssessmentFindingDrift,
  type FindingDriftResult,
} from "@/lib/assessment/drift";
import {
  computeAssessmentConfidence,
  evaluateHardGateVerdict,
  type ConfidenceResult,
  type HardGateVerdictResult,
} from "@/lib/assessment/verdict-lattice";
import { isStrictHttpsUrl } from "@/lib/canvas/lineage";
import {
  appendExecutionAuditEvent,
  isAuditSchemaMissingError,
} from "@/lib/db/audit";
import { db } from "@/lib/db/client";
import {
  createWorkspaceJob,
  updateWorkspaceJobProgress,
} from "@/lib/db/jobs";
import {
  artifactLineageEdge,
  assessmentFinding,
  assessmentFindingOverride,
  assessmentRun,
  assessmentRunStatus,
  assessmentSubject,
  standardControl,
  standardControlMapping,
  standardPackage,
  workspaceArtifact,
  workspaceArtifactVersion,
  workspaceAttachment,
  workspaceChunk,
  type AssessmentFinding,
  type AssessmentFindingOverride,
  type AssessmentRun,
  type AssessmentRunStatus,
  type AssessmentSubject,
  type StandardControl,
  type StandardControlMapping,
  type StandardPackage,
} from "@/lib/db/schema";
import { ensureStarterStandardsSeeded } from "@/lib/db/standards-seed";

export function isAssessmentSchemaMissingError(error: unknown): boolean {
  if (!error || typeof error !== "object") {
    return false;
  }
  const err = error as { code?: unknown; message?: unknown; cause?: unknown };
  if (err.code === "42P01" || err.code === "42703") {
    return true;
  }
  const message = typeof err.message === "string" ? err.message : "";
  if (
    /relation "(?:standard_package|standard_control|standard_control_mapping|assessment_subject|assessment_run|assessment_run_status|assessment_finding|assessment_finding_override)" does not exist/i.test(
      message,
    )
  ) {
    return true;
  }
  if (err.cause && err.cause !== error) {
    return isAssessmentSchemaMissingError(err.cause);
  }
  return false;
}

function toPackageDef(row: StandardPackage): StandardPackageDef {
  return {
    id: row.id,
    isSystem: row.isSystem,
    slug: row.slug,
    name: row.name,
    edition: row.edition,
    issuingAuthority: row.issuingAuthority,
    conformanceMode: row.conformanceMode,
    sourceEditionRef: row.sourceEditionRef,
    contentOrigin: row.contentOrigin,
    licenseNotice: row.licenseNotice ?? null,
    reviewStatus: row.reviewStatus,
    reviewedBy: row.reviewedBy ?? null,
    reviewedAt: row.reviewedAt ? row.reviewedAt.toISOString() : null,
    status: row.status,
    effectiveDate: row.effectiveDate ? row.effectiveDate.toISOString() : null,
    supersededById: row.supersededById ?? null,
    applicabilityCriteria: row.applicabilityCriteria ?? {},
    scoringMethodology: row.scoringMethodology ?? {},
  };
}

function toControlDef(row: StandardControl): StandardControlDef {
  return {
    id: row.id,
    packageId: row.packageId,
    controlCode: row.controlCode,
    dimension: row.dimension,
    category: row.category ?? null,
    title: row.title,
    authoritativeRef: row.authoritativeRef,
    authoritativeText: row.authoritativeText ?? null,
    interpretationSummary: row.interpretationSummary,
    assessmentQuestions: Array.isArray(row.assessmentQuestions)
      ? row.assessmentQuestions
      : [],
    evidenceRequirements: Array.isArray(row.evidenceRequirements)
      ? row.evidenceRequirements
      : [],
    deterministicRules: Array.isArray(row.deterministicRules)
      ? row.deterministicRules
      : [],
    mandatory: row.mandatory,
    severity: row.severity,
    weight: Number(row.weight ?? 1),
  };
}

function toMappingDef(row: StandardControlMapping): StandardControlMappingDef {
  return {
    id: row.id,
    sourceControlId: row.sourceControlId,
    targetControlId: row.targetControlId,
    relationship: row.relationship,
    rationale: row.rationale ?? null,
  };
}

function toFindingRecord(
  row: AssessmentFinding,
  controlCodeById?: ReadonlyMap<string, string>,
): AssessmentFindingRecord {
  return {
    id: row.id,
    runId: row.runId,
    packageId: row.packageId,
    controlId: row.controlId,
    controlCode: controlCodeById?.get(row.controlId),
    verdict: row.verdict,
    evaluatorTier: row.evaluatorTier,
    score: row.score != null ? Number(row.score) : null,
    maturityLevel: row.maturityLevel ?? null,
    applicabilityRationale: row.applicabilityRationale ?? null,
    evidenceRefs: Array.isArray(row.evidenceRefs) ? row.evidenceRefs : [],
    gapDiagnosis: row.gapDiagnosis ?? null,
    remediation: row.remediation ?? null,
    failureBucket: row.failureBucket ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

function toOverrideRecord(
  row: AssessmentFindingOverride,
): AssessmentFindingOverrideRecord {
  return {
    id: row.id,
    findingId: row.findingId,
    overrideVerdict: row.overrideVerdict,
    applicabilityRationale: row.applicabilityRationale,
    overriddenBy: row.overriddenBy,
    auditEventId: row.auditEventId ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

function toRunStatusRecord(row: AssessmentRunStatus): AssessmentRunStatusRecord {
  return {
    runId: row.runId,
    isStale: row.isStale,
    staleReason: row.staleReason ?? null,
    supersededByRunId: row.supersededByRunId ?? null,
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toSubjectDto(row: AssessmentSubject) {
  return {
    id: row.id,
    userId: row.userId,
    workspaceId: row.workspaceId ?? null,
    subjectKind: row.subjectKind,
    sourceSystem: row.sourceSystem,
    internalArtifactId: row.internalArtifactId ?? null,
    internalVersionId: row.internalVersionId ?? null,
    attachmentId: row.attachmentId ?? null,
    externalId: row.externalId ?? null,
    externalUrl: row.externalUrl ?? null,
    externalVersion: row.externalVersion ?? null,
    title: row.title,
    contentHash: row.contentHash,
    bundleManifest: row.bundleManifest ?? null,
    retentionPolicy: row.retentionPolicy,
    capturedAt: row.capturedAt.toISOString(),
  };
}

export type StandardPackageSummaryDto = StandardPackageDef & {
  readonly controlCount: number;
};

export type StandardPackageDetailDto = {
  readonly package: StandardPackageDef;
  readonly controls: readonly StandardControlDef[];
  readonly mappings: readonly StandardControlMappingDef[];
};

export type AssessmentRunListItemDto = {
  readonly id: string;
  readonly workspaceId: string | null;
  readonly subjectId: string;
  readonly subjectTitle: string;
  readonly subjectKind: SubjectKind;
  readonly sourceSystem: string;
  readonly contentHash: string;
  readonly internalArtifactId: string | null;
  readonly jobId: string | null;
  readonly previousRunId: string | null;
  readonly packageIds: readonly string[];
  readonly overallVerdict: OverallVerdict;
  readonly confidenceScore: number;
  readonly confidenceLabel: ConfidenceLabel;
  readonly maturityLevel: number | null;
  readonly isStale: boolean;
  readonly staleReason: AssessmentStaleReason | null;
  readonly supersededByRunId: string | null;
  readonly createdAt: string;
};

export type AssessmentRunDetailDto = {
  readonly run: {
    readonly id: string;
    readonly userId: string;
    readonly workspaceId: string | null;
    readonly subjectId: string;
    readonly jobId: string | null;
    readonly previousRunId: string | null;
    readonly packageIds: readonly string[];
    readonly evidenceHashes: readonly string[];
    readonly rubricVersion: string;
    readonly overallVerdict: OverallVerdict;
    readonly dimensionScores: readonly AssessmentDimensionSummary[];
    readonly confidenceScore: number;
    readonly confidenceLabel: ConfidenceLabel;
    readonly maturityLevel: number | null;
    readonly costUsdEstimated: number;
    readonly modelBreakdown: Readonly<Record<string, unknown>> | null;
    readonly idempotencyKey: string | null;
    readonly attestation: AssessmentAttestation;
    readonly createdAt: string;
  };
  readonly status: AssessmentRunStatusRecord;
  readonly subject: ReturnType<typeof toSubjectDto>;
  readonly packages: readonly StandardPackageDef[];
  readonly controls: readonly StandardControlDef[];
  readonly findings: readonly AssessmentFindingRecord[];
  readonly overrides: readonly AssessmentFindingOverrideRecord[];
  readonly effectiveHardGate: HardGateVerdictResult;
  readonly effectiveConfidence: ConfidenceResult;
  readonly drift: FindingDriftResult | null;
};

function actionDigestOf(payload: unknown): string {
  return createHash("sha256")
    .update(JSON.stringify(payload), "utf8")
    .digest("hex");
}

async function safeAppendAssessmentAudit(input: {
  readonly tenantId: string;
  readonly workspaceId?: string | null;
  readonly runId?: string | null;
  readonly eventName: string;
  readonly toolOrCmd: string;
  readonly target: string;
  readonly payload: unknown;
  readonly affectedResources?: readonly Record<string, unknown>[];
}): Promise<string | null> {
  try {
    const receipt = await appendExecutionAuditEvent({
      tenantId: input.tenantId,
      workspaceId: input.workspaceId ?? null,
      runId: input.runId ?? null,
      actorType: "human",
      actorId: input.tenantId,
      eventName: input.eventName,
      policyId: "assessment-governance",
      policyVersion: "1.1",
      verdict: "allow",
      riskClass: "read_only",
      actionDigest: actionDigestOf(input.payload),
      provider: "policy",
      isolationClass: "trusted_internal",
      toolOrCmd: input.toolOrCmd,
      target: input.target,
      status: "ok",
      affectedResources: input.affectedResources ? [...input.affectedResources] : [],
    });
    return receipt.eventId;
  } catch (err) {
    if (isAuditSchemaMissingError(err)) {
      return null;
    }
    console.warn("Failed to append assessment audit receipt:", err);
    return null;
  }
}

export async function listStandardPackages(
  userId: string,
  filters?: {
    readonly status?: PackageStatus;
    readonly conformanceMode?: ConformanceMode;
  },
): Promise<readonly StandardPackageSummaryDto[]> {
  await ensureStarterStandardsSeeded();

  const conditions = [
    or(eq(standardPackage.isSystem, true), eq(standardPackage.userId, userId)),
  ];
  if (filters?.status) {
    conditions.push(eq(standardPackage.status, filters.status));
  }
  if (filters?.conformanceMode) {
    conditions.push(eq(standardPackage.conformanceMode, filters.conformanceMode));
  }

  const rows = await db
    .select()
    .from(standardPackage)
    .where(and(...conditions))
    .orderBy(desc(standardPackage.isSystem), standardPackage.name);

  if (rows.length === 0) {
    return [];
  }

  const pkgIds = rows.map((r) => r.id);
  const controlRows = await db
    .select({ packageId: standardControl.packageId })
    .from(standardControl)
    .where(inArray(standardControl.packageId, pkgIds));

  const countByPkg = new Map<string, number>();
  for (const row of controlRows) {
    countByPkg.set(row.packageId, (countByPkg.get(row.packageId) ?? 0) + 1);
  }

  return rows.map((row) => ({
    ...toPackageDef(row),
    controlCount: countByPkg.get(row.id) ?? 0,
  }));
}

export async function getStandardPackageDetail(
  userId: string,
  slug: string,
  edition?: string,
): Promise<StandardPackageDetailDto | null> {
  await ensureStarterStandardsSeeded();

  const conditions = [
    eq(standardPackage.slug, slug),
    or(eq(standardPackage.isSystem, true), eq(standardPackage.userId, userId)),
  ];
  if (edition) {
    conditions.push(eq(standardPackage.edition, edition));
  }

  const candidates = await db
    .select()
    .from(standardPackage)
    .where(and(...conditions))
    .orderBy(desc(standardPackage.createdAt));

  if (candidates.length === 0) {
    return null;
  }

  // Prefer tenant-owned active edition, else system active, else most recent.
  const chosen =
    candidates.find((c) => !c.isSystem && c.status === "active") ??
    candidates.find((c) => c.isSystem && c.status === "active") ??
    candidates.find((c) => !c.isSystem) ??
    candidates[0];

  const controlRows = await db
    .select()
    .from(standardControl)
    .where(eq(standardControl.packageId, chosen.id));

  const ctrlIds = controlRows.map((c) => c.id);
  const mappingRows =
    ctrlIds.length > 0
      ? await db
          .select()
          .from(standardControlMapping)
          .where(
            or(
              inArray(standardControlMapping.sourceControlId, ctrlIds),
              inArray(standardControlMapping.targetControlId, ctrlIds),
            ),
          )
      : [];

  return {
    package: toPackageDef(chosen),
    controls: controlRows.map(toControlDef),
    mappings: mappingRows.map(toMappingDef),
  };
}

export type CreateCustomPackageInput = {
  readonly slug: string;
  readonly name: string;
  readonly edition: string;
  readonly issuingAuthority: string;
  readonly conformanceMode: ConformanceMode;
  readonly sourceEditionRef: string;
  readonly contentOrigin: StandardPackageDef["contentOrigin"];
  readonly licenseNotice?: string | null;
  readonly applicabilityCriteria?: Record<string, unknown>;
  readonly scoringMethodology?: Record<string, unknown>;
  readonly controls: readonly Omit<StandardControlDef, "id" | "packageId">[];
  readonly mappings?: readonly {
    readonly sourceControlCode: string;
    readonly targetControlId: string;
    readonly relationship: StandardControlMappingDef["relationship"];
    readonly rationale?: string | null;
  }[];
};

export async function createCustomStandardPackage(
  userId: string,
  input: CreateCustomPackageInput,
): Promise<StandardPackageDetailDto> {
  const pkgId = `pkg-${randomUUID()}`;
  const pkgDef: StandardPackageDef = {
    id: pkgId,
    isSystem: false,
    slug: input.slug.trim().toLowerCase(),
    name: input.name.trim(),
    edition: input.edition.trim(),
    issuingAuthority: input.issuingAuthority.trim(),
    conformanceMode: input.conformanceMode,
    sourceEditionRef: input.sourceEditionRef.trim(),
    contentOrigin: input.contentOrigin,
    licenseNotice: input.licenseNotice?.trim() || null,
    reviewStatus: "draft",
    status: "active",
    applicabilityCriteria: input.applicabilityCriteria ?? {},
    scoringMethodology: input.scoringMethodology ?? {},
  };

  const controlDefs: StandardControlDef[] = input.controls.map((ctrl) => ({
    ...ctrl,
    id: `ctrl-${randomUUID()}`,
    packageId: pkgId,
    authoritativeText: ctrl.authoritativeText ?? null,
    category: ctrl.category ?? null,
  }));

  const provCheck = validatePackageProvenance(pkgDef, controlDefs);
  if (!provCheck.valid) {
    throw new Error(provCheck.errors.join(" "));
  }

  const codeToId = new Map(controlDefs.map((c) => [c.controlCode, c.id]));
  const mappingDefs: StandardControlMappingDef[] = (input.mappings ?? []).map(
    (m) => {
      const sourceControlId = codeToId.get(m.sourceControlCode);
      if (!sourceControlId) {
        throw new Error(
          `Mapping references unknown sourceControlCode "${m.sourceControlCode}".`,
        );
      }
      const def: StandardControlMappingDef = {
        id: `map-${randomUUID()}`,
        sourceControlId,
        targetControlId: m.targetControlId,
        relationship: m.relationship,
        rationale: m.rationale ?? null,
      };
      const check = validateControlMapping(def);
      if (!check.valid) {
        throw new Error(check.errors.join(" "));
      }
      return def;
    },
  );

  await db.insert(standardPackage).values({
    id: pkgDef.id,
    userId,
    isSystem: false,
    slug: pkgDef.slug,
    name: pkgDef.name,
    edition: pkgDef.edition,
    issuingAuthority: pkgDef.issuingAuthority,
    conformanceMode: pkgDef.conformanceMode,
    sourceEditionRef: pkgDef.sourceEditionRef,
    contentOrigin: pkgDef.contentOrigin,
    licenseNotice: pkgDef.licenseNotice,
    reviewStatus: pkgDef.reviewStatus,
    applicabilityCriteria: { ...(pkgDef.applicabilityCriteria ?? {}) },
    scoringMethodology: { ...(pkgDef.scoringMethodology ?? {}) },
    status: "active",
  });

  if (controlDefs.length > 0) {
    await db.insert(standardControl).values(
      controlDefs.map((ctrl) => ({
        id: ctrl.id,
        packageId: ctrl.packageId,
        controlCode: ctrl.controlCode,
        dimension: ctrl.dimension,
        category: ctrl.category ?? null,
        title: ctrl.title,
        authoritativeRef: ctrl.authoritativeRef,
        authoritativeText: ctrl.authoritativeText ?? null,
        interpretationSummary: ctrl.interpretationSummary,
        assessmentQuestions: [...ctrl.assessmentQuestions],
        evidenceRequirements: [...ctrl.evidenceRequirements],
        deterministicRules: [...ctrl.deterministicRules],
        mandatory: ctrl.mandatory,
        severity: ctrl.severity,
        weight: ctrl.weight.toFixed(4),
      })),
    );
  }

  if (mappingDefs.length > 0) {
    await db.insert(standardControlMapping).values(
      mappingDefs.map((m) => ({
        id: m.id,
        sourceControlId: m.sourceControlId,
        targetControlId: m.targetControlId,
        relationship: m.relationship,
        rationale: m.rationale ?? null,
      })),
    );
  }

  return {
    package: pkgDef,
    controls: controlDefs,
    mappings: mappingDefs,
  };
}

export async function publishNewStandardPackageEdition(
  userId: string,
  slug: string,
  input: Omit<CreateCustomPackageInput, "slug">,
): Promise<{
  readonly detail: StandardPackageDetailDto;
  readonly supersededPackageId: string | null;
  readonly staleRunsMarked: number;
}> {
  const [prior] = await db
    .select()
    .from(standardPackage)
    .where(
      and(
        eq(standardPackage.userId, userId),
        eq(standardPackage.isSystem, false),
        eq(standardPackage.slug, slug),
        eq(standardPackage.status, "active"),
      ),
    )
    .orderBy(desc(standardPackage.createdAt))
    .limit(1);

  const detail = await createCustomStandardPackage(userId, {
    ...input,
    slug,
  });

  let staleRunsMarked = 0;
  if (prior) {
    await db
      .update(standardPackage)
      .set({
        status: "superseded",
        supersededById: detail.package.id,
        updatedAt: new Date(),
      })
      .where(
        and(eq(standardPackage.id, prior.id), eq(standardPackage.userId, userId)),
      );

    // Mark dependent assessment_run_status rows stale without mutating assessment_run.
    const runsToMark = await db
      .select({ id: assessmentRun.id })
      .from(assessmentRun)
      .where(
        and(
          eq(assessmentRun.userId, userId),
          sql`${assessmentRun.packageIds} @> ${JSON.stringify([prior.id])}::jsonb`,
        ),
      );

    if (runsToMark.length > 0) {
      const staleReason: AssessmentStaleReason = {
        reason: "standard_superseded",
        detectedAt: new Date().toISOString(),
        details: `Package "${slug}" edition "${prior.edition}" superseded by "${detail.package.edition}".`,
        changedIds: [prior.id, detail.package.id],
      };
      await db
        .update(assessmentRunStatus)
        .set({
          isStale: true,
          staleReason,
          updatedAt: new Date(),
        })
        .where(
          inArray(
            assessmentRunStatus.runId,
            runsToMark.map((r) => r.id),
          ),
        );
      staleRunsMarked = runsToMark.length;
    }
  }

  return {
    detail,
    supersededPackageId: prior?.id ?? null,
    staleRunsMarked,
  };
}

export async function markAssessmentsStaleForArtifact(
  userId: string,
  artifactId: string,
  details?: string,
): Promise<number> {
  const subjects = await db
    .select({ id: assessmentSubject.id })
    .from(assessmentSubject)
    .where(
      and(
        eq(assessmentSubject.userId, userId),
        eq(assessmentSubject.internalArtifactId, artifactId),
      ),
    );
  if (subjects.length === 0) {
    return 0;
  }

  const runs = await db
    .select({ id: assessmentRun.id })
    .from(assessmentRun)
    .where(
      and(
        eq(assessmentRun.userId, userId),
        inArray(
          assessmentRun.subjectId,
          subjects.map((s) => s.id),
        ),
      ),
    );
  if (runs.length === 0) {
    return 0;
  }

  const staleReason: AssessmentStaleReason = {
    reason: "evidence_changed",
    detectedAt: new Date().toISOString(),
    details: details ?? `Source artifact "${artifactId}" was updated.`,
    changedIds: [artifactId],
  };

  await db
    .update(assessmentRunStatus)
    .set({
      isStale: true,
      staleReason,
      updatedAt: new Date(),
    })
    .where(
      inArray(
        assessmentRunStatus.runId,
        runs.map((r) => r.id),
      ),
    );

  return runs.length;
}

export type CreateAssessmentInput = {
  readonly workspaceId?: string | null;
  readonly subjectKind: SubjectKind;
  readonly sourceSystem?: string;
  readonly title?: string;
  readonly internalArtifactId?: string | null;
  readonly internalVersionId?: string | null;
  readonly attachmentId?: string | null;
  readonly externalId?: string | null;
  readonly externalUrl?: string | null;
  readonly externalVersion?: string | null;
  readonly text?: string | null;
  readonly structuredPayload?: unknown;
  readonly bundleManifest?: readonly AssessmentBundleManifestEntry[] | null;
  readonly packageIds?: readonly string[];
  readonly packageSlugs?: readonly string[];
  readonly retentionPolicy?: RetentionPolicy;
  readonly idempotencyKey?: string | null;
  readonly criticalRiskCount?: number;
  readonly unresolvedDisputeCount?: number;
  readonly targetMaturityLevel?: number | null;
  readonly observedMaturityLevel?: number | null;
  readonly rubricVersion?: string;
  readonly async?: boolean;
};

async function resolveSelectedPackages(
  userId: string,
  input: Pick<CreateAssessmentInput, "packageIds" | "packageSlugs">,
): Promise<readonly StandardPackageDef[]> {
  await ensureStarterStandardsSeeded();

  let rows: StandardPackage[] = [];
  if (input.packageIds && input.packageIds.length > 0) {
    rows = await db
      .select()
      .from(standardPackage)
      .where(
        and(
          inArray(standardPackage.id, [...input.packageIds]),
          or(
            eq(standardPackage.isSystem, true),
            eq(standardPackage.userId, userId),
          ),
        ),
      );
  } else if (input.packageSlugs && input.packageSlugs.length > 0) {
    const candidates = await db
      .select()
      .from(standardPackage)
      .where(
        and(
          inArray(standardPackage.slug, [...input.packageSlugs]),
          eq(standardPackage.status, "active"),
          or(
            eq(standardPackage.isSystem, true),
            eq(standardPackage.userId, userId),
          ),
        ),
      );
    // Prefer tenant-owned package over system starter for each slug.
    const bySlug = new Map<string, StandardPackage>();
    for (const row of candidates) {
      const existing = bySlug.get(row.slug);
      if (!existing || (existing.isSystem && !row.isSystem)) {
        bySlug.set(row.slug, row);
      }
    }
    rows = Array.from(bySlug.values());
  }

  if (rows.length === 0) {
    throw new Error("At least one accessible standard package must be selected.");
  }

  return rows.map(toPackageDef);
}

export async function createAndExecuteAssessment(
  userId: string,
  input: CreateAssessmentInput,
): Promise<{
  readonly deduplicated: boolean;
  readonly detail: AssessmentRunDetailDto;
  readonly ephemeralPurged: boolean;
}> {
  if (input.externalUrl && !isStrictHttpsUrl(input.externalUrl)) {
    throw new Error("externalUrl must be a valid https:// URL.");
  }

  const idempotencyKey = input.idempotencyKey?.trim() || null;
  if (idempotencyKey) {
    const [existingRun] = await db
      .select({ id: assessmentRun.id })
      .from(assessmentRun)
      .where(
        and(
          eq(assessmentRun.userId, userId),
          eq(assessmentRun.idempotencyKey, idempotencyKey),
        ),
      )
      .limit(1);

    if (existingRun) {
      const existingDetail = await getAssessmentRunDetail(userId, existingRun.id);
      if (existingDetail) {
        return {
          deduplicated: true,
          detail: existingDetail,
          ephemeralPurged: false,
        };
      }
    }
  }

  const packages = await resolveSelectedPackages(userId, input);
  const pkgIds = packages.map((p) => p.id);

  const controlRows = await db
    .select()
    .from(standardControl)
    .where(inArray(standardControl.packageId, pkgIds));
  const controls = controlRows.map(toControlDef);
  const ctrlIds = controls.map((c) => c.id);

  const mappingRows =
    ctrlIds.length > 0
      ? await db
          .select()
          .from(standardControlMapping)
          .where(
            or(
              inArray(standardControlMapping.sourceControlId, ctrlIds),
              inArray(standardControlMapping.targetControlId, ctrlIds),
            ),
          )
      : [];
  const mappings = mappingRows.map(toMappingDef);

  const retentionPolicy: RetentionPolicy = input.retentionPolicy ?? "standard";
  const sourceSystem = (input.sourceSystem?.trim() || "eve").toLowerCase();

  let workspaceId = input.workspaceId ?? null;
  let subjectTitle = input.title?.trim() || "Untitled assessment subject";
  let internalArtifactId = input.internalArtifactId ?? null;
  let internalVersionId = input.internalVersionId ?? null;
  let attachmentId = input.attachmentId ?? null;
  let extractedText = input.text ?? "";
  let formulaCount: number | undefined;
  let citationCount: number | undefined;
  let disputeCount = input.unresolvedDisputeCount ?? 0;
  let evidenceRefs: EvidenceRef[] = [];
  let evidenceHashes: string[] = [];
  let ephemeralPurgeAttachment: {
    readonly id: string;
    readonly blobPathname: string;
    readonly blobUrl: string | null;
  } | null = null;

  if (input.subjectKind === "workspace_artifact") {
    if (!internalArtifactId) {
      throw new Error("internalArtifactId is required for workspace_artifact subjects.");
    }
    const [artifact] = await db
      .select()
      .from(workspaceArtifact)
      .where(
        and(
          eq(workspaceArtifact.id, internalArtifactId),
          eq(workspaceArtifact.userId, userId),
        ),
      )
      .limit(1);
    if (!artifact) {
      throw new Error(`Artifact "${internalArtifactId}" not found.`);
    }

    const versionId = internalVersionId ?? artifact.activeVersionId;
    if (!versionId) {
      throw new Error("Artifact has no active version to assess.");
    }
    const [version] = await db
      .select()
      .from(workspaceArtifactVersion)
      .where(
        and(
          eq(workspaceArtifactVersion.id, versionId),
          eq(workspaceArtifactVersion.artifactId, artifact.id),
        ),
      )
      .limit(1);
    if (!version) {
      throw new Error(`Artifact version "${versionId}" not found.`);
    }

    workspaceId = workspaceId ?? artifact.workspaceId ?? null;
    subjectTitle = input.title?.trim() || artifact.title;
    internalVersionId = version.id;

    const metrics = extractArtifactTextAndMetrics(artifact.kind, version.content);
    extractedText = metrics.text;
    formulaCount = metrics.formulaCount;
    citationCount = metrics.citationCount;

    const edgeRows = await db
      .select({
        relationType: artifactLineageEdge.relationType,
        targetArtifactId: artifactLineageEdge.targetArtifactId,
      })
      .from(artifactLineageEdge)
      .where(
        and(
          eq(artifactLineageEdge.userId, userId),
          or(
            eq(artifactLineageEdge.sourceArtifactId, artifact.id),
            eq(artifactLineageEdge.targetArtifactId, artifact.id),
          ),
        ),
      );

    if (input.unresolvedDisputeCount === undefined) {
      disputeCount = edgeRows.filter((e) => e.relationType === "disputes").length;
    }

    const versionHash = version.contentHash ?? "";
    if (versionHash) {
      evidenceHashes.push(versionHash);
      evidenceRefs = [
        {
          artifactId: artifact.id,
          excerpt: extractedText.replace(/\s+/g, " ").trim().slice(0, 220),
          contentHash: versionHash,
        },
      ];
    }
  } else if (input.subjectKind === "workspace_attachment") {
    if (!attachmentId) {
      throw new Error("attachmentId is required for workspace_attachment subjects.");
    }
    const [attachment] = await db
      .select()
      .from(workspaceAttachment)
      .where(
        and(
          eq(workspaceAttachment.id, attachmentId),
          eq(workspaceAttachment.userId, userId),
        ),
      )
      .limit(1);
    if (!attachment) {
      throw new Error(`Attachment "${attachmentId}" not found.`);
    }

    workspaceId = workspaceId ?? attachment.workspaceId ?? null;
    subjectTitle = input.title?.trim() || attachment.filename;

    const chunks = await db
      .select()
      .from(workspaceChunk)
      .where(eq(workspaceChunk.attachmentId, attachment.id))
      .orderBy(workspaceChunk.ordinal);

    extractedText = chunks.map((c) => c.content).join("\n\n");
    const attachmentHash =
      attachment.sha256 ??
      computeSubjectContentHash({
        subjectKind: "workspace_attachment",
        sourceSystem,
        content: extractedText,
      });
    evidenceHashes = [attachmentHash];
    evidenceRefs = chunks.slice(0, 8).map((c) => ({
      chunkId: retentionPolicy === "ephemeral_source" ? null : c.id,
      pageOrRow:
        c.metadata?.pageNumber != null ? `p.${c.metadata.pageNumber}` : null,
      excerpt: c.content.replace(/\s+/g, " ").trim().slice(0, 220),
      contentHash: attachmentHash,
    }));

    if (retentionPolicy === "ephemeral_source") {
      ephemeralPurgeAttachment = {
        id: attachment.id,
        blobPathname: attachment.blobPathname,
        blobUrl: attachment.blobUrl ?? null,
      };
    }
  } else if (input.structuredPayload !== undefined && !extractedText) {
    extractedText = JSON.stringify(input.structuredPayload, null, 2);
  }

  const contentHash = computeSubjectContentHash({
    subjectKind: input.subjectKind,
    sourceSystem,
    externalVersion: input.externalVersion ?? null,
    content: input.structuredPayload ?? extractedText,
    bundleManifest: input.bundleManifest ?? null,
  });

  if (evidenceHashes.length === 0) {
    evidenceHashes = [contentHash];
  }

  // Locate prior run for v1 -> v2 drift comparison.
  let priorRunRow: AssessmentRun | null = null;
  if (input.externalId?.trim()) {
    const priorSubjects = await db
      .select({ id: assessmentSubject.id })
      .from(assessmentSubject)
      .where(
        and(
          eq(assessmentSubject.userId, userId),
          eq(assessmentSubject.sourceSystem, sourceSystem),
          eq(assessmentSubject.externalId, input.externalId.trim()),
        ),
      );
    if (priorSubjects.length > 0) {
      const [found] = await db
        .select()
        .from(assessmentRun)
        .where(
          and(
            eq(assessmentRun.userId, userId),
            inArray(
              assessmentRun.subjectId,
              priorSubjects.map((s) => s.id),
            ),
          ),
        )
        .orderBy(desc(assessmentRun.createdAt))
        .limit(1);
      priorRunRow = found ?? null;
    }
  } else if (internalArtifactId) {
    const priorSubjects = await db
      .select({ id: assessmentSubject.id })
      .from(assessmentSubject)
      .where(
        and(
          eq(assessmentSubject.userId, userId),
          eq(assessmentSubject.internalArtifactId, internalArtifactId),
        ),
      );
    if (priorSubjects.length > 0) {
      const [found] = await db
        .select()
        .from(assessmentRun)
        .where(
          and(
            eq(assessmentRun.userId, userId),
            inArray(
              assessmentRun.subjectId,
              priorSubjects.map((s) => s.id),
            ),
          ),
        )
        .orderBy(desc(assessmentRun.createdAt))
        .limit(1);
      priorRunRow = found ?? null;
    }
  }

  let previousFindings: AssessmentFindingRecord[] = [];
  const previousOverridesByFindingId = new Map<
    string,
    AssessmentFindingOverrideRecord[]
  >();
  if (priorRunRow) {
    const priorFindingRows = await db
      .select()
      .from(assessmentFinding)
      .where(eq(assessmentFinding.runId, priorRunRow.id));
    previousFindings = priorFindingRows.map((row) => toFindingRecord(row));
    if (priorFindingRows.length > 0) {
      const priorOverrideRows = await db
        .select()
        .from(assessmentFindingOverride)
        .where(
          inArray(
            assessmentFindingOverride.findingId,
            priorFindingRows.map((f) => f.id),
          ),
        );
      for (const ovr of priorOverrideRows) {
        const list = previousOverridesByFindingId.get(ovr.findingId) ?? [];
        list.push(toOverrideRecord(ovr));
        previousOverridesByFindingId.set(ovr.findingId, list);
      }
    }
  }

  let jobId: string | null = null;
  if (input.async) {
    const job = await createWorkspaceJob(userId, {
      workspaceId,
      kind: "pipeline",
      title: `Assess: ${subjectTitle}`,
      runContract: {
        workspaceScope: workspaceId,
        isolationClass: "trusted_internal",
        maxTokens: 0,
        maxCostUsd: 0.5,
        maxIterations: 1,
        approvalGates: [],
      },
      progressTotal: controls.length,
      idempotencyKey: idempotencyKey ? `job:${idempotencyKey}` : null,
    });
    jobId = job.id;
  }

  const subjectId = `subj-${randomUUID()}`;
  const runId = `run-${randomUUID()}`;

  const evaluation = runDeterministicAssessmentEvaluation({
    runId,
    subject: {
      id: subjectId,
      title: subjectTitle,
      subjectKind: input.subjectKind,
      sourceSystem,
      contentHash,
    },
    packages,
    controls,
    mappings,
    subjectInput: {
      text: extractedText,
      evidenceRefs,
      citationCount,
      unresolvedDisputeCount: disputeCount,
      formulaCount,
    },
    previousFindings,
    previousOverridesByFindingId,
    criticalRiskCount: input.criticalRiskCount,
    unresolvedDisputeCount: disputeCount,
    targetMaturityLevel: input.targetMaturityLevel,
    observedMaturityLevel: input.observedMaturityLevel,
    rubricVersion: input.rubricVersion ?? "1.1",
    makeFindingId: () => `find-${randomUUID()}`,
  });

  await db.insert(assessmentSubject).values({
    id: subjectId,
    userId,
    workspaceId,
    subjectKind: input.subjectKind,
    sourceSystem,
    internalArtifactId,
    internalVersionId,
    attachmentId: retentionPolicy === "ephemeral_source" ? null : attachmentId,
    externalId: input.externalId?.trim() || null,
    externalUrl: input.externalUrl?.trim() || null,
    externalVersion: input.externalVersion?.trim() || null,
    title: subjectTitle,
    contentHash,
    bundleManifest: input.bundleManifest ? [...input.bundleManifest] : null,
    retentionPolicy,
  });

  await db.insert(assessmentRun).values({
    id: runId,
    userId,
    workspaceId,
    subjectId,
    jobId,
    previousRunId: priorRunRow?.id ?? null,
    packageIds: pkgIds,
    evidenceHashes,
    rubricVersion: input.rubricVersion ?? "1.1",
    overallVerdict: evaluation.hardGate.overallVerdict,
    dimensionScores: [...evaluation.dimensionSummaries],
    confidenceScore: evaluation.confidence.score.toFixed(4),
    confidenceLabel: evaluation.confidence.label,
    maturityLevel: input.observedMaturityLevel ?? null,
    costUsdEstimated: "0.000000",
    modelBreakdown: { tierA: "deterministic", tierB: "none" },
    idempotencyKey,
    attestation: evaluation.attestation,
  });

  await db.insert(assessmentRunStatus).values({
    runId,
    isStale: false,
    staleReason: null,
    supersededByRunId: null,
  });

  if (evaluation.findings.length > 0) {
    await db.insert(assessmentFinding).values(
      evaluation.findings.map((finding) => ({
        id: finding.id,
        runId: finding.runId,
        packageId: finding.packageId,
        controlId: finding.controlId,
        verdict: finding.verdict,
        evaluatorTier: finding.evaluatorTier,
        score: finding.score != null ? finding.score.toFixed(4) : null,
        maturityLevel: finding.maturityLevel ?? null,
        applicabilityRationale: finding.applicabilityRationale ?? null,
        evidenceRefs: [...finding.evidenceRefs],
        gapDiagnosis: finding.gapDiagnosis ?? null,
        remediation: finding.remediation ?? null,
        failureBucket: finding.failureBucket ?? "none",
      })),
    );
  }

  if (priorRunRow) {
    await db
      .update(assessmentRunStatus)
      .set({ supersededByRunId: runId, updatedAt: new Date() })
      .where(eq(assessmentRunStatus.runId, priorRunRow.id));
  }

  let ephemeralPurged = false;
  if (ephemeralPurgeAttachment) {
    try {
      if (process.env.BLOB_READ_WRITE_TOKEN) {
        await del(
          ephemeralPurgeAttachment.blobUrl ||
            ephemeralPurgeAttachment.blobPathname,
        );
      }
      await db
        .delete(workspaceChunk)
        .where(eq(workspaceChunk.attachmentId, ephemeralPurgeAttachment.id));
      ephemeralPurged = true;
    } catch (err) {
      console.warn("Ephemeral source purge failed:", err);
    }
  }

  if (jobId) {
    await updateWorkspaceJobProgress(userId, jobId, {
      status: "succeeded",
      progressCurrent: controls.length,
      progressTotal: controls.length,
      costUsdEstimated: 0,
    }).catch(() => {});
  }

  await safeAppendAssessmentAudit({
    tenantId: userId,
    workspaceId,
    runId,
    eventName: "assessment.completed",
    toolOrCmd: "assessment:evaluate",
    target: runId,
    payload: {
      runId,
      subjectId,
      contentHash,
      packageIds: pkgIds,
      overallVerdict: evaluation.hardGate.overallVerdict,
      ephemeralPurged,
    },
    affectedResources: [
      {
        subjectId,
        contentHash,
        overallVerdict: evaluation.hardGate.overallVerdict,
        ephemeralPurged,
      },
    ],
  });

  const detail = await getAssessmentRunDetail(userId, runId);
  if (!detail) {
    throw new Error("Failed to reload completed assessment run.");
  }

  return {
    deduplicated: false,
    detail,
    ephemeralPurged,
  };
}

export async function listAssessmentRuns(
  userId: string,
  filters?: {
    readonly workspaceId?: string;
    readonly artifactId?: string;
    readonly overallVerdict?: OverallVerdict;
    readonly limit?: number;
  },
): Promise<readonly AssessmentRunListItemDto[]> {
  const limit = Math.max(1, Math.min(100, filters?.limit ?? 30));
  const conditions = [eq(assessmentRun.userId, userId)];
  if (filters?.workspaceId) {
    conditions.push(eq(assessmentRun.workspaceId, filters.workspaceId));
  }
  if (filters?.overallVerdict) {
    conditions.push(eq(assessmentRun.overallVerdict, filters.overallVerdict));
  }

  const rows = await db
    .select({
      run: assessmentRun,
      subject: assessmentSubject,
      status: assessmentRunStatus,
    })
    .from(assessmentRun)
    .innerJoin(
      assessmentSubject,
      eq(assessmentRun.subjectId, assessmentSubject.id),
    )
    .leftJoin(
      assessmentRunStatus,
      eq(assessmentRun.id, assessmentRunStatus.runId),
    )
    .where(
      filters?.artifactId
        ? and(
            ...conditions,
            eq(assessmentSubject.internalArtifactId, filters.artifactId),
          )
        : and(...conditions),
    )
    .orderBy(desc(assessmentRun.createdAt))
    .limit(limit);

  return rows.map(({ run, subject, status }) => ({
    id: run.id,
    workspaceId: run.workspaceId ?? null,
    subjectId: run.subjectId,
    subjectTitle: subject.title,
    subjectKind: subject.subjectKind,
    sourceSystem: subject.sourceSystem,
    contentHash: subject.contentHash,
    internalArtifactId: subject.internalArtifactId ?? null,
    jobId: run.jobId ?? null,
    previousRunId: run.previousRunId ?? null,
    packageIds: Array.isArray(run.packageIds) ? run.packageIds : [],
    overallVerdict: run.overallVerdict,
    confidenceScore: Number(run.confidenceScore),
    confidenceLabel: run.confidenceLabel,
    maturityLevel: run.maturityLevel ?? null,
    isStale: Boolean(status?.isStale),
    staleReason: status?.staleReason ?? null,
    supersededByRunId: status?.supersededByRunId ?? null,
    createdAt: run.createdAt.toISOString(),
  }));
}

export async function getAssessmentRunDetail(
  userId: string,
  runId: string,
): Promise<AssessmentRunDetailDto | null> {
  const [runRow] = await db
    .select()
    .from(assessmentRun)
    .where(and(eq(assessmentRun.id, runId), eq(assessmentRun.userId, userId)))
    .limit(1);

  if (!runRow) {
    return null;
  }

  const [subjectRow] = await db
    .select()
    .from(assessmentSubject)
    .where(eq(assessmentSubject.id, runRow.subjectId))
    .limit(1);
  if (!subjectRow) {
    return null;
  }

  const [statusRow] = await db
    .select()
    .from(assessmentRunStatus)
    .where(eq(assessmentRunStatus.runId, runRow.id))
    .limit(1);

  const packageIds = Array.isArray(runRow.packageIds) ? runRow.packageIds : [];
  const packageRows =
    packageIds.length > 0
      ? await db
          .select()
          .from(standardPackage)
          .where(inArray(standardPackage.id, packageIds))
      : [];

  const findingRows = await db
    .select()
    .from(assessmentFinding)
    .where(eq(assessmentFinding.runId, runRow.id));

  const controlIds = Array.from(new Set(findingRows.map((f) => f.controlId)));
  const controlRows =
    controlIds.length > 0
      ? await db
          .select()
          .from(standardControl)
          .where(inArray(standardControl.id, controlIds))
      : [];
  const controls = controlRows.map(toControlDef);
  const controlCodeById = new Map(controls.map((c) => [c.id, c.controlCode]));
  const controlsById = new Map(controls.map((c) => [c.id, c]));

  const findingIds = findingRows.map((f) => f.id);
  const overrideRows =
    findingIds.length > 0
      ? await db
          .select()
          .from(assessmentFindingOverride)
          .where(inArray(assessmentFindingOverride.findingId, findingIds))
          .orderBy(assessmentFindingOverride.createdAt)
      : [];

  const findings = findingRows.map((f) => toFindingRecord(f, controlCodeById));
  const overrides = overrideRows.map(toOverrideRecord);
  const overridesByFindingId = new Map<string, AssessmentFindingOverrideRecord[]>();
  for (const ovr of overrides) {
    const list = overridesByFindingId.get(ovr.findingId) ?? [];
    list.push(ovr);
    overridesByFindingId.set(ovr.findingId, list);
  }

  const effectiveHardGate = evaluateHardGateVerdict({
    findings,
    controlsById,
    overridesByFindingId,
  });
  const effectiveConfidence = computeAssessmentConfidence({
    findings,
    overridesByFindingId,
    staleEvidenceCount: statusRow?.isStale ? 1 : 0,
  });

  let drift: FindingDriftResult | null = null;
  if (runRow.previousRunId) {
    const prevFindingRows = await db
      .select()
      .from(assessmentFinding)
      .where(eq(assessmentFinding.runId, runRow.previousRunId));
    if (prevFindingRows.length > 0) {
      const prevOverrideRows = await db
        .select()
        .from(assessmentFindingOverride)
        .where(
          inArray(
            assessmentFindingOverride.findingId,
            prevFindingRows.map((f) => f.id),
          ),
        );
      const prevOverridesMap = new Map<
        string,
        AssessmentFindingOverrideRecord[]
      >();
      for (const ovr of prevOverrideRows) {
        const list = prevOverridesMap.get(ovr.findingId) ?? [];
        list.push(toOverrideRecord(ovr));
        prevOverridesMap.set(ovr.findingId, list);
      }
      drift = computeAssessmentFindingDrift(
        prevFindingRows.map((f) => toFindingRecord(f, controlCodeById)),
        findings,
        {
          previousOverridesByFindingId: prevOverridesMap,
          nextOverridesByFindingId: overridesByFindingId,
        },
      );
    }
  }

  const statusRecord: AssessmentRunStatusRecord = statusRow
    ? toRunStatusRecord(statusRow)
    : {
        runId: runRow.id,
        isStale: false,
        staleReason: null,
        supersededByRunId: null,
        updatedAt: runRow.createdAt.toISOString(),
      };

  return {
    run: {
      id: runRow.id,
      userId: runRow.userId,
      workspaceId: runRow.workspaceId ?? null,
      subjectId: runRow.subjectId,
      jobId: runRow.jobId ?? null,
      previousRunId: runRow.previousRunId ?? null,
      packageIds,
      evidenceHashes: Array.isArray(runRow.evidenceHashes)
        ? runRow.evidenceHashes
        : [],
      rubricVersion: runRow.rubricVersion,
      overallVerdict: runRow.overallVerdict,
      dimensionScores: Array.isArray(runRow.dimensionScores)
        ? runRow.dimensionScores
        : [],
      confidenceScore: Number(runRow.confidenceScore),
      confidenceLabel: runRow.confidenceLabel,
      maturityLevel: runRow.maturityLevel ?? null,
      costUsdEstimated: Number(runRow.costUsdEstimated ?? 0),
      modelBreakdown: runRow.modelBreakdown ?? null,
      idempotencyKey: runRow.idempotencyKey ?? null,
      attestation: runRow.attestation,
      createdAt: runRow.createdAt.toISOString(),
    },
    status: statusRecord,
    subject: toSubjectDto(subjectRow),
    packages: packageRows.map(toPackageDef),
    controls,
    findings,
    overrides,
    effectiveHardGate,
    effectiveConfidence,
    drift,
  };
}

export async function appendAssessmentFindingOverride(
  userId: string,
  runId: string,
  input: {
    readonly findingId: string;
    readonly overrideVerdict: ControlVerdict;
    readonly applicabilityRationale: string;
  },
): Promise<AssessmentRunDetailDto> {
  const rationale = input.applicabilityRationale.trim();
  if (!rationale) {
    throw new Error("applicabilityRationale is required for finding overrides.");
  }

  const [runRow] = await db
    .select({ id: assessmentRun.id, workspaceId: assessmentRun.workspaceId })
    .from(assessmentRun)
    .where(and(eq(assessmentRun.id, runId), eq(assessmentRun.userId, userId)))
    .limit(1);
  if (!runRow) {
    throw new Error("Assessment run not found.");
  }

  const [findingRow] = await db
    .select({
      id: assessmentFinding.id,
      controlId: assessmentFinding.controlId,
      verdict: assessmentFinding.verdict,
    })
    .from(assessmentFinding)
    .where(
      and(
        eq(assessmentFinding.id, input.findingId),
        eq(assessmentFinding.runId, runId),
      ),
    )
    .limit(1);
  if (!findingRow) {
    throw new Error("Assessment finding not found in this run.");
  }

  const auditEventId = await safeAppendAssessmentAudit({
    tenantId: userId,
    workspaceId: runRow.workspaceId,
    runId,
    eventName: "assessment.finding_overridden",
    toolOrCmd: "assessment:override",
    target: findingRow.id,
    payload: {
      runId,
      findingId: findingRow.id,
      controlId: findingRow.controlId,
      previousVerdict: findingRow.verdict,
      overrideVerdict: input.overrideVerdict,
      applicabilityRationale: rationale,
    },
    affectedResources: [
      {
        findingId: findingRow.id,
        controlId: findingRow.controlId,
        previousVerdict: findingRow.verdict,
        overrideVerdict: input.overrideVerdict,
      },
    ],
  });

  await db.insert(assessmentFindingOverride).values({
    id: `ovr-${randomUUID()}`,
    findingId: findingRow.id,
    overrideVerdict: input.overrideVerdict,
    applicabilityRationale: rationale,
    overriddenBy: userId,
    auditEventId,
  });

  const detail = await getAssessmentRunDetail(userId, runId);
  if (!detail) {
    throw new Error("Failed to reload assessment run after override.");
  }
  return detail;
}

export { isNull };
