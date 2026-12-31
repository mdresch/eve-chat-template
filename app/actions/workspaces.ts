"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import {
  WORKSPACE_CHAT_VISIBILITY_VALUES,
  WORKSPACE_ISOLATION_CLASSES,
  WORKSPACE_MEMORY_KIND_VALUES,
  WORKSPACE_MEMORY_STORE_VALUES,
  WORKSPACE_VISIBILITY_VALUES,
} from "@/lib/chat/workspace-context";
import {
  archiveWorkspace,
  assignArtifactToWorkspace,
  assignChatToWorkspace,
  createWorkspace,
  deleteWorkspaceMemoryItem,
  updateWorkspace,
  upsertWorkspaceMemoryItem,
} from "@/lib/db/workspaces";
import { getServerViewer } from "@/lib/session";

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
  defaultSandboxProfile: z
    .object({
      isolationClass: z.enum(WORKSPACE_ISOLATION_CLASSES),
      networkPolicyId: z.string().optional(),
      secretBrokerProfile: z.string().optional(),
    })
    .nullable()
    .optional(),
});

const updateWorkspaceSchema = createWorkspaceSchema.partial().extend({
  workspaceId: z.string().min(1),
  archived: z.boolean().optional(),
});

const upsertMemorySchema = z.object({
  workspaceId: z.string().min(1),
  store: z.enum(WORKSPACE_MEMORY_STORE_VALUES),
  kind: z.enum(WORKSPACE_MEMORY_KIND_VALUES),
  key: z.string().trim().min(1).max(120),
  value: z.string().trim().min(1).max(2_000),
  sourceChatId: z.string().min(1).nullable().optional(),
  sourceTurnId: z.string().min(1).nullable().optional(),
  sourceArtifactId: z.string().min(1).nullable().optional(),
});

async function requireViewer() {
  const viewer = await getServerViewer();
  if (!viewer) {
    throw new Error("Sign in to manage workspaces.");
  }
  return viewer;
}

export async function createWorkspaceAction(
  rawInput: z.input<typeof createWorkspaceSchema>,
) {
  const viewer = await requireViewer();
  const input = createWorkspaceSchema.parse(rawInput);
  const created = await createWorkspace(viewer.id, input);
  revalidatePath("/");
  return created;
}

export async function updateWorkspaceAction(
  rawInput: z.input<typeof updateWorkspaceSchema>,
) {
  const viewer = await requireViewer();
  const { workspaceId, ...patch } = updateWorkspaceSchema.parse(rawInput);
  const updated = await updateWorkspace(viewer.id, workspaceId, patch);
  revalidatePath("/");
  return updated;
}

export async function archiveWorkspaceAction(workspaceId: string) {
  const viewer = await requireViewer();
  if (!workspaceId.trim()) {
    throw new Error("Workspace ID is required.");
  }
  const archived = await archiveWorkspace(viewer.id, workspaceId);
  revalidatePath("/");
  return archived;
}

export async function upsertWorkspaceMemoryAction(
  rawInput: z.input<typeof upsertMemorySchema>,
) {
  const viewer = await requireViewer();
  const input = upsertMemorySchema.parse(rawInput);
  return upsertWorkspaceMemoryItem(viewer.id, input);
}

export async function deleteWorkspaceMemoryAction(
  workspaceId: string,
  memoryItemId: string,
) {
  const viewer = await requireViewer();
  await deleteWorkspaceMemoryItem(viewer.id, workspaceId, memoryItemId);
}

export async function assignChatToWorkspaceAction(
  chatId: string,
  workspaceId: string | null,
) {
  const viewer = await requireViewer();
  await assignChatToWorkspace(viewer.id, chatId, workspaceId);
  revalidatePath(`/chat/${chatId}`);
}

export async function assignArtifactToWorkspaceAction(
  artifactId: string,
  workspaceId: string | null,
) {
  const viewer = await requireViewer();
  await assignArtifactToWorkspace(viewer.id, artifactId, workspaceId);
}
