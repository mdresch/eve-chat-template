import { randomUUID } from "node:crypto";
import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import {
  getAncestorFolderPaths,
  joinVfsPath,
  normalizeFolderPath,
} from "@/lib/canvas/vfs";
import {
  MAX_WORKSPACE_INSTRUCTIONS_CHARS,
  MAX_WORKSPACE_MEMORY_VALUE_CHARS,
  MAX_WORKSPACE_PINNED_ARTIFACTS,
  normalizeMemoryKey,
  slugifyWorkspaceName,
  type WorkspaceChatVisibility,
  type WorkspaceContextInput,
  type WorkspaceDto,
  type WorkspaceMemoryItemDto,
  type WorkspaceMemoryKind,
  type WorkspaceMemoryStore,
  type WorkspaceModelPolicy,
  type WorkspacePinnedArtifactRef,
  type WorkspaceSandboxProfile,
  type WorkspaceVisibility,
} from "@/lib/chat/workspace-context";
import { db } from "@/lib/db/client";
import {
  chat,
  workspace,
  workspaceArtifact,
  workspaceFolder,
  workspaceMemoryItem,
  type Workspace,
  type WorkspaceMemoryItem,
} from "@/lib/db/schema";

export function isWorkspaceSchemaMissingError(error: unknown): boolean {
  if (!error || typeof error !== "object") {
    return false;
  }
  const err = error as { code?: unknown; message?: unknown; cause?: unknown };
  if (err.code === "42P01" || err.code === "42703") {
    return true;
  }
  const message = typeof err.message === "string" ? err.message : "";
  if (
    /relation "(?:workspace|workspace_memory_item)" does not exist/i.test(
      message,
    ) ||
    /column "(?:workspace_id|instructions_md|instructions_version|exclude_account_memory|chat_visibility_default|pinned_artifact_ids|allowed_connections|default_model_policy|default_sandbox_profile)" does not exist/i.test(
      message,
    )
  ) {
    return true;
  }
  if (err.cause && err.cause !== error) {
    return isWorkspaceSchemaMissingError(err.cause);
  }
  return false;
}

function toWorkspaceDto(row: Workspace): WorkspaceDto {
  return {
    id: row.id,
    userId: row.userId,
    slug: row.slug,
    name: row.name,
    description: row.description ?? null,
    visibility: row.visibility,
    chatVisibilityDefault: row.chatVisibilityDefault,
    rootFolderPath: row.rootFolderPath,
    instructionsMd: row.instructionsMd ?? null,
    instructionsVersion: row.instructionsVersion,
    excludeAccountMemory: Boolean(row.excludeAccountMemory),
    pinnedArtifactIds: Array.isArray(row.pinnedArtifactIds)
      ? row.pinnedArtifactIds
      : [],
    allowedConnections: Array.isArray(row.allowedConnections)
      ? row.allowedConnections
      : null,
    defaultModelPolicy: row.defaultModelPolicy ?? null,
    defaultSandboxProfile: row.defaultSandboxProfile ?? null,
    archivedAt: row.archivedAt ? row.archivedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toMemoryDto(row: WorkspaceMemoryItem): WorkspaceMemoryItemDto {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    userId: row.userId,
    store: row.store,
    kind: row.kind,
    key: row.key,
    value: row.value,
    sourceChatId: row.sourceChatId ?? null,
    sourceTurnId: row.sourceTurnId ?? null,
    sourceArtifactId: row.sourceArtifactId ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

async function ensureFolderAncestors(
  userId: string,
  folderPath: string,
): Promise<string> {
  const normalized = normalizeFolderPath(folderPath);
  if (!normalized.ok) {
    throw new Error(normalized.error);
  }
  if (normalized.path !== "/") {
    for (const ancestor of getAncestorFolderPaths(normalized.path)) {
      await db
        .insert(workspaceFolder)
        .values({
          id: randomUUID(),
          userId,
          path: ancestor,
        })
        .onConflictDoNothing();
    }
  }
  return normalized.path;
}

async function assertChatOwned(userId: string, chatId: string): Promise<void> {
  const [row] = await db
    .select({ id: chat.id })
    .from(chat)
    .where(and(eq(chat.id, chatId), eq(chat.userId, userId)))
    .limit(1);
  if (!row) {
    throw new Error("Chat not found.");
  }
}

async function assertArtifactOwned(
  userId: string,
  artifactId: string,
): Promise<void> {
  const [row] = await db
    .select({ id: workspaceArtifact.id })
    .from(workspaceArtifact)
    .where(
      and(
        eq(workspaceArtifact.id, artifactId),
        eq(workspaceArtifact.userId, userId),
      ),
    )
    .limit(1);
  if (!row) {
    throw new Error("Artifact not found.");
  }
}

export async function listWorkspacesByUser(
  userId: string,
  opts?: { readonly includeArchived?: boolean },
): Promise<WorkspaceDto[]> {
  const condition = opts?.includeArchived
    ? eq(workspace.userId, userId)
    : and(eq(workspace.userId, userId), isNull(workspace.archivedAt));

  const rows = await db
    .select()
    .from(workspace)
    .where(condition)
    .orderBy(desc(workspace.updatedAt), desc(workspace.createdAt));

  return rows.map(toWorkspaceDto);
}

export async function getWorkspaceBySlug(
  userId: string,
  slug: string,
): Promise<WorkspaceDto | null> {
  const normalizedSlug = slugifyWorkspaceName(slug);
  const [row] = await db
    .select()
    .from(workspace)
    .where(
      and(eq(workspace.userId, userId), eq(workspace.slug, normalizedSlug)),
    )
    .limit(1);
  return row ? toWorkspaceDto(row) : null;
}

export async function getWorkspaceById(
  userId: string,
  workspaceId: string,
): Promise<WorkspaceDto | null> {
  const [row] = await db
    .select()
    .from(workspace)
    .where(and(eq(workspace.userId, userId), eq(workspace.id, workspaceId)))
    .limit(1);
  return row ? toWorkspaceDto(row) : null;
}

export async function createWorkspace(
  userId: string,
  input: {
    readonly name: string;
    readonly slug?: string;
    readonly description?: string | null;
    readonly visibility?: WorkspaceVisibility;
    readonly chatVisibilityDefault?: WorkspaceChatVisibility;
    readonly rootFolderPath?: string;
    readonly instructionsMd?: string | null;
    readonly excludeAccountMemory?: boolean;
    readonly pinnedArtifactIds?: readonly string[];
    readonly allowedConnections?: readonly string[] | null;
    readonly defaultModelPolicy?: WorkspaceModelPolicy | null;
    readonly defaultSandboxProfile?: WorkspaceSandboxProfile | null;
  },
): Promise<WorkspaceDto> {
  const name = input.name.trim();
  if (!name) {
    throw new Error("Workspace name is required.");
  }

  const baseSlug = slugifyWorkspaceName(input.slug?.trim() || name);
  const existing = await db
    .select({ slug: workspace.slug })
    .from(workspace)
    .where(eq(workspace.userId, userId));
  const usedSlugs = new Set(existing.map((r) => r.slug));

  let slug = baseSlug;
  let suffix = 2;
  while (usedSlugs.has(slug)) {
    slug = `${baseSlug.slice(0, 58)}-${suffix}`;
    suffix += 1;
  }

  const rootFolderPath = await ensureFolderAncestors(
    userId,
    input.rootFolderPath?.trim() || `/workspaces/${slug}`,
  );

  const pinnedArtifactIds = (input.pinnedArtifactIds ?? []).slice(
    0,
    MAX_WORKSPACE_PINNED_ARTIFACTS,
  );
  for (const artifactId of pinnedArtifactIds) {
    await assertArtifactOwned(userId, artifactId);
  }

  const instructionsMd = input.instructionsMd?.trim()
    ? input.instructionsMd.trim().slice(0, MAX_WORKSPACE_INSTRUCTIONS_CHARS)
    : null;

  const [created] = await db
    .insert(workspace)
    .values({
      id: randomUUID(),
      userId,
      slug,
      name,
      description: input.description?.trim() || null,
      visibility: input.visibility ?? "private",
      chatVisibilityDefault: input.chatVisibilityDefault ?? "private",
      rootFolderPath,
      instructionsMd,
      instructionsVersion: 1,
      excludeAccountMemory: Boolean(input.excludeAccountMemory),
      pinnedArtifactIds,
      allowedConnections: input.allowedConnections
        ? [...input.allowedConnections]
        : null,
      defaultModelPolicy: input.defaultModelPolicy ?? null,
      defaultSandboxProfile: input.defaultSandboxProfile ?? null,
    })
    .returning();

  if (!created) {
    throw new Error("Failed to create workspace.");
  }

  return toWorkspaceDto(created);
}

export async function updateWorkspace(
  userId: string,
  workspaceId: string,
  patch: {
    readonly name?: string;
    readonly description?: string | null;
    readonly visibility?: WorkspaceVisibility;
    readonly chatVisibilityDefault?: WorkspaceChatVisibility;
    readonly rootFolderPath?: string;
    readonly instructionsMd?: string | null;
    readonly excludeAccountMemory?: boolean;
    readonly pinnedArtifactIds?: readonly string[];
    readonly allowedConnections?: readonly string[] | null;
    readonly defaultModelPolicy?: WorkspaceModelPolicy | null;
    readonly defaultSandboxProfile?: WorkspaceSandboxProfile | null;
    readonly archived?: boolean;
  },
): Promise<WorkspaceDto> {
  const [current] = await db
    .select()
    .from(workspace)
    .where(and(eq(workspace.userId, userId), eq(workspace.id, workspaceId)))
    .limit(1);

  if (!current) {
    throw new Error("Workspace not found.");
  }

  const nextRootFolderPath =
    patch.rootFolderPath !== undefined
      ? await ensureFolderAncestors(userId, patch.rootFolderPath)
      : undefined;

  let nextPinned: string[] | undefined;
  if (patch.pinnedArtifactIds !== undefined) {
    nextPinned = [...new Set(patch.pinnedArtifactIds)].slice(
      0,
      MAX_WORKSPACE_PINNED_ARTIFACTS,
    );
    for (const artifactId of nextPinned) {
      await assertArtifactOwned(userId, artifactId);
    }
  }

  const nextInstructions =
    patch.instructionsMd !== undefined
      ? patch.instructionsMd?.trim()
        ? patch.instructionsMd.trim().slice(0, MAX_WORKSPACE_INSTRUCTIONS_CHARS)
        : null
      : undefined;

  const instructionsChanged =
    nextInstructions !== undefined && nextInstructions !== current.instructionsMd;

  const [updated] = await db
    .update(workspace)
    .set({
      ...(patch.name?.trim() ? { name: patch.name.trim() } : {}),
      ...(patch.description !== undefined
        ? { description: patch.description?.trim() || null }
        : {}),
      ...(patch.visibility !== undefined ? { visibility: patch.visibility } : {}),
      ...(patch.chatVisibilityDefault !== undefined
        ? { chatVisibilityDefault: patch.chatVisibilityDefault }
        : {}),
      ...(nextRootFolderPath !== undefined
        ? { rootFolderPath: nextRootFolderPath }
        : {}),
      ...(nextInstructions !== undefined
        ? {
            instructionsMd: nextInstructions,
            ...(instructionsChanged
              ? { instructionsVersion: current.instructionsVersion + 1 }
              : {}),
          }
        : {}),
      ...(patch.excludeAccountMemory !== undefined
        ? { excludeAccountMemory: patch.excludeAccountMemory }
        : {}),
      ...(nextPinned !== undefined ? { pinnedArtifactIds: nextPinned } : {}),
      ...(patch.allowedConnections !== undefined
        ? {
            allowedConnections: patch.allowedConnections
              ? [...patch.allowedConnections]
              : null,
          }
        : {}),
      ...(patch.defaultModelPolicy !== undefined
        ? { defaultModelPolicy: patch.defaultModelPolicy }
        : {}),
      ...(patch.defaultSandboxProfile !== undefined
        ? { defaultSandboxProfile: patch.defaultSandboxProfile }
        : {}),
      ...(patch.archived !== undefined
        ? { archivedAt: patch.archived ? new Date() : null }
        : {}),
      updatedAt: new Date(),
    })
    .where(and(eq(workspace.id, workspaceId), eq(workspace.userId, userId)))
    .returning();

  return toWorkspaceDto(updated ?? current);
}

export async function archiveWorkspace(
  userId: string,
  workspaceId: string,
): Promise<WorkspaceDto> {
  return updateWorkspace(userId, workspaceId, { archived: true });
}

export async function listWorkspaceMemory(
  userId: string,
  workspaceId: string,
  filters?: {
    readonly store?: WorkspaceMemoryStore;
    readonly kind?: WorkspaceMemoryKind;
    readonly query?: string;
  },
): Promise<WorkspaceMemoryItemDto[]> {
  const conditions = [
    eq(workspaceMemoryItem.userId, userId),
    eq(workspaceMemoryItem.workspaceId, workspaceId),
  ];
  if (filters?.store) {
    conditions.push(eq(workspaceMemoryItem.store, filters.store));
  }
  if (filters?.kind) {
    conditions.push(eq(workspaceMemoryItem.kind, filters.kind));
  }

  const rows = await db
    .select()
    .from(workspaceMemoryItem)
    .where(and(...conditions))
    .orderBy(desc(workspaceMemoryItem.updatedAt));

  const query = filters?.query?.trim().toLowerCase();
  const filtered = query
    ? rows.filter(
        (row) =>
          row.key.toLowerCase().includes(query) ||
          row.value.toLowerCase().includes(query),
      )
    : rows;

  return filtered.map(toMemoryDto);
}

export async function upsertWorkspaceMemoryItem(
  userId: string,
  input: {
    readonly workspaceId: string;
    readonly store: WorkspaceMemoryStore;
    readonly kind: WorkspaceMemoryKind;
    readonly key: string;
    readonly value: string;
    readonly sourceChatId?: string | null;
    readonly sourceTurnId?: string | null;
    readonly sourceArtifactId?: string | null;
  },
): Promise<WorkspaceMemoryItemDto> {
  const ownedWorkspace = await getWorkspaceById(userId, input.workspaceId);
  if (!ownedWorkspace) {
    throw new Error("Workspace not found.");
  }

  if (input.sourceChatId) {
    await assertChatOwned(userId, input.sourceChatId);
  }
  if (input.sourceArtifactId) {
    await assertArtifactOwned(userId, input.sourceArtifactId);
  }

  const normalizedKey = normalizeMemoryKey(input.key);
  const boundedValue = input.value
    .trim()
    .slice(0, MAX_WORKSPACE_MEMORY_VALUE_CHARS);
  if (!boundedValue) {
    throw new Error("Memory value cannot be empty.");
  }

  const now = new Date();
  const [row] = await db
    .insert(workspaceMemoryItem)
    .values({
      id: randomUUID(),
      workspaceId: input.workspaceId,
      userId,
      store: input.store,
      kind: input.kind,
      key: normalizedKey,
      value: boundedValue,
      sourceChatId: input.sourceChatId ?? null,
      sourceTurnId: input.sourceTurnId ?? null,
      sourceArtifactId: input.sourceArtifactId ?? null,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [
        workspaceMemoryItem.workspaceId,
        workspaceMemoryItem.store,
        workspaceMemoryItem.key,
      ],
      set: {
        kind: input.kind,
        value: boundedValue,
        sourceChatId: input.sourceChatId ?? null,
        sourceTurnId: input.sourceTurnId ?? null,
        sourceArtifactId: input.sourceArtifactId ?? null,
        updatedAt: now,
      },
    })
    .returning();

  if (!row) {
    throw new Error("Failed to save workspace memory item.");
  }

  return toMemoryDto(row);
}

export async function deleteWorkspaceMemoryItem(
  userId: string,
  workspaceId: string,
  memoryItemId: string,
): Promise<void> {
  await db
    .delete(workspaceMemoryItem)
    .where(
      and(
        eq(workspaceMemoryItem.id, memoryItemId),
        eq(workspaceMemoryItem.workspaceId, workspaceId),
        eq(workspaceMemoryItem.userId, userId),
      ),
    );
}

export async function assignChatToWorkspace(
  userId: string,
  chatId: string,
  workspaceId: string | null,
): Promise<void> {
  await assertChatOwned(userId, chatId);
  if (workspaceId) {
    const ownedWorkspace = await getWorkspaceById(userId, workspaceId);
    if (!ownedWorkspace) {
      throw new Error("Workspace not found.");
    }
  }
  await db
    .update(chat)
    .set({ workspaceId, updatedAt: new Date() })
    .where(and(eq(chat.id, chatId), eq(chat.userId, userId)));
}

export async function assignArtifactToWorkspace(
  userId: string,
  artifactId: string,
  workspaceId: string | null,
): Promise<void> {
  await assertArtifactOwned(userId, artifactId);
  if (workspaceId) {
    const ownedWorkspace = await getWorkspaceById(userId, workspaceId);
    if (!ownedWorkspace) {
      throw new Error("Workspace not found.");
    }
  }
  await db
    .update(workspaceArtifact)
    .set({ workspaceId, updatedAt: new Date() })
    .where(
      and(
        eq(workspaceArtifact.id, artifactId),
        eq(workspaceArtifact.userId, userId),
      ),
    );
}

export async function getWorkspaceContextForWorkspace(
  userId: string,
  workspaceId: string,
): Promise<WorkspaceContextInput | null> {
  const ws = await getWorkspaceById(userId, workspaceId);
  if (!ws) {
    return null;
  }

  let pinnedArtifacts: WorkspacePinnedArtifactRef[] = [];
  if (ws.pinnedArtifactIds.length > 0) {
    const rows = await db
      .select({
        id: workspaceArtifact.id,
        kind: workspaceArtifact.kind,
        title: workspaceArtifact.title,
        folderPath: workspaceArtifact.folderPath,
        fileName: workspaceArtifact.fileName,
      })
      .from(workspaceArtifact)
      .where(
        and(
          eq(workspaceArtifact.userId, userId),
          inArray(workspaceArtifact.id, [...ws.pinnedArtifactIds]),
        ),
      );
    const byId = new Map(rows.map((r) => [r.id, r]));
    pinnedArtifacts = ws.pinnedArtifactIds
      .map((id) => byId.get(id))
      .filter((r): r is NonNullable<typeof r> => Boolean(r))
      .map((r) => ({
        id: r.id,
        kind: r.kind,
        title: r.title,
        fullPath: joinVfsPath(r.folderPath, r.fileName),
      }));
  }

  const memory = await listWorkspaceMemory(userId, workspaceId);

  return {
    workspace: {
      id: ws.id,
      slug: ws.slug,
      name: ws.name,
      rootFolderPath: ws.rootFolderPath,
      instructionsMd: ws.instructionsMd,
      instructionsVersion: ws.instructionsVersion,
      excludeAccountMemory: ws.excludeAccountMemory,
    },
    pinnedArtifacts,
    memory: memory.map((m) => ({
      id: m.id,
      store: m.store,
      kind: m.kind,
      key: m.key,
      value: m.value,
      updatedAt: m.updatedAt,
    })),
  };
}

export async function getWorkspaceContextForChat(
  userId: string,
  chatId: string,
): Promise<WorkspaceContextInput | null> {
  const [row] = await db
    .select({ workspaceId: chat.workspaceId })
    .from(chat)
    .where(and(eq(chat.id, chatId), eq(chat.userId, userId)))
    .limit(1);

  if (!row?.workspaceId) {
    return null;
  }

  return getWorkspaceContextForWorkspace(userId, row.workspaceId);
}
