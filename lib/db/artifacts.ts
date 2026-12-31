import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import {
  computeContentHash,
  type ArtifactActorType,
} from "@/lib/canvas/lineage";
import { propagateStalenessFromArtifact } from "@/lib/db/lineage";
import {
  isValidArtifactContent,
  type WorkspaceArtifactAuthor,
  type WorkspaceArtifactContent,
  type WorkspaceArtifactKind,
  type WorkspaceArtifactVersionDto,
  type WorkspaceArtifactWithVersionsDto,
} from "@/lib/canvas/types";
import {
  getAncestorFolderPaths,
  normalizeFolderPath,
  resolveCollisionFileName,
  slugifyFileName,
} from "@/lib/canvas/vfs";
import { db } from "@/lib/db/client";
import {
  chat,
  workspaceArtifact,
  workspaceArtifactVersion,
  workspaceFolder,
  type WorkspaceArtifact,
  type WorkspaceArtifactVersion,
} from "@/lib/db/schema";

export function isArtifactSchemaMissingError(error: unknown): boolean {
  if (!error || typeof error !== "object") {
    return false;
  }
  const err = error as { code?: unknown; message?: unknown; cause?: unknown };
  if (err.code === "42P01" || err.code === "42703") {
    return true;
  }
  const message = typeof err.message === "string" ? err.message : "";
  if (
    /relation "(?:workspace_artifact|workspace_artifact_version|workspace_folder)" does not exist/i.test(
      message,
    ) ||
    /column "(?:folder_path|file_name|starred|tags|workspace_id|is_stale|stale_reason|source_chat_id|source_turn_id|source_tool_call_id|run_id|actor_type|actor_id|content_hash|inputs_hash|schema_version)" does not exist/i.test(
      message,
    )
  ) {
    return true;
  }
  if (err.cause && err.cause !== error) {
    return isArtifactSchemaMissingError(err.cause);
  }
  return false;
}

function toVersionDto(
  row: WorkspaceArtifactVersion,
): WorkspaceArtifactVersionDto {
  return {
    id: row.id,
    artifactId: row.artifactId,
    versionNumber: row.versionNumber,
    author: row.author,
    content: row.content,
    summary: row.summary ?? null,
    sourceChatId: row.sourceChatId ?? null,
    sourceTurnId: row.sourceTurnId ?? null,
    sourceToolCallId: row.sourceToolCallId ?? null,
    runId: row.runId ?? null,
    actorType: row.actorType,
    actorId: row.actorId ?? null,
    contentHash: row.contentHash ?? null,
    inputsHash: row.inputsHash ?? null,
    schemaVersion: row.schemaVersion,
    createdAt: row.createdAt.toISOString(),
  };
}

function toArtifactDto(
  row: WorkspaceArtifact,
  versions: readonly WorkspaceArtifactVersion[],
): WorkspaceArtifactWithVersionsDto {
  return {
    id: row.id,
    chatId: row.chatId ?? null,
    workspaceId: row.workspaceId ?? null,
    userId: row.userId,
    kind: row.kind,
    title: row.title,
    folderPath: row.folderPath ?? "/",
    fileName: row.fileName ?? slugifyFileName(row.title, row.kind),
    starred: Boolean(row.starred),
    tags: Array.isArray(row.tags) ? row.tags : [],
    activeVersionId: row.activeVersionId ?? null,
    isStale: Boolean(row.isStale),
    staleReason: row.staleReason ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    versions: versions.map(toVersionDto),
  };
}

export type ArtifactVersionProvenanceInput = {
  readonly sourceChatId?: string | null;
  readonly sourceTurnId?: string | null;
  readonly sourceToolCallId?: string | null;
  readonly runId?: string | null;
  readonly actorType?: ArtifactActorType;
  readonly actorId?: string | null;
  readonly inputsHash?: string | null;
  readonly schemaVersion?: number;
};

async function assertChatOwned(userId: string, chatId: string): Promise<void> {
  const [owned] = await db
    .select({ id: chat.id })
    .from(chat)
    .where(and(eq(chat.id, chatId), eq(chat.userId, userId)))
    .limit(1);
  if (!owned) {
    throw new Error("Chat not found.");
  }
}

export async function resolveChatIdByEveSession(
  userId: string,
  eveSessionId: string,
): Promise<string | null> {
  const [row] = await db
    .select({ id: chat.id })
    .from(chat)
    .where(
      and(
        eq(chat.userId, userId),
        sql`${chat.eveSession}->>'sessionId' = ${eveSessionId}`,
      ),
    )
    .limit(1);
  return row?.id ?? null;
}

export type ToolSessionLookup = {
  readonly id: string;
  readonly turn?: { readonly metadata?: Readonly<Record<string, unknown>> };
  readonly parent?: {
    readonly sessionId?: string;
    readonly rootSessionId?: string;
    readonly turn?: { readonly metadata?: Readonly<Record<string, unknown>> };
  };
};

/**
 * Resolves the owning workspace `chatId` for a tool invocation, handling
 * Turn 1 (before `chat.eveSession` is persisted) via durable turn metadata and
 * delegated subagent calls via `session.parent`.
 */
export async function resolveToolChatId(
  userId: string,
  session: ToolSessionLookup,
  explicitChatId?: string | null,
): Promise<string | null> {
  const explicit = explicitChatId?.trim();
  if (explicit) {
    return explicit;
  }

  const turnChatId = session.turn?.metadata?.chatId;
  if (typeof turnChatId === "string" && turnChatId.trim().length > 0) {
    return turnChatId.trim();
  }

  const parentTurnChatId = session.parent?.turn?.metadata?.chatId;
  if (
    typeof parentTurnChatId === "string" &&
    parentTurnChatId.trim().length > 0
  ) {
    return parentTurnChatId.trim();
  }

  const direct = await resolveChatIdByEveSession(userId, session.id);
  if (direct) {
    return direct;
  }

  const rootSessionId = session.parent?.rootSessionId;
  if (rootSessionId && rootSessionId !== session.id) {
    const fromRoot = await resolveChatIdByEveSession(userId, rootSessionId);
    if (fromRoot) {
      return fromRoot;
    }
  }

  const parentSessionId = session.parent?.sessionId;
  if (
    parentSessionId &&
    parentSessionId !== session.id &&
    parentSessionId !== rootSessionId
  ) {
    return resolveChatIdByEveSession(userId, parentSessionId);
  }

  return null;
}

export async function listArtifactsByChat(
  userId: string,
  chatId: string,
): Promise<WorkspaceArtifactWithVersionsDto[]> {
  await assertChatOwned(userId, chatId);

  const artifacts = await db
    .select()
    .from(workspaceArtifact)
    .where(
      and(
        eq(workspaceArtifact.chatId, chatId),
        eq(workspaceArtifact.userId, userId),
      ),
    )
    .orderBy(asc(workspaceArtifact.createdAt), asc(workspaceArtifact.id));

  if (artifacts.length === 0) {
    return [];
  }

  const results: WorkspaceArtifactWithVersionsDto[] = [];
  for (const artifact of artifacts) {
    const versions = await db
      .select()
      .from(workspaceArtifactVersion)
      .where(eq(workspaceArtifactVersion.artifactId, artifact.id))
      .orderBy(desc(workspaceArtifactVersion.versionNumber));
    results.push(toArtifactDto(artifact, versions));
  }

  return results;
}

export async function getArtifactWithVersions(
  userId: string,
  artifactId: string,
): Promise<WorkspaceArtifactWithVersionsDto | null> {
  const [artifact] = await db
    .select()
    .from(workspaceArtifact)
    .where(
      and(
        eq(workspaceArtifact.id, artifactId),
        eq(workspaceArtifact.userId, userId),
      ),
    )
    .limit(1);

  if (!artifact) {
    return null;
  }

  const versions = await db
    .select()
    .from(workspaceArtifactVersion)
    .where(eq(workspaceArtifactVersion.artifactId, artifact.id))
    .orderBy(desc(workspaceArtifactVersion.versionNumber));

  return toArtifactDto(artifact, versions);
}

export async function createArtifact(
  userId: string,
  input: {
    readonly chatId?: string | null;
    readonly workspaceId?: string | null;
    readonly kind: WorkspaceArtifactKind;
    readonly title: string;
    readonly content: WorkspaceArtifactContent;
    readonly author?: WorkspaceArtifactAuthor;
    readonly summary?: string | null;
    readonly folderPath?: string;
    readonly fileName?: string;
    readonly starred?: boolean;
    readonly tags?: readonly string[];
    readonly provenance?: ArtifactVersionProvenanceInput;
  },
): Promise<WorkspaceArtifactWithVersionsDto> {
  if (input.chatId) {
    await assertChatOwned(userId, input.chatId);
  }

  if (!isValidArtifactContent(input.content, input.kind)) {
    throw new Error(`Invalid content payload for artifact kind "${input.kind}".`);
  }

  const folderRes = normalizeFolderPath(input.folderPath ?? "/");
  if (!folderRes.ok) {
    throw new Error(folderRes.error);
  }
  const folderPath = folderRes.path;

  if (folderPath !== "/") {
    const ancestors = getAncestorFolderPaths(folderPath);
    for (const ancestor of ancestors) {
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

  const safeTitle = input.title.trim() || "Untitled";
  const desiredFileName = input.fileName?.trim() || slugifyFileName(safeTitle, input.kind);

  const existingInFolder = await db
    .select({ fileName: workspaceArtifact.fileName })
    .from(workspaceArtifact)
    .where(
      and(
        eq(workspaceArtifact.userId, userId),
        eq(workspaceArtifact.folderPath, folderPath),
      ),
    );
  const existingNames = new Set(existingInFolder.map((row) => row.fileName));
  const resolvedFileName = resolveCollisionFileName(desiredFileName, existingNames);

  const artifactId = randomUUID();
  const versionId = randomUUID();
  const author = input.author ?? "user";
  const contentHash = computeContentHash(input.content);

  const [createdArtifact] = await db
    .insert(workspaceArtifact)
    .values({
      id: artifactId,
      chatId: input.chatId ?? null,
      workspaceId: input.workspaceId ?? null,
      userId,
      kind: input.kind,
      title: safeTitle,
      folderPath,
      fileName: resolvedFileName,
      starred: Boolean(input.starred),
      tags: input.tags ? [...input.tags] : [],
      activeVersionId: versionId,
    })
    .returning();

  if (!createdArtifact) {
    throw new Error("Failed to create artifact.");
  }

  const [createdVersion] = await db
    .insert(workspaceArtifactVersion)
    .values({
      id: versionId,
      artifactId,
      versionNumber: 1,
      author,
      content: input.content,
      summary: input.summary?.trim() || "Initial version",
      sourceChatId: input.provenance?.sourceChatId ?? input.chatId ?? null,
      sourceTurnId: input.provenance?.sourceTurnId ?? null,
      sourceToolCallId: input.provenance?.sourceToolCallId ?? null,
      runId: input.provenance?.runId ?? null,
      actorType:
        input.provenance?.actorType ?? (author === "eve" ? "agent" : "human"),
      actorId:
        input.provenance?.actorId ?? (author === "eve" ? "eve" : userId),
      contentHash,
      inputsHash: input.provenance?.inputsHash ?? null,
      schemaVersion: input.provenance?.schemaVersion ?? 1,
    })
    .returning();

  if (!createdVersion) {
    throw new Error("Failed to create initial artifact version.");
  }

  return toArtifactDto(createdArtifact, [createdVersion]);
}

export async function saveWorkingArtifactVersion(
  userId: string,
  input: {
    readonly artifactId: string;
    readonly content: WorkspaceArtifactContent;
    readonly title?: string;
    readonly summary?: string | null;
  },
): Promise<WorkspaceArtifactWithVersionsDto> {
  const [artifact] = await db
    .select()
    .from(workspaceArtifact)
    .where(
      and(
        eq(workspaceArtifact.id, input.artifactId),
        eq(workspaceArtifact.userId, userId),
      ),
    )
    .limit(1);

  if (!artifact) {
    throw new Error("Artifact not found.");
  }

  if (!isValidArtifactContent(input.content, artifact.kind)) {
    throw new Error(
      `Invalid content payload for artifact kind "${artifact.kind}".`,
    );
  }

  const activeVersion = artifact.activeVersionId
    ? (
        await db
          .select()
          .from(workspaceArtifactVersion)
          .where(
            and(
              eq(workspaceArtifactVersion.id, artifact.activeVersionId),
              eq(workspaceArtifactVersion.artifactId, artifact.id),
            ),
          )
          .limit(1)
      )[0] ?? null
    : null;

  let nextActiveVersionId = artifact.activeVersionId;

  const contentHash = computeContentHash(input.content);
  if (activeVersion && activeVersion.author === "user") {
    await db
      .update(workspaceArtifactVersion)
      .set({
        content: input.content,
        contentHash,
        ...(input.summary !== undefined
          ? { summary: input.summary?.trim() || activeVersion.summary }
          : {}),
      })
      .where(eq(workspaceArtifactVersion.id, activeVersion.id));
  } else {
    const [latest] = await db
      .select({ versionNumber: workspaceArtifactVersion.versionNumber })
      .from(workspaceArtifactVersion)
      .where(eq(workspaceArtifactVersion.artifactId, artifact.id))
      .orderBy(desc(workspaceArtifactVersion.versionNumber))
      .limit(1);

    const newVersionId = randomUUID();
    await db.insert(workspaceArtifactVersion).values({
      id: newVersionId,
      artifactId: artifact.id,
      versionNumber: (latest?.versionNumber ?? 0) + 1,
      author: "user",
      content: input.content,
      summary: input.summary?.trim() || "Manual edit",
      sourceChatId: artifact.chatId ?? null,
      actorType: "human",
      actorId: userId,
      contentHash,
    });
    nextActiveVersionId = newVersionId;
  }

  const [updatedArtifact] = await db
    .update(workspaceArtifact)
    .set({
      ...(input.title?.trim() ? { title: input.title.trim() } : {}),
      activeVersionId: nextActiveVersionId,
      updatedAt: new Date(),
    })
    .where(eq(workspaceArtifact.id, artifact.id))
    .returning();

  const versions = await db
    .select()
    .from(workspaceArtifactVersion)
    .where(eq(workspaceArtifactVersion.artifactId, artifact.id))
    .orderBy(desc(workspaceArtifactVersion.versionNumber));

  return toArtifactDto(updatedArtifact ?? artifact, versions);
}

export async function checkpointArtifactVersion(
  userId: string,
  input: {
    readonly artifactId: string;
    readonly content: WorkspaceArtifactContent;
    readonly author: WorkspaceArtifactAuthor;
    readonly title?: string;
    readonly summary?: string | null;
    readonly provenance?: ArtifactVersionProvenanceInput;
  },
): Promise<WorkspaceArtifactWithVersionsDto> {
  const [artifact] = await db
    .select()
    .from(workspaceArtifact)
    .where(
      and(
        eq(workspaceArtifact.id, input.artifactId),
        eq(workspaceArtifact.userId, userId),
      ),
    )
    .limit(1);

  if (!artifact) {
    throw new Error("Artifact not found.");
  }

  if (!isValidArtifactContent(input.content, artifact.kind)) {
    throw new Error(
      `Invalid content payload for artifact kind "${artifact.kind}".`,
    );
  }

  const [latest] = await db
    .select({ versionNumber: workspaceArtifactVersion.versionNumber })
    .from(workspaceArtifactVersion)
    .where(eq(workspaceArtifactVersion.artifactId, artifact.id))
    .orderBy(desc(workspaceArtifactVersion.versionNumber))
    .limit(1);

  const newVersionId = randomUUID();
  const contentHash = computeContentHash(input.content);
  await db.insert(workspaceArtifactVersion).values({
    id: newVersionId,
    artifactId: artifact.id,
    versionNumber: (latest?.versionNumber ?? 0) + 1,
    author: input.author,
    content: input.content,
    summary:
      input.summary?.trim() ||
      (input.author === "eve" ? "Updated by eve" : "Saved checkpoint"),
    sourceChatId: input.provenance?.sourceChatId ?? artifact.chatId ?? null,
    sourceTurnId: input.provenance?.sourceTurnId ?? null,
    sourceToolCallId: input.provenance?.sourceToolCallId ?? null,
    runId: input.provenance?.runId ?? null,
    actorType:
      input.provenance?.actorType ??
      (input.author === "eve" ? "agent" : "human"),
    actorId:
      input.provenance?.actorId ?? (input.author === "eve" ? "eve" : userId),
    contentHash,
    inputsHash: input.provenance?.inputsHash ?? null,
    schemaVersion: input.provenance?.schemaVersion ?? 1,
  });

  const [updatedArtifact] = await db
    .update(workspaceArtifact)
    .set({
      ...(input.title?.trim() ? { title: input.title.trim() } : {}),
      activeVersionId: newVersionId,
      isStale: false,
      staleReason: null,
      updatedAt: new Date(),
    })
    .where(eq(workspaceArtifact.id, artifact.id))
    .returning();

  // Propagate head-level staleness downstream without touching historical versions.
  await propagateStalenessFromArtifact(userId, artifact.id, {
    turnId: input.provenance?.sourceTurnId ?? null,
    actorType:
      input.provenance?.actorType ??
      (input.author === "eve" ? "agent" : "human"),
  });

  // Mark dependent assessment_run_status rows stale without mutating immutable assessment_run rows.
  try {
    const {
      isAssessmentSchemaMissingError,
      markAssessmentsStaleForArtifact,
    } = await import("@/lib/db/assessments");
    await markAssessmentsStaleForArtifact(
      userId,
      artifact.id,
      `Artifact "${artifact.title}" updated to v${(latest?.versionNumber ?? 0) + 1}.`,
    ).catch((err) => {
      if (!isAssessmentSchemaMissingError(err)) {
        console.warn("Failed to mark dependent assessments stale:", err);
      }
    });
  } catch (err) {
    console.warn("Skipped assessment staleness hook:", err);
  }

  const versions = await db
    .select()
    .from(workspaceArtifactVersion)
    .where(eq(workspaceArtifactVersion.artifactId, artifact.id))
    .orderBy(desc(workspaceArtifactVersion.versionNumber));

  return toArtifactDto(updatedArtifact ?? artifact, versions);
}

export async function restoreArtifactVersion(
  userId: string,
  artifactId: string,
  versionId: string,
): Promise<WorkspaceArtifactWithVersionsDto> {
  const [artifact] = await db
    .select()
    .from(workspaceArtifact)
    .where(
      and(
        eq(workspaceArtifact.id, artifactId),
        eq(workspaceArtifact.userId, userId),
      ),
    )
    .limit(1);

  if (!artifact) {
    throw new Error("Artifact not found.");
  }

  const [version] = await db
    .select({ id: workspaceArtifactVersion.id })
    .from(workspaceArtifactVersion)
    .where(
      and(
        eq(workspaceArtifactVersion.id, versionId),
        eq(workspaceArtifactVersion.artifactId, artifact.id),
      ),
    )
    .limit(1);

  if (!version) {
    throw new Error("Artifact version not found.");
  }

  const [updatedArtifact] = await db
    .update(workspaceArtifact)
    .set({
      activeVersionId: versionId,
      updatedAt: new Date(),
    })
    .where(eq(workspaceArtifact.id, artifact.id))
    .returning();

  const versions = await db
    .select()
    .from(workspaceArtifactVersion)
    .where(eq(workspaceArtifactVersion.artifactId, artifact.id))
    .orderBy(desc(workspaceArtifactVersion.versionNumber));

  return toArtifactDto(updatedArtifact ?? artifact, versions);
}

export async function renameArtifact(
  userId: string,
  artifactId: string,
  title: string,
): Promise<WorkspaceArtifactWithVersionsDto> {
  const safeTitle = title.trim();
  if (!safeTitle) {
    throw new Error("Artifact title cannot be empty.");
  }

  const [updated] = await db
    .update(workspaceArtifact)
    .set({
      title: safeTitle,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(workspaceArtifact.id, artifactId),
        eq(workspaceArtifact.userId, userId),
      ),
    )
    .returning();

  if (!updated) {
    throw new Error("Artifact not found.");
  }

  const versions = await db
    .select()
    .from(workspaceArtifactVersion)
    .where(eq(workspaceArtifactVersion.artifactId, artifactId))
    .orderBy(desc(workspaceArtifactVersion.versionNumber));

  return toArtifactDto(updated, versions);
}

export type WorkspaceArtifactSummaryDto = {
  readonly id: string;
  readonly chatId: string | null;
  readonly kind: WorkspaceArtifactKind;
  readonly title: string;
  readonly folderPath: string;
  readonly fileName: string;
  readonly starred: boolean;
  readonly tags: readonly string[];
  readonly updatedAt: string;
  readonly activeVersionNumber: number;
};

export async function listRecentArtifactsByUser(
  userId: string,
  limit = 8,
): Promise<WorkspaceArtifactSummaryDto[]> {
  const safeLimit = Math.min(30, Math.max(1, Math.floor(limit)));
  const rows = await db
    .select({
      id: workspaceArtifact.id,
      chatId: workspaceArtifact.chatId,
      kind: workspaceArtifact.kind,
      title: workspaceArtifact.title,
      folderPath: workspaceArtifact.folderPath,
      fileName: workspaceArtifact.fileName,
      starred: workspaceArtifact.starred,
      tags: workspaceArtifact.tags,
      updatedAt: workspaceArtifact.updatedAt,
      activeVersionId: workspaceArtifact.activeVersionId,
    })
    .from(workspaceArtifact)
    .where(eq(workspaceArtifact.userId, userId))
    .orderBy(desc(workspaceArtifact.updatedAt))
    .limit(safeLimit);

  if (rows.length === 0) {
    return [];
  }

  const summaries: WorkspaceArtifactSummaryDto[] = [];
  for (const row of rows) {
    let activeVersionNumber = 1;
    if (row.activeVersionId) {
      const [ver] = await db
        .select({ versionNumber: workspaceArtifactVersion.versionNumber })
        .from(workspaceArtifactVersion)
        .where(eq(workspaceArtifactVersion.id, row.activeVersionId))
        .limit(1);
      if (ver) {
        activeVersionNumber = ver.versionNumber;
      }
    }
    summaries.push({
      id: row.id,
      chatId: row.chatId ?? null,
      kind: row.kind,
      title: row.title,
      folderPath: row.folderPath ?? "/",
      fileName: row.fileName ?? slugifyFileName(row.title, row.kind),
      starred: Boolean(row.starred),
      tags: Array.isArray(row.tags) ? row.tags : [],
      updatedAt: row.updatedAt.toISOString(),
      activeVersionNumber,
    });
  }

  return summaries;
}

export async function listArtifactsByIds(
  userId: string,
  artifactIds: readonly string[],
): Promise<WorkspaceArtifactSummaryDto[]> {
  const uniqueIds = [...new Set(artifactIds.filter((id) => id.trim().length > 0))];
  if (uniqueIds.length === 0) {
    return [];
  }

  const rows = await db
    .select({
      id: workspaceArtifact.id,
      chatId: workspaceArtifact.chatId,
      kind: workspaceArtifact.kind,
      title: workspaceArtifact.title,
      folderPath: workspaceArtifact.folderPath,
      fileName: workspaceArtifact.fileName,
      starred: workspaceArtifact.starred,
      tags: workspaceArtifact.tags,
      updatedAt: workspaceArtifact.updatedAt,
      activeVersionId: workspaceArtifact.activeVersionId,
    })
    .from(workspaceArtifact)
    .where(
      and(
        eq(workspaceArtifact.userId, userId),
        inArray(workspaceArtifact.id, uniqueIds),
      ),
    );

  if (rows.length === 0) {
    return [];
  }

  const byId = new Map<string, WorkspaceArtifactSummaryDto>();
  for (const row of rows) {
    let activeVersionNumber = 1;
    if (row.activeVersionId) {
      const [ver] = await db
        .select({ versionNumber: workspaceArtifactVersion.versionNumber })
        .from(workspaceArtifactVersion)
        .where(eq(workspaceArtifactVersion.id, row.activeVersionId))
        .limit(1);
      if (ver) {
        activeVersionNumber = ver.versionNumber;
      }
    }
    byId.set(row.id, {
      id: row.id,
      chatId: row.chatId ?? null,
      kind: row.kind,
      title: row.title,
      folderPath: row.folderPath ?? "/",
      fileName: row.fileName ?? slugifyFileName(row.title, row.kind),
      starred: Boolean(row.starred),
      tags: Array.isArray(row.tags) ? row.tags : [],
      updatedAt: row.updatedAt.toISOString(),
      activeVersionNumber,
    });
  }

  return uniqueIds
    .map((id) => byId.get(id))
    .filter((item): item is WorkspaceArtifactSummaryDto => Boolean(item));
}

export async function deleteArtifact(
  userId: string,
  artifactId: string,
): Promise<void> {
  await db
    .delete(workspaceArtifact)
    .where(
      and(
        eq(workspaceArtifact.id, artifactId),
        eq(workspaceArtifact.userId, userId),
      ),
    );
}
