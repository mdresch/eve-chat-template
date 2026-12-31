import { NextResponse } from "next/server";
import { z } from "zod";
import {
  ARTIFACT_LINEAGE_RELATION_TYPES,
  LINEAGE_NEIGHBORHOOD_DEFAULT_DEPTH,
} from "@/lib/canvas/lineage";
import {
  clearArtifactStaleness,
  createArtifactLink,
  deleteArtifactLink,
  exportArtifactOpenLineageEvent,
  getArtifactLineageGraph,
  isLineageSchemaMissingError,
  resolveArtifactDispute,
} from "@/lib/db/lineage";
import { getServerViewer } from "@/lib/session";
import { getSetupStatus } from "@/lib/setup";

const createLinkSchema = z.object({
  targetArtifactId: z.string().min(1).nullable().optional(),
  sourceVersionId: z.string().min(1).nullable().optional(),
  targetVersionId: z.string().min(1).nullable().optional(),
  relationType: z.enum(ARTIFACT_LINEAGE_RELATION_TYPES),
  externalUrl: z.string().trim().max(2_000).nullable().optional(),
  externalSystem: z.string().trim().max(64).nullable().optional(),
  note: z.string().trim().max(500).nullable().optional(),
});

const patchLineageSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("dismiss_stale"),
  }),
  z.object({
    action: z.literal("resolve_dispute"),
    disputeEdgeId: z.string().min(1),
    winnerArtifactId: z.string().min(1),
    rationale: z.string().trim().min(1).max(500),
  }),
]);

type RouteContext = {
  params: Promise<{ id: string }>;
};

export async function GET(request: Request, context: RouteContext) {
  const setupStatus = await getSetupStatus();
  if (!setupStatus.appReady) {
    return NextResponse.json({ error: "App not ready." }, { status: 503 });
  }
  const viewer = await getServerViewer(setupStatus);
  if (!viewer) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const { id } = await context.params;
  const { searchParams } = new URL(request.url);
  if (searchParams.get("format") === "openlineage") {
    try {
      const event = await exportArtifactOpenLineageEvent(
        viewer.id,
        id,
        searchParams.get("versionId"),
      );
      return NextResponse.json({ openlineage: event });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Not found.";
      return NextResponse.json({ error: message }, { status: 404 });
    }
  }
  const rawDepth = Number(searchParams.get("depth") ?? LINEAGE_NEIGHBORHOOD_DEFAULT_DEPTH);
  const maxDepth = Number.isFinite(rawDepth)
    ? rawDepth
    : LINEAGE_NEIGHBORHOOD_DEFAULT_DEPTH;

  try {
    const lineage = await getArtifactLineageGraph(viewer.id, id, maxDepth);
    return NextResponse.json({ lineage });
  } catch (error) {
    if (isLineageSchemaMissingError(error)) {
      return NextResponse.json({
        lineage: {
          artifactId: id,
          upstream: [],
          downstream: [],
          external: [],
          disputed: [],
          truncated: false,
        },
      });
    }
    const message = error instanceof Error ? error.message : "Not found.";
    return NextResponse.json({ error: message }, { status: 404 });
  }
}

export async function POST(request: Request, context: RouteContext) {
  const setupStatus = await getSetupStatus();
  if (!setupStatus.appReady) {
    return NextResponse.json({ error: "App not ready." }, { status: 503 });
  }
  const viewer = await getServerViewer(setupStatus);
  if (!viewer) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const { id } = await context.params;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = createLinkSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid input." },
      { status: 400 },
    );
  }

  try {
    const edge = await createArtifactLink(viewer.id, {
      sourceArtifactId: id,
      ...parsed.data,
      createdBy: "human",
    });
    return NextResponse.json({ edge }, { status: 201 });
  } catch (error) {
    if (isLineageSchemaMissingError(error)) {
      return NextResponse.json(
        { error: "Lineage schema migration has not been applied." },
        { status: 503 },
      );
    }
    const message =
      error instanceof Error ? error.message : "Failed to create lineage edge.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}

export async function PATCH(request: Request, context: RouteContext) {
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

  const parsed = patchLineageSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid patch payload." },
      { status: 400 },
    );
  }

  const { id } = await context.params;
  try {
    if (parsed.data.action === "dismiss_stale") {
      await clearArtifactStaleness(viewer.id, id);
      return NextResponse.json({ cleared: true });
    }
    const resolved = await resolveArtifactDispute(viewer.id, {
      disputeEdgeId: parsed.data.disputeEdgeId,
      winnerArtifactId: parsed.data.winnerArtifactId,
      rationale: parsed.data.rationale,
    });
    return NextResponse.json(resolved);
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to update lineage.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}

export async function DELETE(request: Request, _context: RouteContext) {
  const setupStatus = await getSetupStatus();
  if (!setupStatus.appReady) {
    return NextResponse.json({ error: "App not ready." }, { status: 503 });
  }
  const viewer = await getServerViewer(setupStatus);
  if (!viewer) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const edgeId = searchParams.get("edgeId")?.trim();
  if (!edgeId) {
    return NextResponse.json(
      { error: "Query param edgeId is required." },
      { status: 400 },
    );
  }

  await deleteArtifactLink(viewer.id, edgeId);
  return NextResponse.json({ deleted: true });
}
