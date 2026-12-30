import { defineTool } from "eve/tools";
import { z } from "zod";
import { normalizeFilePath } from "@/lib/canvas/vfs";
import {
  formatVfsArtifactToolResult,
  requireVfsToolUser,
} from "@/lib/canvas/vfs-tool-helpers";
import {
  getArtifactByPath,
  moveArtifactToPath,
  renameOrMoveFolder,
} from "@/lib/db/vfs";

export default defineTool({
  description:
    "Move or rename a virtual file or folder subtree inside the workspace library.",
  inputSchema: z.object({
    fromPath: z
      .string()
      .min(1)
      .max(512)
      .describe("Existing virtual file or folder path."),
    toPath: z
      .string()
      .min(1)
      .max(512)
      .describe("New virtual file or folder path."),
  }),
  async execute({ fromPath, toPath }, ctx) {
    const userId = requireVfsToolUser(ctx.session.auth.current?.principalId);
    const fileCheck = normalizeFilePath(fromPath);
    if (fileCheck.ok) {
      const existingFile = await getArtifactByPath(userId, fileCheck.fullPath);
      if (existingFile) {
        const moved = await moveArtifactToPath(userId, {
          artifactId: existingFile.id,
          toPath,
          conflict: "fail",
        });
        return formatVfsArtifactToolResult(
          moved,
          `Moved from ${fileCheck.fullPath}`,
        );
      }
    }

    const res = await renameOrMoveFolder(userId, fromPath, toPath);
    return {
      kind: "folder" as const,
      fromPath: res.fromPath,
      toPath: res.toPath,
      movedArtifacts: res.movedArtifacts,
    };
  },
});
