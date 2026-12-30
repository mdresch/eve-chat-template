import { randomUUID } from "node:crypto";
import { and, asc, eq } from "drizzle-orm";
import type {
  WorkspaceArtifactAuthor,
  WorkspaceArtifactKind,
  WorkspaceArtifactWithVersionsDto,
} from "@/lib/canvas/types";
import {
  getAncestorFolderPaths,
  isDescendantFolderPath,
  joinVfsPath,
  normalizeFilePath,
  normalizeFolderPath,
  resolveCollisionFileName,
  rewriteFolderPrefix,
  slugifyFileName,
} from "@/lib/canvas/vfs";
import {
  checkpointArtifactVersion,
  createArtifact,
  getArtifactWithVersions,
  isArtifactSchemaMissingError,
} from "@/lib/db/artifacts";
import { db } from "@/lib/db/client";
import {
  chat,
  workspaceArtifact,
  workspaceArtifactVersion,
  workspaceFolder,
} from "@/lib/db/schema";

export type VfsFolderDto = {
  readonly id: string;
  readonly path: string;
  readonly name: string;
  readonly parentPath: string;
  readonly createdAt: string;
  readonly updatedAt: string;
};

export type VfsFileDto = {
  readonly id: string;
  readonly chatId: string | null;
  readonly kind: WorkspaceArtifactKind;
  readonly title: string;
  readonly folderPath: string;
  readonly fileName: string;
  readonly fullPath: string;
  readonly starred: boolean;
  readonly tags: readonly string[];
  readonly versionNumber: number;
  readonly createdAt: string;
  readonly updatedAt: string;
};

export type VfsTreeResult = {
  readonly rootPath: string;
  readonly folders: readonly VfsFolderDto[];
  readonly files: readonly VfsFileDto[];
};

export function isVfsSchemaMissingError(error: unknown): boolean {
  return isArtifactSchemaMissingError(error);
}

function getFolderNameAndParent(path: string): {
  readonly name: string;
  readonly parentPath: string;
} {
  if (path === "/") {
    return { name: "/", parentPath: "/" };
  }
  const lastSlash = path.lastIndexOf("/");
  return {
    name: path.slice(lastSlash + 1),
    parentPath: lastSlash <= 0 ? "/" : path.slice(0, lastSlash),
  };
}

/**
 * Ensures `folderPath` and all ancestor folders exist (equivalent to `mkdir -p`).
 */
export async function ensureFolderPath(
  userId: string,
  rawFolderPath: string,
): Promise<string> {
  const res = normalizeFolderPath(rawFolderPath);
  if (!res.ok) {
    throw new Error(res.error);
  }
  const ancestors = getAncestorFolderPaths(res.path);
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
  return res.path;
}

export async function createFolder(
  userId: string,
  rawPath: string,
): Promise<VfsFolderDto> {
  const path = await ensureFolderPath(userId, rawPath);
  if (path === "/") {
    const now = new Date().toISOString();
    return { id: "root", path: "/", name: "/", parentPath: "/", createdAt: now, updatedAt: now };
  }

  const [row] = await db
    .select()
    .from(workspaceFolder)
    .where(
      and(eq(workspaceFolder.userId, userId), eq(workspaceFolder.path, path)),
    )
    .limit(1);

  if (!row) {
    throw new Error(`Failed to create folder "${path}".`);
  }

  const { name, parentPath } = getFolderNameAndParent(row.path);
  return {
    id: row.id,
    path: row.path,
    name,
    parentPath,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function listVfsTree(
  userId: string,
  options?: {
    readonly folderPath?: string;
    readonly recursive?: boolean;
    readonly kind?: WorkspaceArtifactKind;
    readonly query?: string;
    readonly starred?: boolean;
  },
): Promise<VfsTreeResult> {
  const rootRes = normalizeFolderPath(options?.folderPath ?? "/");
  if (!rootRes.ok) {
    throw new Error(rootRes.error);
  }
  const rootPath = rootRes.path;
  const recursive = Boolean(options?.recursive);
  const queryLower = options?.query?.trim().toLowerCase() ?? "";

  const [folderRows, artifactRows] = await Promise.all([
    db
      .select()
      .from(workspaceFolder)
      .where(eq(workspaceFolder.userId, userId))
      .orderBy(asc(workspaceFolder.path)),
    db
      .select()
      .from(workspaceArtifact)
      .where(eq(workspaceArtifact.userId, userId))
      .orderBy(asc(workspaceArtifact.folderPath), asc(workspaceArtifact.fileName)),
  ]);

  const folders: VfsFolderDto[] = [];
  for (const row of folderRows) {
    const { name, parentPath } = getFolderNameAndParent(row.path);
    const matchesScope = recursive
      ? rootPath === "/" || isDescendantFolderPath(row.path, rootPath)
      : parentPath === rootPath;
    if (!matchesScope || row.path === rootPath) {
      continue;
    }
    folders.push({
      id: row.id,
      path: row.path,
      name,
      parentPath,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    });
  }

  const files: VfsFileDto[] = [];
  for (const row of artifactRows) {
    const rowFolder = row.folderPath ?? "/";
    const inScope = recursive
      ? rootPath === "/" || isDescendantFolderPath(rowFolder, rootPath)
      : rowFolder === rootPath;
    if (!inScope) continue;
    if (options?.kind && row.kind !== options.kind) continue;
    if (options?.starred && !row.starred) continue;

    const fileName = row.fileName ?? slugifyFileName(row.title, row.kind);
    const fullPath = joinVfsPath(rowFolder, fileName);
    if (queryLower) {
      const tagsText = Array.isArray(row.tags) ? row.tags.join(" ").toLowerCase() : "";
      if (
        !row.title.toLowerCase().includes(queryLower) &&
        !fileName.toLowerCase().includes(queryLower) &&
        !fullPath.toLowerCase().includes(queryLower) &&
        !tagsText.includes(queryLower)
      ) {
        continue;
      }
    }

    let versionNumber = 1;
    if (row.activeVersionId) {
      const [ver] = await db
        .select({ versionNumber: workspaceArtifactVersion.versionNumber })
        .from(workspaceArtifactVersion)
        .where(eq(workspaceArtifactVersion.id, row.activeVersionId))
        .limit(1);
      if (ver) {
        versionNumber = ver.versionNumber;
      }
    }

    files.push({
      id: row.id,
      chatId: row.chatId ?? null,
      kind: row.kind,
      title: row.title,
      folderPath: rowFolder,
      fileName,
      fullPath,
      starred: Boolean(row.starred),
      tags: Array.isArray(row.tags) ? row.tags : [],
      versionNumber,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    });
  }

  return { rootPath, folders, files };
}

export async function renameOrMoveFolder(
  userId: string,
  rawFromPath: string,
  rawToPath: string,
): Promise<{ readonly fromPath: string; readonly toPath: string; readonly movedArtifacts: number }> {
  const fromRes = normalizeFolderPath(rawFromPath);
  const toRes = normalizeFolderPath(rawToPath);
  if (!fromRes.ok) throw new Error(fromRes.error);
  if (!toRes.ok) throw new Error(toRes.error);
  const fromPath = fromRes.path;
  const toPath = toRes.path;

  if (fromPath === "/") {
    throw new Error("Root folder '/' cannot be moved or renamed.");
  }
  if (fromPath === toPath) {
    return { fromPath, toPath, movedArtifacts: 0 };
  }
  if (isDescendantFolderPath(toPath, fromPath)) {
    throw new Error("Cannot move a folder into itself or its descendant.");
  }

  if (toPath !== "/") {
    await ensureFolderPath(userId, toPath);
  }

  const [allFolders, allArtifacts] = await Promise.all([
    db.select().from(workspaceFolder).where(eq(workspaceFolder.userId, userId)),
    db.select().from(workspaceArtifact).where(eq(workspaceArtifact.userId, userId)),
  ]);

  const affectedFolders = allFolders.filter((f) =>
    isDescendantFolderPath(f.path, fromPath),
  );
  const affectedArtifacts = allArtifacts.filter((a) =>
    isDescendantFolderPath(a.folderPath ?? "/", fromPath),
  );

  // Track filenames already occupying each destination folder to prevent unique-index violations.
  const namesByFolder = new Map<string, Set<string>>();
  for (const art of allArtifacts) {
    if (isDescendantFolderPath(art.folderPath ?? "/", fromPath)) continue;
    const key = art.folderPath ?? "/";
    let set = namesByFolder.get(key);
    if (!set) {
      set = new Set();
      namesByFolder.set(key, set);
    }
    set.add(art.fileName);
  }

  const now = new Date();
  for (const art of affectedArtifacts) {
    const nextFolder = rewriteFolderPrefix(art.folderPath ?? "/", fromPath, toPath);
    let set = namesByFolder.get(nextFolder);
    if (!set) {
      set = new Set();
      namesByFolder.set(nextFolder, set);
    }
    const nextName = resolveCollisionFileName(art.fileName, set);
    set.add(nextName);

    await db
      .update(workspaceArtifact)
      .set({ folderPath: nextFolder, fileName: nextName, updatedAt: now })
      .where(
        and(eq(workspaceArtifact.id, art.id), eq(workspaceArtifact.userId, userId)),
      );
  }

  const existingFolderPaths = new Set(allFolders.map((f) => f.path));
  for (const folder of affectedFolders) {
    const nextPath = rewriteFolderPrefix(folder.path, fromPath, toPath);
    if (nextPath === "/" || existingFolderPaths.has(nextPath)) {
      await db
        .delete(workspaceFolder)
        .where(
          and(eq(workspaceFolder.id, folder.id), eq(workspaceFolder.userId, userId)),
        );
    } else {
      await db
        .update(workspaceFolder)
        .set({ path: nextPath, updatedAt: now })
        .where(
          and(eq(workspaceFolder.id, folder.id), eq(workspaceFolder.userId, userId)),
        );
      existingFolderPaths.add(nextPath);
    }
  }

  return { fromPath, toPath, movedArtifacts: affectedArtifacts.length };
}

export async function deleteFolder(
  userId: string,
  rawPath: string,
  mode: "move-to-root" | "delete-recursive" = "move-to-root",
): Promise<{ readonly deletedFolders: number; readonly affectedArtifacts: number }> {
  const pathRes = normalizeFolderPath(rawPath);
  if (!pathRes.ok) throw new Error(pathRes.error);
  const targetPath = pathRes.path;

  if (targetPath === "/") {
    throw new Error("Root folder '/' cannot be deleted.");
  }

  const [allFolders, allArtifacts] = await Promise.all([
    db.select().from(workspaceFolder).where(eq(workspaceFolder.userId, userId)),
    db.select().from(workspaceArtifact).where(eq(workspaceArtifact.userId, userId)),
  ]);

  const targetFolders = allFolders.filter((f) =>
    isDescendantFolderPath(f.path, targetPath),
  );
  const targetArtifacts = allArtifacts.filter((a) =>
    isDescendantFolderPath(a.folderPath ?? "/", targetPath),
  );

  if (mode === "move-to-root") {
    const rootNames = new Set(
      allArtifacts
        .filter((a) => (a.folderPath ?? "/") === "/")
        .map((a) => a.fileName),
    );
    const now = new Date();
    for (const art of targetArtifacts) {
      const safeName = resolveCollisionFileName(art.fileName, rootNames);
      rootNames.add(safeName);
      await db
        .update(workspaceArtifact)
        .set({ folderPath: "/", fileName: safeName, updatedAt: now })
        .where(
          and(eq(workspaceArtifact.id, art.id), eq(workspaceArtifact.userId, userId)),
        );
    }
  } else {
    for (const art of targetArtifacts) {
      await db
        .delete(workspaceArtifact)
        .where(
          and(eq(workspaceArtifact.id, art.id), eq(workspaceArtifact.userId, userId)),
        );
    }
  }

  for (const folder of targetFolders) {
    await db
      .delete(workspaceFolder)
      .where(
        and(eq(workspaceFolder.id, folder.id), eq(workspaceFolder.userId, userId)),
      );
  }

  return {
    deletedFolders: targetFolders.length,
    affectedArtifacts: targetArtifacts.length,
  };
}

export async function getArtifactByPath(
  userId: string,
  rawFullPath: string,
): Promise<WorkspaceArtifactWithVersionsDto | null> {
  const pathRes = normalizeFilePath(rawFullPath);
  if (!pathRes.ok) {
    throw new Error(pathRes.error);
  }

  const [row] = await db
    .select({ id: workspaceArtifact.id })
    .from(workspaceArtifact)
    .where(
      and(
        eq(workspaceArtifact.userId, userId),
        eq(workspaceArtifact.folderPath, pathRes.folderPath),
        eq(workspaceArtifact.fileName, pathRes.fileName),
      ),
    )
    .limit(1);

  if (!row) {
    return null;
  }

  return getArtifactWithVersions(userId, row.id);
}

export async function copyArtifactToPath(
  userId: string,
  input: {
    readonly sourceArtifactId?: string;
    readonly fromPath?: string;
    readonly toPath: string;
    readonly targetChatId?: string | null;
    readonly conflict?: "rename" | "overwrite";
    readonly author?: WorkspaceArtifactAuthor;
    readonly summary?: string | null;
  },
): Promise<WorkspaceArtifactWithVersionsDto> {
  const source = input.sourceArtifactId
    ? await getArtifactWithVersions(userId, input.sourceArtifactId)
    : input.fromPath
      ? await getArtifactByPath(userId, input.fromPath)
      : null;
  if (!source) {
    throw new Error("Source artifact not found.");
  }

  const activeVer =
    source.versions.find((v) => v.id === source.activeVersionId) ??
    source.versions[0];
  if (!activeVer) {
    throw new Error("Source artifact has no active version.");
  }

  const dest = normalizeFilePath(input.toPath);
  if (!dest.ok) {
    throw new Error(dest.error);
  }

  const conflict = input.conflict ?? "rename";
  if (conflict === "overwrite") {
    const existingAtDest = await getArtifactByPath(userId, dest.fullPath);
    if (existingAtDest) {
      if (existingAtDest.kind !== source.kind) {
        throw new Error(
          `Cannot overwrite "${dest.fullPath}" (${existingAtDest.kind}) with a "${source.kind}" artifact.`,
        );
      }
      return checkpointArtifactVersion(userId, {
        artifactId: existingAtDest.id,
        content: activeVer.content,
        author: input.author ?? "user",
        summary:
          input.summary ??
          `Copied from ${joinVfsPath(source.folderPath ?? "/", source.fileName ?? source.title)}`,
      });
    }
  }

  await ensureFolderPath(userId, dest.folderPath);
  return createArtifact(userId, {
    chatId: input.targetChatId ?? null,
    kind: source.kind,
    title: source.title,
    content: activeVer.content,
    author: input.author ?? "user",
    summary:
      input.summary ??
      `Copied from ${joinVfsPath(source.folderPath ?? "/", source.fileName ?? source.title)}`,
    folderPath: dest.folderPath,
    fileName: dest.fileName,
    tags: source.tags,
  });
}

export async function moveArtifactToPath(
  userId: string,
  input: {
    readonly artifactId?: string;
    readonly fromPath?: string;
    readonly toPath: string;
    readonly conflict?: "rename" | "fail";
  },
): Promise<WorkspaceArtifactWithVersionsDto> {
  const source = input.artifactId
    ? await getArtifactWithVersions(userId, input.artifactId)
    : input.fromPath
      ? await getArtifactByPath(userId, input.fromPath)
      : null;
  if (!source) {
    throw new Error("Artifact not found.");
  }

  const dest = normalizeFilePath(input.toPath);
  if (!dest.ok) {
    throw new Error(dest.error);
  }

  const srcFolder = source.folderPath ?? "/";
  const srcName = source.fileName ?? slugifyFileName(source.title, source.kind);
  if (srcFolder === dest.folderPath && srcName === dest.fileName) {
    return source;
  }

  await ensureFolderPath(userId, dest.folderPath);

  const siblings = await db
    .select({ id: workspaceArtifact.id, fileName: workspaceArtifact.fileName })
    .from(workspaceArtifact)
    .where(
      and(
        eq(workspaceArtifact.userId, userId),
        eq(workspaceArtifact.folderPath, dest.folderPath),
      ),
    );
  const siblingNames = new Set(
    siblings.filter((row) => row.id !== source.id).map((row) => row.fileName),
  );

  if (
    input.conflict === "fail" &&
    [...siblingNames].some((n) => n.toLowerCase() === dest.fileName.toLowerCase())
  ) {
    throw new Error(`A file already exists at "${dest.fullPath}".`);
  }

  const nextFileName = resolveCollisionFileName(dest.fileName, siblingNames);

  await db
    .update(workspaceArtifact)
    .set({
      folderPath: dest.folderPath,
      fileName: nextFileName,
      updatedAt: new Date(),
    })
    .where(
      and(eq(workspaceArtifact.id, source.id), eq(workspaceArtifact.userId, userId)),
    );

  const updated = await getArtifactWithVersions(userId, source.id);
  if (!updated) {
    throw new Error("Failed to reload moved artifact.");
  }
  return updated;
}

export async function attachLibraryArtifactToChat(
  userId: string,
  artifactId: string,
  targetChatId: string,
  mode: "move" | "copy",
): Promise<WorkspaceArtifactWithVersionsDto> {
  const [ownedChat] = await db
    .select({ id: chat.id })
    .from(chat)
    .where(and(eq(chat.id, targetChatId), eq(chat.userId, userId)))
    .limit(1);
  if (!ownedChat) {
    throw new Error("Target chat not found.");
  }

  const source = await getArtifactWithVersions(userId, artifactId);
  if (!source) {
    throw new Error("Artifact not found.");
  }

  if (mode === "move") {
    await db
      .update(workspaceArtifact)
      .set({ chatId: targetChatId, updatedAt: new Date() })
      .where(
        and(eq(workspaceArtifact.id, artifactId), eq(workspaceArtifact.userId, userId)),
      );
    const updated = await getArtifactWithVersions(userId, artifactId);
    if (!updated) throw new Error("Failed to reload attached artifact.");
    return updated;
  }

  const destPath = joinVfsPath(
    source.folderPath ?? "/",
    source.fileName ?? slugifyFileName(source.title, source.kind),
  );
  return copyArtifactToPath(userId, {
    sourceArtifactId: artifactId,
    toPath: destPath,
    targetChatId,
    conflict: "rename",
    summary: "Copied from Library into chat",
  });
}

export async function updateArtifactVfsMeta(
  userId: string,
  artifactId: string,
  patch: {
    readonly starred?: boolean;
    readonly tags?: readonly string[];
  },
): Promise<WorkspaceArtifactWithVersionsDto> {
  const cleanTags = patch.tags
    ? [...new Set(patch.tags.map((t) => t.trim()).filter(Boolean))].slice(0, 20)
    : undefined;

  const [updated] = await db
    .update(workspaceArtifact)
    .set({
      ...(patch.starred !== undefined ? { starred: patch.starred } : {}),
      ...(cleanTags !== undefined ? { tags: cleanTags } : {}),
      updatedAt: new Date(),
    })
    .where(
      and(eq(workspaceArtifact.id, artifactId), eq(workspaceArtifact.userId, userId)),
    )
    .returning();

  if (!updated) {
    throw new Error("Artifact not found.");
  }

  const reloaded = await getArtifactWithVersions(userId, updated.id);
  if (!reloaded) {
    throw new Error("Failed to reload artifact.");
  }
  return reloaded;
}
