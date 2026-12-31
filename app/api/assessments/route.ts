import { NextResponse } from "next/server";
import { z } from "zod";
import {
  OVERALL_VERDICTS,
  RETENTION_POLICIES,
  SUBJECT_KINDS,
} from "@/lib/assessment/types";
import {
  createAndExecuteAssessment,
  isAssessmentSchemaMissingError,
  listAssessmentRuns,
} from "@/lib/db/assessments";
import { getServerViewer } from "@/lib/session";
import { getSetupStatus } from "@/lib/setup";

const bundleEntrySchema = z.object({
  name: z.string().trim().min(1).max(240),
  mimeType: z.string().trim().min(1).max(160),
  contentHash: z.string().trim().min(8).max(128),
  attachmentId: z.string().min(1).nullable().optional(),
});

const createAssessmentSchema = z
  .object({
    workspaceId: z.string().min(1).nullable().optional(),
    subjectKind: z.enum(SUBJECT_KINDS),
    sourceSystem: z.string().trim().min(1).max(80).optional(),
    title: z.string().trim().min(1).max(240).optional(),
    internalArtifactId: z.string().min(1).nullable().optional(),
    internalVersionId: z.string().min(1).nullable().optional(),
    attachmentId: z.string().min(1).nullable().optional(),
    externalId: z.string().trim().max(240).nullable().optional(),
    externalUrl: z.string().trim().max(1000).nullable().optional(),
    externalVersion: z.string().trim().max(120).nullable().optional(),
    text: z.string().max(500_000).nullable().optional(),
    structuredPayload: z.unknown().optional(),
    bundleManifest: z.array(bundleEntrySchema).max(200).nullable().optional(),
    packageIds: z.array(z.string().min(1)).max(30).optional(),
    packageSlugs: z.array(z.string().min(1)).max(30).optional(),
    retentionPolicy: z.enum(RETENTION_POLICIES).optional(),
    idempotencyKey: z.string().trim().min(1).max(200).nullable().optional(),
    criticalRiskCount: z.number().int().nonnegative().optional(),
    unresolvedDisputeCount: z.number().int().nonnegative().optional(),
    targetMaturityLevel: z.number().int().min(1).max(5).nullable().optional(),
    observedMaturityLevel: z.number().int().min(1).max(5).nullable().optional(),
    rubricVersion: z.string().trim().min(1).max(40).optional(),
    async: z.boolean().optional(),
  })
  .refine(
    (data) =>
      (data.packageIds && data.packageIds.length > 0) ||
      (data.packageSlugs && data.packageSlugs.length > 0),
    {
      message: "Provide at least one packageId or packageSlug.",
    },
  );

export async function GET(request: Request) {
  const setupStatus = await getSetupStatus();
  if (!setupStatus.appReady) {
    return NextResponse.json({ assessments: [] }, { status: 503 });
  }
  const viewer = await getServerViewer(setupStatus);
  if (!viewer) {
    return NextResponse.json({ assessments: [] }, { status: 401 });
  }

  const url = new URL(request.url);
  const workspaceId = url.searchParams.get("workspaceId") ?? undefined;
  const artifactId = url.searchParams.get("artifactId") ?? undefined;
  const verdictParam = url.searchParams.get("overallVerdict");
  const overallVerdict =
    verdictParam &&
    (OVERALL_VERDICTS as readonly string[]).includes(verdictParam)
      ? (verdictParam as (typeof OVERALL_VERDICTS)[number])
      : undefined;
  const limitRaw = url.searchParams.get("limit");
  const limit = limitRaw ? Number.parseInt(limitRaw, 10) : undefined;

  try {
    const assessments = await listAssessmentRuns(viewer.id, {
      workspaceId,
      artifactId,
      overallVerdict,
      limit: Number.isFinite(limit) ? limit : undefined,
    });
    return NextResponse.json({ assessments });
  } catch (error) {
    if (isAssessmentSchemaMissingError(error)) {
      return NextResponse.json({ assessments: [] });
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

  const parsed = createAssessmentSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid assessment payload." },
      { status: 400 },
    );
  }

  try {
    const result = await createAndExecuteAssessment(viewer.id, parsed.data);
    return NextResponse.json(result, {
      status: result.deduplicated ? 200 : 201,
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to run assessment.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
