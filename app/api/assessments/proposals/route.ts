import { NextResponse } from "next/server";
import { z } from "zod";
import {
  HUMAN_SIGNAL_TYPES,
  PROPOSAL_STATUSES,
  PROPOSAL_TARGET_KINDS,
} from "@/lib/assessment/improvement-engine";
import { FAILURE_BUCKETS } from "@/lib/assessment/types";
import {
  generateImprovementProposalsForTenant,
  getPortfolioAssuranceMatrix,
  isImprovementSchemaMissingError,
  listImprovementProposals,
  recordAssessmentHumanSignal,
  scheduleContinuousReassessment,
} from "@/lib/db/improvement";
import { getServerViewer } from "@/lib/session";
import { getSetupStatus } from "@/lib/setup";

const postSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("analyze"),
    minRecurrence: z.number().int().min(1).max(20).optional(),
    minCriticalRecurrence: z.number().int().min(1).max(20).optional(),
  }),
  z.object({
    action: z.literal("record_signal"),
    assessmentRunId: z.string().min(1),
    templateAgentRunId: z.string().min(1).nullable().optional(),
    signalType: z.enum(HUMAN_SIGNAL_TYPES),
    editDistanceRatio: z.number().min(0).max(1).nullable().optional(),
    overrideCount: z.number().int().nonnegative().optional(),
    citationIssueCount: z.number().int().nonnegative().optional(),
    details: z.record(z.string(), z.unknown()).optional(),
  }),
  z.object({
    action: z.literal("schedule_reassessment"),
    workspaceId: z.string().min(1).nullable().optional(),
    title: z.string().trim().min(1).max(200).optional(),
    cronExpression: z.string().trim().min(5).max(80).optional(),
    maxCostUsd: z.number().positive().max(100).optional(),
  }),
]);

export async function GET(request: Request) {
  const setupStatus = await getSetupStatus();
  if (!setupStatus.appReady) {
    return NextResponse.json({ proposals: [], portfolio: null }, { status: 503 });
  }
  const viewer = await getServerViewer(setupStatus);
  if (!viewer) {
    return NextResponse.json({ proposals: [], portfolio: null }, { status: 401 });
  }

  const url = new URL(request.url);
  const statusParam = url.searchParams.get("status");
  const bucketParam = url.searchParams.get("failureBucket");
  const kindParam = url.searchParams.get("targetKind");
  const includePortfolio = url.searchParams.get("portfolio") !== "0";

  const status =
    statusParam && (PROPOSAL_STATUSES as readonly string[]).includes(statusParam)
      ? (statusParam as (typeof PROPOSAL_STATUSES)[number])
      : undefined;
  const failureBucket =
    bucketParam && (FAILURE_BUCKETS as readonly string[]).includes(bucketParam)
      ? (bucketParam as (typeof FAILURE_BUCKETS)[number])
      : undefined;
  const targetKind =
    kindParam && (PROPOSAL_TARGET_KINDS as readonly string[]).includes(kindParam)
      ? (kindParam as (typeof PROPOSAL_TARGET_KINDS)[number])
      : undefined;

  try {
    const [proposals, portfolio] = await Promise.all([
      listImprovementProposals(viewer.id, {
        status,
        failureBucket,
        targetKind,
      }),
      includePortfolio
        ? getPortfolioAssuranceMatrix(viewer.id)
        : Promise.resolve(null),
    ]);
    return NextResponse.json({ proposals, portfolio });
  } catch (error) {
    if (isImprovementSchemaMissingError(error)) {
      return NextResponse.json({ proposals: [], portfolio: null });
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

  const parsed = postSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid request payload." },
      { status: 400 },
    );
  }

  try {
    if (parsed.data.action === "analyze") {
      const result = await generateImprovementProposalsForTenant(viewer.id, {
        minRecurrence: parsed.data.minRecurrence,
        minCriticalRecurrence: parsed.data.minCriticalRecurrence,
      });
      return NextResponse.json(result, { status: 201 });
    }

    if (parsed.data.action === "record_signal") {
      const signal = await recordAssessmentHumanSignal(viewer.id, parsed.data);
      return NextResponse.json({ signal }, { status: 201 });
    }

    const job = await scheduleContinuousReassessment(viewer.id, parsed.data);
    return NextResponse.json({ job }, { status: 201 });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to process action.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
