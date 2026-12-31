import { NextResponse } from "next/server";
import { z } from "zod";
import {
  ASSESSMENT_DIMENSIONS,
  CONFORMANCE_MODES,
  CONTENT_ORIGINS,
  CONTROL_MAPPING_RELATIONSHIPS,
  CONTROL_SEVERITIES,
  PACKAGE_STATUSES,
} from "@/lib/assessment/types";
import {
  createCustomStandardPackage,
  isAssessmentSchemaMissingError,
  listStandardPackages,
} from "@/lib/db/assessments";
import { getServerViewer } from "@/lib/session";
import { getSetupStatus } from "@/lib/setup";

const deterministicRuleSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("required_section"),
    id: z.string().min(1).max(120),
    headingPattern: z.string().min(1).max(300),
    minCharsAfterHeading: z.number().int().nonnegative().optional(),
    mandatory: z.boolean().optional(),
    description: z.string().max(400).optional(),
  }),
  z.object({
    kind: z.literal("regex_match"),
    id: z.string().min(1).max(120),
    pattern: z.string().min(1).max(300),
    flags: z.string().max(10).optional(),
    mustMatch: z.boolean().optional(),
    mandatory: z.boolean().optional(),
    description: z.string().max(400).optional(),
  }),
  z.object({
    kind: z.literal("min_citations"),
    id: z.string().min(1).max(120),
    minCount: z.number().int().nonnegative(),
    mandatory: z.boolean().optional(),
    description: z.string().max(400).optional(),
  }),
  z.object({
    kind: z.literal("max_unresolved_disputes"),
    id: z.string().min(1).max(120),
    maxCount: z.number().int().nonnegative(),
    mandatory: z.boolean().optional(),
    description: z.string().max(400).optional(),
  }),
  z.object({
    kind: z.literal("freshness_max_days"),
    id: z.string().min(1).max(120),
    maxDays: z.number().positive(),
    mandatory: z.boolean().optional(),
    description: z.string().max(400).optional(),
  }),
  z.object({
    kind: z.literal("sheet_formula_required"),
    id: z.string().min(1).max(120),
    minFormulaCount: z.number().int().nonnegative(),
    mandatory: z.boolean().optional(),
    description: z.string().max(400).optional(),
  }),
]);

const controlSchema = z.object({
  controlCode: z.string().trim().min(1).max(80),
  dimension: z.enum(ASSESSMENT_DIMENSIONS),
  category: z.string().trim().max(120).nullable().optional(),
  title: z.string().trim().min(1).max(200),
  authoritativeRef: z.string().trim().min(1).max(240),
  authoritativeText: z.string().max(4000).nullable().optional(),
  interpretationSummary: z.string().trim().min(1).max(2000),
  assessmentQuestions: z.array(z.string().max(500)).default([]),
  evidenceRequirements: z.array(z.string().max(300)).default([]),
  deterministicRules: z.array(deterministicRuleSchema).default([]),
  mandatory: z.boolean().default(false),
  severity: z.enum(CONTROL_SEVERITIES).default("medium"),
  weight: z.number().positive().max(10).default(1),
});

const createPackageSchema = z.object({
  slug: z
    .string()
    .trim()
    .min(2)
    .max(80)
    .regex(/^[a-z0-9][a-z0-9-]*$/, "Slug must be lowercase alphanumeric with hyphens."),
  name: z.string().trim().min(1).max(160),
  edition: z.string().trim().min(1).max(60),
  issuingAuthority: z.string().trim().min(1).max(120),
  conformanceMode: z.enum(CONFORMANCE_MODES),
  sourceEditionRef: z.string().trim().min(1).max(240),
  contentOrigin: z.enum(CONTENT_ORIGINS),
  licenseNotice: z.string().max(1000).nullable().optional(),
  applicabilityCriteria: z.record(z.string(), z.unknown()).optional(),
  scoringMethodology: z.record(z.string(), z.unknown()).optional(),
  controls: z.array(controlSchema).min(1).max(200),
  mappings: z
    .array(
      z.object({
        sourceControlCode: z.string().min(1),
        targetControlId: z.string().min(1),
        relationship: z.enum(CONTROL_MAPPING_RELATIONSHIPS),
        rationale: z.string().max(1000).nullable().optional(),
      }),
    )
    .optional(),
});

export async function GET(request: Request) {
  const setupStatus = await getSetupStatus();
  if (!setupStatus.appReady) {
    return NextResponse.json({ packages: [] }, { status: 503 });
  }
  const viewer = await getServerViewer(setupStatus);
  if (!viewer) {
    return NextResponse.json({ packages: [] }, { status: 401 });
  }

  const url = new URL(request.url);
  const statusParam = url.searchParams.get("status");
  const modeParam = url.searchParams.get("conformanceMode");

  const status =
    statusParam && (PACKAGE_STATUSES as readonly string[]).includes(statusParam)
      ? (statusParam as (typeof PACKAGE_STATUSES)[number])
      : undefined;
  const conformanceMode =
    modeParam && (CONFORMANCE_MODES as readonly string[]).includes(modeParam)
      ? (modeParam as (typeof CONFORMANCE_MODES)[number])
      : undefined;

  try {
    const packages = await listStandardPackages(viewer.id, {
      status,
      conformanceMode,
    });
    return NextResponse.json({ packages });
  } catch (error) {
    if (isAssessmentSchemaMissingError(error)) {
      return NextResponse.json({ packages: [] });
    }
    throw error;
  }
}

export async function POST(request: Request) {
  const setupStatus = await getSetupStatus();
  if (!setupStatus.appReady) {
    return NextResponse.json({ error: "App not ready." }, { status: 503 });
  }
  const viewer = await getServerViewer(setupStatus);
  if (!viewer) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = createPackageSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid standard package payload." },
      { status: 400 },
    );
  }

  try {
    const detail = await createCustomStandardPackage(viewer.id, parsed.data);
    return NextResponse.json(detail, { status: 201 });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to create standard package.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
