import { NextResponse } from "next/server";
import { z } from "zod";
import {
  WORKSPACE_CHAT_VISIBILITY_VALUES,
  WORKSPACE_ISOLATION_CLASSES,
  WORKSPACE_VISIBILITY_VALUES,
} from "@/lib/chat/workspace-context";
import {
  createWorkspace,
  isWorkspaceSchemaMissingError,
  listWorkspacesByUser,
} from "@/lib/db/workspaces";
import { getServerViewer } from "@/lib/session";
import { getSetupStatus } from "@/lib/setup";

const createWorkspaceSchema = z.object({
  name: z.string().trim().min(1).max(120),
  slug: z.string().trim().max(64).optional(),
  description: z.string().trim().max(500).nullable().optional(),
  visibility: z.enum(WORKSPACE_VISIBILITY_VALUES).optional(),
  chatVisibilityDefault: z.enum(WORKSPACE_CHAT_VISIBILITY_VALUES).optional(),
  rootFolderPath: z.string().trim().max(240).optional(),
  instructionsMd: z.string().max(4_000).nullable().optional(),
  excludeAccountMemory: z.boolean().optional(),
  pinnedArtifactIds: z.array(z.string().min(1)).max(20).optional(),
  allowedConnections: z.array(z.string().min(1)).nullable().optional(),
  defaultModelPolicy: z
    .object({
      defaultModel: z.string().optional(),
      fastModel: z.string().optional(),
      maxTokensPerTurn: z.number().int().positive().optional(),
    })
    .nullable()
    .optional(),
  defaultSandboxProfile: z
    .object({
      isolationClass: z.enum(WORKSPACE_ISOLATION_CLASSES),
      networkPolicyId: z.string().optional(),
      secretBrokerProfile: z.string().optional(),
    })
    .nullable()
    .optional(),
});

export async function GET(request: Request) {
  const setupStatus = await getSetupStatus();
  if (!setupStatus.appReady) {
    return NextResponse.json({ workspaces: [] }, { status: 503 });
  }
  const viewer = await getServerViewer(setupStatus);
  if (!viewer) {
    return NextResponse.json({ workspaces: [] }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const includeArchived = searchParams.get("includeArchived") === "true";

  try {
    const workspaces = await listWorkspacesByUser(viewer.id, {
      includeArchived,
    });
    return NextResponse.json({ workspaces });
  } catch (error) {
    if (isWorkspaceSchemaMissingError(error)) {
      return NextResponse.json({ workspaces: [] });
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

  const parsed = createWorkspaceSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid input." },
      { status: 400 },
    );
  }

  try {
    const workspace = await createWorkspace(viewer.id, parsed.data);
    return NextResponse.json({ workspace }, { status: 201 });
  } catch (error) {
    if (isWorkspaceSchemaMissingError(error)) {
      return NextResponse.json(
        { error: "Workspace schema migration has not been applied." },
        { status: 503 },
      );
    }
    const message =
      error instanceof Error ? error.message : "Failed to create workspace.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
