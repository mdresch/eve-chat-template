import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import {
  isValidArtifactContent,
  type WorkspaceArtifactAuthor,
  type WorkspaceArtifactContent,
  type WorkspaceArtifactKind,
  type WorkspaceArtifactVersionDto,
  type WorkspaceArtifactWithVersionsDto,
} from "@/lib/canvas/types";
import { db } from "@/lib/db/client";
import {
  chat,
  workspaceArtifact,
  workspaceArtifactVersion,
  type WorkspaceArtifact,
  type WorkspaceArtifactVersion,
} from "@/lib/db/schema";

export function isArtifactSchemaMissingError(error: unknown): boolean {
  if (!error || typeof error !== "object") {
    return false;
  }
  const err = error as { code?: unknown; message?: unknown; cause?: unknown };
  if (err.code === "42P01") {
    return true;
  }
  const message = typeof err.message === "string" ? err.message : "";
  if (
    /relation "(?:workspace_artifact|workspace_artifact_version)" does not exist/i.test(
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
    createdAt: row.createdAt.toISOString(),
  };
}

function toArtifactDto(
  row: WorkspaceArtifact,
  versions: readonly WorkspaceArtifactVersion[],
): WorkspaceArtifactWithVersionsDto {
  return {
    id: row.id,
    chatId: row.chatId,
    userId: row.userId,
    kind: row.kind,
    title: row.title,
    activeVersionId: row.activeVersionId ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    versions: versions.map(toVersionDto),
  };
}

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
    readonly chatId: string;
    readonly kind: WorkspaceArtifactKind;
    readonly title: string;
    readonly content: WorkspaceArtifactContent;
    readonly author?: WorkspaceArtifactAuthor;
    readonly summary?: string | null;
  },
): Promise<WorkspaceArtifactWithVersionsDto> {
  await assertChatOwned(userId, input.chatId);

  if (!isValidArtifactContent(input.content, input.kind)) {
    throw new Error(`Invalid content payload for artifact kind "${input.kind}".`);
  }

  const artifactId = randomUUID();
  const versionId = randomUUID();
  const safeTitle = input.title.trim() || "Untitled";

  const [createdArtifact] = await db
    .insert(workspaceArtifact)
    .values({
      id: artifactId,
      chatId: input.chatId,
      userId,
      kind: input.kind,
      title: safeTitle,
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
      author: input.author ?? "user",
      content: input.content,
      summary: input.summary?.trim() || "Initial version",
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

  if (activeVersion && activeVersion.author === "user") {
    await db
      .update(workspaceArtifactVersion)
      .set({
        content: input.content,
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
  await db.insert(workspaceArtifactVersion).values({
    id: newVersionId,
    artifactId: artifact.id,
    versionNumber: (latest?.versionNumber ?? 0) + 1,
    author: input.author,
    content: input.content,
    summary:
      input.summary?.trim() ||
      (input.author === "eve" ? "Updated by eve" : "Saved checkpoint"),
  });

  const [updatedArtifact] = await db
    .update(workspaceArtifact)
    .set({
      ...(input.title?.trim() ? { title: input.title.trim() } : {}),
      activeVersionId: newVersionId,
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
  readonly chatId: string;
  readonly kind: WorkspaceArtifactKind;
  readonly title: string;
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
      chatId: row.chatId,
      kind: row.kind,
      title: row.title,
      updatedAt: row.updatedAt.toISOString(),
      activeVersionNumber,
    });
  }

  return summaries;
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
