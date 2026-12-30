import { defineTool } from "eve/tools";
import { z } from "zod";
import {
  joinVfsPath,
  redactArtifactContentForPrompt,
  slugifyFileName,
} from "@/lib/canvas/vfs";
import { requireVfsToolUser } from "@/lib/canvas/vfs-tool-helpers";
import { getArtifactByPath } from "@/lib/db/vfs";

export default defineTool({
  description:
    "Read the active version of a workspace library artifact by POSIX path. Inline base64 media and screenshot blobs are omitted from the returned content to keep prompt context bounded.",
  inputSchema: z.object({
    path: z
      .string()
      .min(1)
      .max(512)
      .describe("POSIX virtual file path to read, e.g. '/projects/apollo/charter.md'."),
  }),
  async execute({ path }, ctx) {
    const userId = requireVfsToolUser(ctx.session.auth.current?.principalId);
    const artifact = await getArtifactByPath(userId, path);
    if (!artifact) {
      throw new Error(`No file found at "${path}".`);
    }

    const activeVersion =
      artifact.versions.find((v) => v.id === artifact.activeVersionId) ??
      artifact.versions[0];
    if (!activeVersion) {
      throw new Error(`Artifact at "${path}" has no active version.`);
    }

    const folderPath = artifact.folderPath ?? "/";
    const fileName =
      artifact.fileName ?? slugifyFileName(artifact.title, artifact.kind);

    return {
      artifactId: artifact.id,
      chatId: artifact.chatId,
      kind: artifact.kind,
      title: artifact.title,
      folderPath,
      fileName,
      fullPath: joinVfsPath(folderPath, fileName),
      starred: Boolean(artifact.starred),
      tags: artifact.tags ?? [],
      versionNumber: activeVersion.versionNumber,
      summary: activeVersion.summary ?? null,
      content: redactArtifactContentForPrompt(activeVersion.content),
      updatedAt: artifact.updatedAt,
    };
  },
});
