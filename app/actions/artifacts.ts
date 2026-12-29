"use server";

import { z } from "zod";
import {
  WORKSPACE_ARTIFACT_KINDS,
  createDefaultArtifactContent,
  isValidArtifactContent,
  type WorkspaceArtifactContent,
} from "@/lib/canvas/types";
import {
  checkpointArtifactVersion,
  createArtifact,
  deleteArtifact,
  renameArtifact,
  restoreArtifactVersion,
  saveWorkingArtifactVersion,
} from "@/lib/db/artifacts";
import { getServerViewer } from "@/lib/session";

const createArtifactInputSchema = z.object({
  chatId: z.string().min(1),
  kind: z.enum(WORKSPACE_ARTIFACT_KINDS),
  title: z.string().trim().min(1).max(160),
  content: z.unknown().optional(),
  summary: z.string().trim().max(300).nullable().optional(),
});

const saveWorkingInputSchema = z.object({
  artifactId: z.string().min(1),
  content: z.unknown(),
  title: z.string().trim().min(1).max(160).optional(),
  summary: z.string().trim().max(300).nullable().optional(),
});

const checkpointInputSchema = z.object({
  artifactId: z.string().min(1),
  content: z.unknown(),
  title: z.string().trim().min(1).max(160).optional(),
  summary: z.string().trim().max(300).nullable().optional(),
});

const restoreInputSchema = z.object({
  artifactId: z.string().min(1),
  versionId: z.string().min(1),
});

const renameInputSchema = z.object({
  artifactId: z.string().min(1),
  title: z.string().trim().min(1).max(160),
});

async function requireViewer() {
  const viewer = await getServerViewer();
  if (!viewer) {
    throw new Error("Sign in to manage workspace artifacts.");
  }
  return viewer;
}

export async function createArtifactAction(
  rawInput: z.input<typeof createArtifactInputSchema>,
) {
  const viewer = await requireViewer();
  const input = createArtifactInputSchema.parse(rawInput);
  const content: WorkspaceArtifactContent =
    input.content !== undefined
      ? (() => {
          if (!isValidArtifactContent(input.content, input.kind)) {
            throw new Error(`Invalid content for artifact kind "${input.kind}".`);
          }
          return input.content;
        })()
      : createDefaultArtifactContent(input.kind, input.title);

  const created = await createArtifact(viewer.id, {
    chatId: input.chatId,
    kind: input.kind,
    title: input.title,
    content,
    author: "user",
    summary: input.summary ?? null,
  });
  return created;
}

export async function saveWorkingArtifactAction(
  rawInput: z.input<typeof saveWorkingInputSchema>,
) {
  const viewer = await requireViewer();
  const input = saveWorkingInputSchema.parse(rawInput);
  if (!isValidArtifactContent(input.content)) {
    throw new Error("Invalid artifact content.");
  }

  return saveWorkingArtifactVersion(viewer.id, {
    artifactId: input.artifactId,
    content: input.content,
    title: input.title,
    summary: input.summary ?? null,
  });
}

export async function checkpointArtifactAction(
  rawInput: z.input<typeof checkpointInputSchema>,
) {
  const viewer = await requireViewer();
  const input = checkpointInputSchema.parse(rawInput);
  if (!isValidArtifactContent(input.content)) {
    throw new Error("Invalid artifact content.");
  }

  return checkpointArtifactVersion(viewer.id, {
    artifactId: input.artifactId,
    content: input.content,
    author: "user",
    title: input.title,
    summary: input.summary ?? null,
  });
}

export async function restoreArtifactVersionAction(
  rawInput: z.input<typeof restoreInputSchema>,
) {
  const viewer = await requireViewer();
  const input = restoreInputSchema.parse(rawInput);
  return restoreArtifactVersion(viewer.id, input.artifactId, input.versionId);
}

export async function renameArtifactAction(
  rawInput: z.input<typeof renameInputSchema>,
) {
  const viewer = await requireViewer();
  const input = renameInputSchema.parse(rawInput);
  return renameArtifact(viewer.id, input.artifactId, input.title);
}

export async function deleteArtifactAction(artifactId: string) {
  const viewer = await requireViewer();
  if (!artifactId.trim()) {
    throw new Error("Artifact ID is required.");
  }
  await deleteArtifact(viewer.id, artifactId);
}
