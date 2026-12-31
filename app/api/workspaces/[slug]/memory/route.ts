import { NextResponse } from "next/server";
import { z } from "zod";
import {
  WORKSPACE_MEMORY_KIND_VALUES,
  WORKSPACE_MEMORY_STORE_VALUES,
  isWorkspaceMemoryKind,
  isWorkspaceMemoryStore,
} from "@/lib/chat/workspace-context";
import {
  deleteWorkspaceMemoryItem,
  getWorkspaceBySlug,
  isWorkspaceSchemaMissingError,
  listWorkspaceMemory,
  upsertWorkspaceMemoryItem,
} from "@/lib/db/workspaces";
import { getServerViewer } from "@/lib/session";
import { getSetupStatus } from "@/lib/setup";

const upsertMemorySchema = z.object({
  store: z.enum(WORKSPACE_MEMORY_STORE_VALUES),
  kind: z.enum(WORKSPACE_MEMORY_KIND_VALUES),
  key: z.string().trim().min(1).max(120),
  value: z.string().trim().min(1).max(2_000),
  sourceChatId: z.string().min(1).nullable().optional(),
  sourceTurnId: z.string().min(1).nullable().optional(),
  sourceArtifactId: z.string().min(1).nullable().optional(),
});

type RouteContext = {
  params: Promise<{ slug: string }>;
};

export async function GET(request: Request, context: RouteContext) {
  const setupStatus = await getSetupStatus();
  if (!setupStatus.appReady) {
    return NextResponse.json({ items: [] }, { status: 503 });
  }
  const viewer = await getServerViewer(setupStatus);
  if (!viewer) {
    return NextResponse.json({ items: [] }, { status: 401 });
  }

  const { slug } = await context.params;
  const { searchParams } = new URL(request.url);
  const storeParam = searchParams.get("store");
  const kindParam = searchParams.get("kind");
  const query = searchParams.get("q") ?? undefined;

  try {
    const ws = await getWorkspaceBySlug(viewer.id, slug);
    if (!ws) {
      return NextResponse.json({ error: "Workspace not found." }, { status: 404 });
    }
    const items = await listWorkspaceMemory(viewer.id, ws.id, {
      store: isWorkspaceMemoryStore(storeParam) ? storeParam : undefined,
      kind: isWorkspaceMemoryKind(kindParam) ? kindParam : undefined,
      query,
    });
    return NextResponse.json({ items });
  } catch (error) {
    if (isWorkspaceSchemaMissingError(error)) {
      return NextResponse.json({ items: [] });
    }
    throw error;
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

  const { slug } = await context.params;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = upsertMemorySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid input." },
      { status: 400 },
    );
  }

  const ws = await getWorkspaceBySlug(viewer.id, slug);
  if (!ws) {
    return NextResponse.json({ error: "Workspace not found." }, { status: 404 });
  }

  try {
    const item = await upsertWorkspaceMemoryItem(viewer.id, {
      workspaceId: ws.id,
      ...parsed.data,
    });
    return NextResponse.json({ item }, { status: 201 });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to save memory item.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}

export async function DELETE(request: Request, context: RouteContext) {
  const setupStatus = await getSetupStatus();
  if (!setupStatus.appReady) {
    return NextResponse.json({ error: "App not ready." }, { status: 503 });
  }
  const viewer = await getServerViewer(setupStatus);
  if (!viewer) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const { slug } = await context.params;
  const { searchParams } = new URL(request.url);
  const itemId = searchParams.get("id")?.trim();
  if (!itemId) {
    return NextResponse.json({ error: "Query param id is required." }, { status: 400 });
  }

  const ws = await getWorkspaceBySlug(viewer.id, slug);
  if (!ws) {
    return NextResponse.json({ error: "Workspace not found." }, { status: 404 });
  }

  await deleteWorkspaceMemoryItem(viewer.id, ws.id, itemId);
  return NextResponse.json({ deleted: true });
}
