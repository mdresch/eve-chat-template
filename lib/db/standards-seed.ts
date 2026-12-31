import { getStarterCatalogBundle } from "@/lib/assessment/starter-catalog";
import { validateControlMapping } from "@/lib/assessment/standards-mapping";
import { validatePackageProvenance } from "@/lib/assessment/types";
import { db } from "@/lib/db/client";
import {
  standardControl,
  standardControlMapping,
  standardPackage,
} from "@/lib/db/schema";

export type SeedStarterStandardsResult = {
  readonly packagesSeeded: number;
  readonly controlsSeeded: number;
  readonly mappingsSeeded: number;
};

let seedInFlight: Promise<SeedStarterStandardsResult> | null = null;
let seededOnce = false;

/**
 * Validates and idempotently seeds the global (`is_system = true`) starter
 * standards catalog, controls, and cross-standard mappings.
 *
 * Uses `onConflictDoNothing()` so repeated executions never fail and never
 * clobber tenant or administrator updates to reviewed records.
 */
export async function seedStarterStandardsCatalog(
  database: typeof db = db,
): Promise<SeedStarterStandardsResult> {
  const { packages, controls, mappings } = getStarterCatalogBundle();

  for (const pkg of packages) {
    const pkgControls = controls.filter((c) => c.packageId === pkg.id);
    const result = validatePackageProvenance(pkg, pkgControls);
    if (!result.valid) {
      throw new Error(
        `Starter package "${pkg.slug}" failed provenance validation: ${result.errors.join(" ")}`,
      );
    }
  }

  for (const mapping of mappings) {
    const result = validateControlMapping(mapping);
    if (!result.valid) {
      throw new Error(
        `Starter mapping "${mapping.id}" failed validation: ${result.errors.join(" ")}`,
      );
    }
  }

  await database
    .insert(standardPackage)
    .values(
      packages.map((pkg) => ({
        id: pkg.id,
        userId: null,
        isSystem: true,
        slug: pkg.slug,
        name: pkg.name,
        edition: pkg.edition,
        issuingAuthority: pkg.issuingAuthority,
        conformanceMode: pkg.conformanceMode,
        sourceEditionRef: pkg.sourceEditionRef,
        contentOrigin: pkg.contentOrigin,
        licenseNotice: pkg.licenseNotice,
        reviewStatus: pkg.reviewStatus,
        reviewedBy: pkg.reviewedBy ?? null,
        reviewedAt: pkg.reviewedAt ? new Date(pkg.reviewedAt) : null,
        applicabilityCriteria: { ...(pkg.applicabilityCriteria ?? {}) },
        scoringMethodology: { ...(pkg.scoringMethodology ?? {}) },
        effectiveDate: pkg.effectiveDate ? new Date(pkg.effectiveDate) : null,
        supersededById: pkg.supersededById ?? null,
        status: pkg.status,
      })),
    )
    .onConflictDoNothing();

  await database
    .insert(standardControl)
    .values(
      controls.map((ctrl) => ({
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
    )
    .onConflictDoNothing();

  await database
    .insert(standardControlMapping)
    .values(
      mappings.map((mapping) => ({
        id: mapping.id,
        sourceControlId: mapping.sourceControlId,
        targetControlId: mapping.targetControlId,
        relationship: mapping.relationship,
        rationale: mapping.rationale ?? null,
      })),
    )
    .onConflictDoNothing();

  return {
    packagesSeeded: packages.length,
    controlsSeeded: controls.length,
    mappingsSeeded: mappings.length,
  };
}

/**
 * Lazy, single-flight starter catalog initializer for API routes and services.
 * Clears the cached promise on error so transient DB failures can retry.
 */
export async function ensureStarterStandardsSeeded(): Promise<void> {
  if (seededOnce) {
    return;
  }

  if (!seedInFlight) {
    seedInFlight = seedStarterStandardsCatalog()
      .then((res) => {
        seededOnce = true;
        return res;
      })
      .finally(() => {
        seedInFlight = null;
      });
  }

  await seedInFlight;
}
