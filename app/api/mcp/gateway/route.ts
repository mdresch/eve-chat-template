import { NextResponse } from "next/server";
import { z } from "zod";
import {
  isJobsSchemaMissingError,
  listExternalPublishes,
  recordIdempotentExternalPublish,
} from "@/lib/db/jobs";
import { getWorkspaceById } from "@/lib/db/workspaces";
import { computeDeterministicIdempotencyKey } from "@/lib/jobs/types";
import { invokeGovernedMcpCall, listGovernedMcpServers } from "@/lib/mcp/gateway";
import { computeMcpActionDigest } from "@/lib/mcp/gateway-policy";
import { getServerViewer } from "@/lib/session";
import { getSetupStatus } from "@/lib/setup";

const gatewayPostSchema = z.discriminatedUnion("mode", [
  z.object({
    mode: z.literal("evaluate"),
    workspaceId: z.string().min(1).nullable().optional(),
    serverId: z.string().min(1),
    toolName: z.string().min(1),
    args: z.record(z.string(), z.unknown()).default({}),
    preferReadOnly: z.boolean().optional(),
    approvedDigest: z.string().nullable().optional(),
  }),
  z.object({
    mode: z.literal("publish"),
    workspaceId: z.string().min(1).nullable().optional(),
    artifactId: z.string().min(1),
    versionId: z.string().min(1).nullable().optional(),
    targetSystem: z.string().trim().min(1).max(60),
    externalUrl: z.string().trim().min(1).max(500),
    note: z.string().trim().max(300).nullable().optional(),
    idempotencyKey: z.string().trim().max(200).optional(),
    approvedDigest: z.string().nullable().optional(),
  }),
]);

export async function GET(request: Request) {
  const setupStatus = await getSetupStatus();
  if (!setupStatus.appReady) {
    return NextResponse.json({ servers: [], publishes: [] }, { status: 503 });
  }
  const viewer = await getServerViewer(setupStatus);
  if (!viewer) {
    return NextResponse.json({ servers: [], publishes: [] }, { status: 401 });
  }

  const workspaceId = new URL(request.url).searchParams.get("workspaceId");
  let allowedConnections: readonly string[] | null = null;
  if (workspaceId) {
    const ws = await getWorkspaceById(viewer.id, workspaceId).catch(() => null);
    allowedConnections = ws?.allowedConnections ?? null;
  }

  const servers = listGovernedMcpServers(allowedConnections);
  const publishes = await listExternalPublishes(viewer.id).catch((err) => {
    if (isJobsSchemaMissingError(err)) return [];
    throw err;
  });

  return NextResponse.json({ servers, publishes });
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

  const parsed = gatewayPostSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid gateway payload." },
      { status: 400 },
    );
  }

  const input = parsed.data;
  let allowedConnections: readonly string[] | null = null;
  if (input.workspaceId) {
    const ws = await getWorkspaceById(viewer.id, input.workspaceId).catch(() => null);
    allowedConnections = ws?.allowedConnections ?? null;
  }

  if (input.mode === "evaluate") {
    const outcome = await invokeGovernedMcpCall(
      {
        tenantId: viewer.id,
        workspaceId: input.workspaceId ?? null,
        actorType: "human",
        actorId: viewer.id,
      },
      {
        serverId: input.serverId,
        toolName: input.toolName,
        args: input.args,
        workspaceAllowedConnections: allowedConnections,
        preferReadOnly: input.preferReadOnly,
        approvedDigest: input.approvedDigest,
      },
    );
    return NextResponse.json(outcome);
  }

  const actionDigest = computeMcpActionDigest({
    serverId: input.targetSystem,
    toolName: "publish_snapshot",
    args: {
      artifactId: input.artifactId,
      versionId: input.versionId ?? null,
      externalUrl: input.externalUrl,
    },
  });

  const idempotencyKey =
    input.idempotencyKey ||
    computeDeterministicIdempotencyKey({
      tenantId: viewer.id,
      jobId: input.artifactId,
      stepKey: "publish_snapshot",
      targetSystem: input.targetSystem,
      actionDigest,
    });

  try {
    const res = await recordIdempotentExternalPublish(viewer.id, {
      artifactId: input.artifactId,
      versionId: input.versionId,
      workspaceId: input.workspaceId,
      targetSystem: input.targetSystem,
      externalUrl: input.externalUrl,
      idempotencyKey,
      note: input.note,
    });
    return NextResponse.json(res, { status: res.deduplicated ? 200 : 201 });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Publish failed.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
