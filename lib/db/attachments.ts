import { randomUUID } from "node:crypto";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import {
  cosineSimilarity,
  reciprocalRankFusion,
  type ChunkProvenanceMetadata,
  type ParsedChunk,
} from "@/lib/attachments/chunking";
import type { AttachmentParseStatus } from "@/lib/chat/attachments";
import { createArtifact } from "@/lib/db/artifacts";
import { db } from "@/lib/db/client";
import { createArtifactLink } from "@/lib/db/lineage";
import {
  workspaceAttachment,
  workspaceChunk,
  type WorkspaceAttachment,
} from "@/lib/db/schema";

export type WorkspaceAttachmentDto = {
  readonly id: string;
  readonly userId: string;
  readonly workspaceId: string | null;
  readonly chatId: string | null;
  readonly folderPath: string;
  readonly artifactId: string | null;
  readonly storageProvider: string;
  readonly blobPathname: string;
  readonly filename: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly sha256: string | null;
  readonly parseStatus: AttachmentParseStatus;
  readonly pageOrRowCount: number | null;
  readonly parserName: string | null;
  readonly extractedPreview: string | null;
  readonly errorSummary: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
};

export type HybridChunkSearchHit = {
  readonly chunkId: string;
  readonly attachmentId: string | null;
  readonly artifactId: string | null;
  readonly versionId: string | null;
  readonly ordinal: number;
  readonly content: string;
  readonly structuredData: Readonly<Record<string, unknown>> | null;
  readonly metadata: ChunkProvenanceMetadata;
  readonly score: number;
};

export function isAttachmentSchemaMissingError(error: unknown): boolean {
  if (!error || typeof error !== "object") {
    return false;
  }
  const err = error as { code?: unknown; message?: unknown; cause?: unknown };
  if (err.code === "42P01" || err.code === "42703") {
    return true;
  }
  const message = typeof err.message === "string" ? err.message : "";
  if (
    /relation "(?:workspace_attachment|workspace_chunk)" does not exist/i.test(
      message,
    )
  ) {
    return true;
  }
  if (err.cause && err.cause !== error) {
    return isAttachmentSchemaMissingError(err.cause);
  }
  return false;
}

function toAttachmentDto(row: WorkspaceAttachment): WorkspaceAttachmentDto {
  return {
    id: row.id,
    userId: row.userId,
    workspaceId: row.workspaceId ?? null,
    chatId: row.chatId ?? null,
    folderPath: row.folderPath,
    artifactId: row.artifactId ?? null,
    storageProvider: row.storageProvider,
    blobPathname: row.blobPathname,
    filename: row.filename,
    mimeType: row.mimeType,
    sizeBytes: Number(row.sizeBytes),
    sha256: row.sha256 ?? null,
    parseStatus: row.parseStatus,
    pageOrRowCount: row.pageOrRowCount ?? null,
    parserName: row.parserName ?? null,
    extractedPreview: row.extractedPreview ?? null,
    errorSummary: row.errorSummary ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function createAttachmentRecord(
  userId: string,
  input: {
    readonly workspaceId?: string | null;
    readonly chatId?: string | null;
    readonly folderPath?: string;
    readonly blobPathname: string;
    readonly blobUrl?: string | null;
    readonly filename: string;
    readonly mimeType: string;
    readonly sizeBytes: number;
    readonly sha256?: string | null;
    readonly parseStatus?: AttachmentParseStatus;
    readonly pageOrRowCount?: number | null;
    readonly parserName?: string | null;
    readonly extractedPreview?: string | null;
    readonly errorSummary?: string | null;
  },
): Promise<WorkspaceAttachmentDto> {
  const [created] = await db
    .insert(workspaceAttachment)
    .values({
      id: randomUUID(),
      userId,
      workspaceId: input.workspaceId ?? null,
      chatId: input.chatId ?? null,
      folderPath: input.folderPath ?? "/attachments",
      storageProvider: "vercel-blob",
      blobPathname: input.blobPathname,
      blobUrl: input.blobUrl ?? null,
      filename: input.filename,
      mimeType: input.mimeType,
      sizeBytes: input.sizeBytes,
      sha256: input.sha256 ?? null,
      parseStatus: input.parseStatus ?? "pending",
      pageOrRowCount: input.pageOrRowCount ?? null,
      parserName: input.parserName ?? null,
      extractedPreview: input.extractedPreview ?? null,
      errorSummary: input.errorSummary ?? null,
    })
    .returning();

  if (!created) {
    throw new Error("Failed to create attachment record.");
  }

  return toAttachmentDto(created);
}

export async function getAttachmentById(
  userId: string,
  attachmentId: string,
): Promise<WorkspaceAttachmentDto | null> {
  const [row] = await db
    .select()
    .from(workspaceAttachment)
    .where(
      and(
        eq(workspaceAttachment.id, attachmentId),
        eq(workspaceAttachment.userId, userId),
      ),
    )
    .limit(1);
  return row ? toAttachmentDto(row) : null;
}

export async function listAttachments(
  userId: string,
  opts?: {
    readonly workspaceId?: string;
    readonly chatId?: string;
    readonly limit?: number;
  },
): Promise<WorkspaceAttachmentDto[]> {
  const conditions = [eq(workspaceAttachment.userId, userId)];
  if (opts?.workspaceId) {
    conditions.push(eq(workspaceAttachment.workspaceId, opts.workspaceId));
  }
  if (opts?.chatId) {
    conditions.push(eq(workspaceAttachment.chatId, opts.chatId));
  }
  const rows = await db
    .select()
    .from(workspaceAttachment)
    .where(and(...conditions))
    .orderBy(desc(workspaceAttachment.createdAt))
    .limit(Math.min(Math.max(1, opts?.limit ?? 50), 200));

  return rows.map(toAttachmentDto);
}

export async function replaceAttachmentChunks(
  userId: string,
  attachmentId: string,
  workspaceId: string | null,
  chunks: readonly ParsedChunk[],
): Promise<void> {
  await db
    .delete(workspaceChunk)
    .where(
      and(
        eq(workspaceChunk.userId, userId),
        eq(workspaceChunk.attachmentId, attachmentId),
      ),
    );

  if (chunks.length === 0) {
    return;
  }

  const batchSize = 50;
  for (let i = 0; i < chunks.length; i += batchSize) {
    const batch = chunks.slice(i, i + batchSize);
    await db.insert(workspaceChunk).values(
      batch.map((chunk) => ({
        id: randomUUID(),
        userId,
        workspaceId,
        attachmentId,
        ordinal: chunk.ordinal,
        content: chunk.content,
        tokenCount: chunk.tokenCount,
        structuredData: chunk.structuredData ? { ...chunk.structuredData } : null,
        metadata: chunk.metadata,
      })),
    );
  }
}

/**
 * Hybrid lexical (PostgreSQL GIN `to_tsvector` + `ts_rank_cd`) + optional
 * vector cosine similarity retrieval fused with reciprocal rank fusion (RRF).
 */
export async function searchWorkspaceChunksHybrid(
  userId: string,
  input: {
    readonly query: string;
    readonly workspaceId?: string;
    readonly attachmentIds?: readonly string[];
    readonly queryEmbedding?: readonly number[];
    readonly limit?: number;
  },
): Promise<{
  readonly hits: readonly HybridChunkSearchHit[];
  readonly retrievalDocIds: readonly string[];
}> {
  const query = input.query.trim();
  const limit = Math.min(Math.max(1, input.limit ?? 8), 25);
  if (!query) {
    return { hits: [], retrievalDocIds: [] };
  }

  const filters = [eq(workspaceChunk.userId, userId)];
  if (input.workspaceId) {
    filters.push(eq(workspaceChunk.workspaceId, input.workspaceId));
  }
  if (input.attachmentIds && input.attachmentIds.length > 0) {
    filters.push(inArray(workspaceChunk.attachmentId, [...input.attachmentIds]));
  }

  const lexicalRank = sql<number>`ts_rank_cd(to_tsvector('english', ${workspaceChunk.content}), plainto_tsquery('english', ${query}))`;

  const lexicalRows = await db
    .select({
      id: workspaceChunk.id,
      attachmentId: workspaceChunk.attachmentId,
      artifactId: workspaceChunk.artifactId,
      versionId: workspaceChunk.versionId,
      ordinal: workspaceChunk.ordinal,
      content: workspaceChunk.content,
      structuredData: workspaceChunk.structuredData,
      metadata: workspaceChunk.metadata,
      embedding: workspaceChunk.embedding,
      rank: lexicalRank,
    })
    .from(workspaceChunk)
    .where(
      and(
        ...filters,
        sql`to_tsvector('english', ${workspaceChunk.content}) @@ plainto_tsquery('english', ${query})`,
      ),
    )
    .orderBy(desc(lexicalRank))
    .limit(limit * 3);

  const byId = new Map<string, (typeof lexicalRows)[number]>();
  for (const row of lexicalRows) {
    byId.set(row.id, row);
  }

  const rankings: Array<Array<{ id: string }>> = [
    lexicalRows.map((r) => ({ id: r.id })),
  ];

  if (input.queryEmbedding && input.queryEmbedding.length > 0) {
    const vectorCandidates = await db
      .select({
        id: workspaceChunk.id,
        attachmentId: workspaceChunk.attachmentId,
        artifactId: workspaceChunk.artifactId,
        versionId: workspaceChunk.versionId,
        ordinal: workspaceChunk.ordinal,
        content: workspaceChunk.content,
        structuredData: workspaceChunk.structuredData,
        metadata: workspaceChunk.metadata,
        embedding: workspaceChunk.embedding,
      })
      .from(workspaceChunk)
      .where(and(...filters, sql`${workspaceChunk.embedding} IS NOT NULL`))
      .limit(150);

    const scored = vectorCandidates
      .map((row) => ({
        row,
        sim: row.embedding ? cosineSimilarity(input.queryEmbedding!, row.embedding) : 0,
      }))
      .filter((entry) => entry.sim > 0)
      .sort((a, b) => b.sim - a.sim)
      .slice(0, limit * 3);

    for (const entry of scored) {
      if (!byId.has(entry.row.id)) {
        byId.set(entry.row.id, { ...entry.row, rank: entry.sim });
      }
    }
    rankings.push(scored.map((e) => ({ id: e.row.id })));
  }

  const fusedScores = reciprocalRankFusion(rankings);
  const topIds = [...fusedScores.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit);

  const hits: HybridChunkSearchHit[] = [];
  const docIdSet = new Set<string>();

  for (const [id, score] of topIds) {
    const row = byId.get(id);
    if (!row) continue;
    hits.push({
      chunkId: row.id,
      attachmentId: row.attachmentId ?? null,
      artifactId: row.artifactId ?? null,
      versionId: row.versionId ?? null,
      ordinal: row.ordinal,
      content: row.content,
      structuredData: row.structuredData ?? null,
      metadata: row.metadata,
      score: Number(score.toFixed(6)),
    });
    if (row.attachmentId) docIdSet.add(row.attachmentId);
    if (row.artifactId) docIdSet.add(row.artifactId);
  }

  return { hits, retrievalDocIds: [...docIdSet] };
}

export async function promoteAttachmentToArtifact(
  userId: string,
  attachmentId: string,
): Promise<{
  readonly attachment: WorkspaceAttachmentDto;
  readonly artifactId: string;
}> {
  const att = await getAttachmentById(userId, attachmentId);
  if (!att) {
    throw new Error("Attachment not found.");
  }

  if (att.artifactId) {
    return { attachment: att, artifactId: att.artifactId };
  }

  const chunkRows = await db
    .select({ content: workspaceChunk.content })
    .from(workspaceChunk)
    .where(
      and(
        eq(workspaceChunk.userId, userId),
        eq(workspaceChunk.attachmentId, att.id),
      ),
    )
    .orderBy(workspaceChunk.ordinal)
    .limit(200);

  const markdown =
    chunkRows.length > 0
      ? chunkRows.map((c) => c.content).join("\n\n---\n\n")
      : `# ${att.filename}\n\n${att.extractedPreview ?? "Promoted from private Vercel Blob attachment."}\n`;

  const created = await createArtifact(userId, {
    chatId: att.chatId,
    workspaceId: att.workspaceId,
    kind: "document",
    title: att.filename,
    folderPath: att.folderPath,
    content: { kind: "document", markdown },
    author: "user",
    summary: `Promoted from attachment (${att.storageProvider})`,
  });

  const [updated] = await db
    .update(workspaceAttachment)
    .set({ artifactId: created.id, updatedAt: new Date() })
    .where(
      and(
        eq(workspaceAttachment.id, att.id),
        eq(workspaceAttachment.userId, userId),
      ),
    )
    .returning();

  // Link chunks to the promoted artifact for unified retrieval.
  await db
    .update(workspaceChunk)
    .set({ artifactId: created.id })
    .where(
      and(
        eq(workspaceChunk.userId, userId),
        eq(workspaceChunk.attachmentId, att.id),
      ),
    );

  // Record self-contained generated_from_attachment provenance note when possible.
  await createArtifactLink(userId, {
    sourceArtifactId: created.id,
    targetArtifactId: null,
    relationType: "published_to",
    externalUrl: `https://blob.vercel-storage.com/${encodeURIComponent(att.blobPathname)}`,
    externalSystem: "vercel-blob",
    note: `Promoted from attachment ${att.id}`,
    createdBy: "human",
    workspaceId: att.workspaceId,
  }).catch(() => {
    // Non-fatal if lineage schema isn't migrated yet in a dev environment.
  });

  return {
    attachment: updated ? toAttachmentDto(updated) : { ...att, artifactId: created.id },
    artifactId: created.id,
  };
}
