"use server";

import { z } from "zod";
import {
  WORKSPACE_ARTIFACT_KINDS,
  createDefaultArtifactContent,
} from "@/lib/canvas/types";
import { getCanvasStarterTemplateById } from "@/lib/canvas/starter-templates";
import { createArtifact } from "@/lib/db/artifacts";
import {
  attachLibraryArtifactToChat,
  copyArtifactToPath,
  createFolder,
  deleteFolder,
  moveArtifactToPath,
  renameOrMoveFolder,
  updateArtifactVfsMeta,
} from "@/lib/db/vfs";
import { getServerViewer } from "@/lib/session";

const copyArtifactSchema = z.object({
  sourceArtifactId: z.string().min(1),
  toPath: z.string().min(1).max(512),
  targetChatId: z.string().min(1).nullable().optional(),
  conflict: z.enum(["rename", "overwrite"]).default("rename"),
});

const moveArtifactSchema = z.object({
  artifactId: z.string().min(1),
  toPath: z.string().min(1).max(512),
  conflict: z.enum(["rename", "fail"]).optional(),
});

const folderMoveSchema = z.object({
  fromPath: z.string().min(1).max(512),
  toPath: z.string().min(1).max(512),
});

const folderDeleteSchema = z.object({
  path: z.string().min(1).max(512),
  mode: z.enum(["move-to-root", "delete-recursive"]).default("move-to-root"),
});

const attachSchema = z.object({
  artifactId: z.string().min(1),
  chatId: z.string().min(1),
  mode: z.enum(["move", "copy"]).default("copy"),
});

const metaSchema = z.object({
  artifactId: z.string().min(1),
  starred: z.boolean().optional(),
  tags: z.array(z.string().max(40)).max(20).optional(),
});

const createLibraryArtifactSchema = z.object({
  folderPath: z.string().max(512).default("/"),
  kind: z.enum(WORKSPACE_ARTIFACT_KINDS),
  title: z.string().trim().min(1).max(160),
  templateId: z.string().min(1).max(80).optional(),
});

async function requireViewer() {
  const viewer = await getServerViewer();
  if (!viewer) {
    throw new Error("Sign in to manage your workspace library.");
  }
  return viewer;
}

export async function createFolderAction(path: string) {
  const viewer = await requireViewer();
  const safePath = z.string().min(1).max(512).parse(path);
  return createFolder(viewer.id, safePath);
}

export async function renameOrMoveFolderAction(
  rawInput: z.input<typeof folderMoveSchema>,
) {
  const viewer = await requireViewer();
  const input = folderMoveSchema.parse(rawInput);
  return renameOrMoveFolder(viewer.id, input.fromPath, input.toPath);
}

export async function deleteFolderAction(
  rawInput: z.input<typeof folderDeleteSchema>,
) {
  const viewer = await requireViewer();
  const input = folderDeleteSchema.parse(rawInput);
  return deleteFolder(viewer.id, input.path, input.mode);
}

export async function copyArtifactToPathAction(
  rawInput: z.input<typeof copyArtifactSchema>,
) {
  const viewer = await requireViewer();
  const input = copyArtifactSchema.parse(rawInput);
  return copyArtifactToPath(viewer.id, {
    sourceArtifactId: input.sourceArtifactId,
    toPath: input.toPath,
    targetChatId: input.targetChatId ?? null,
    conflict: input.conflict,
    author: "user",
  });
}

export async function moveArtifactToPathAction(
  rawInput: z.input<typeof moveArtifactSchema>,
) {
  const viewer = await requireViewer();
  const input = moveArtifactSchema.parse(rawInput);
  return moveArtifactToPath(viewer.id, {
    artifactId: input.artifactId,
    toPath: input.toPath,
    conflict: input.conflict,
  });
}

export async function attachLibraryArtifactToChatAction(
  rawInput: z.input<typeof attachSchema>,
) {
  const viewer = await requireViewer();
  const input = attachSchema.parse(rawInput);
  return attachLibraryArtifactToChat(
    viewer.id,
    input.artifactId,
    input.chatId,
    input.mode,
  );
}

export async function updateArtifactVfsMetaAction(
  rawInput: z.input<typeof metaSchema>,
) {
  const viewer = await requireViewer();
  const input = metaSchema.parse(rawInput);
  return updateArtifactVfsMeta(viewer.id, input.artifactId, {
    starred: input.starred,
    tags: input.tags,
  });
}

export async function createLibraryArtifactAction(
  rawInput: z.input<typeof createLibraryArtifactSchema>,
) {
  const viewer = await requireViewer();
  const input = createLibraryArtifactSchema.parse(rawInput);

  if (input.templateId) {
    const template = getCanvasStarterTemplateById(input.templateId);
    if (!template) {
      throw new Error(`Starter template "${input.templateId}" was not found.`);
    }
    if (template.kind !== input.kind) {
      throw new Error(
        `Starter template "${template.label}" is a "${template.kind}", not "${input.kind}".`,
      );
    }
    return createArtifact(viewer.id, {
      chatId: null,
      folderPath: input.folderPath,
      kind: input.kind,
      title: input.title,
      content: template.createContent(),
      author: "user",
      summary: `Created from ${template.label} template`,
    });
  }

  return createArtifact(viewer.id, {
    chatId: null,
    folderPath: input.folderPath,
    kind: input.kind,
    title: input.title,
    content: createDefaultArtifactContent(input.kind, input.title),
    author: "user",
    summary: "Created in Library",
  });
}
