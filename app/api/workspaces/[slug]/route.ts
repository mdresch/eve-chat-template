import { NextResponse } from "next/server";
import { z } from "zod";
import {
  WORKSPACE_CHAT_VISIBILITY_VALUES,
  WORKSPACE_ISOLATION_CLASSES,
  WORKSPACE_VISIBILITY_VALUES,
} from "@/lib/chat/workspace-context";
import {
  archiveWorkspace,
  getWorkspaceBySlug,
  isWorkspaceSchemaMissingError,
  updateWorkspace,
} from "@/lib/db/workspaces";
import { getServerViewer } from "@/lib/session";
import { getSetupStatus } from "@/lib/setup";

const patchWorkspaceSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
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
  archived: z.boolean().optional(),
});

type RouteContext = {
  params: Promise<{ slug: string }>;
};

export async function GET(_request: Request, context: RouteContext) {
  const setupStatus = await getSetupStatus();
  if (!setupStatus.appReady) {
    return NextResponse.json({ error: "App not ready." }, { status: 503 });
  }
  const viewer = await getServerViewer(setupStatus);
  if (!viewer) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const { slug } = await context.params;
  try {
    const workspace = await getWorkspaceBySlug(viewer.id, slug);
    if (!workspace) {
      return NextResponse.json({ error: "Workspace not found." }, { status: 404 });
    }
    return NextResponse.json({ workspace });
  } catch (error) {
    if (isWorkspaceSchemaMissingError(error)) {
      return NextResponse.json({ error: "Workspace not found." }, { status: 404 });
    }
    throw error;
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

  const { slug } = await context.params;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = patchWorkspaceSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid input." },
      { status: 400 },
    );
  }

  try {
    const existing = await getWorkspaceBySlug(viewer.id, slug);
    if (!existing) {
      return NextResponse.json({ error: "Workspace not found." }, { status: 404 });
    }
    const workspace = await updateWorkspace(viewer.id, existing.id, parsed.data);
    return NextResponse.json({ workspace });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to update workspace.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}

export async function DELETE(_request: Request, context: RouteContext) {
  const setupStatus = await getSetupStatus();
  if (!setupStatus.appReady) {
    return NextResponse.json({ error: "App not ready." }, { status: 503 });
  }
  const viewer = await getServerViewer(setupStatus);
  if (!viewer) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const { slug } = await context.params;
  const existing = await getWorkspaceBySlug(viewer.id, slug);
  if (!existing) {
    return NextResponse.json({ error: "Workspace not found." }, { status: 404 });
  }

  const workspace = await archiveWorkspace(viewer.id, existing.id);
  return NextResponse.json({ workspace });
}
