import { defineTool } from "eve/tools";
import { z } from "zod";
import {
  formatVfsArtifactToolResult,
  requireVfsToolUser,
} from "@/lib/canvas/vfs-tool-helpers";
import { resolveChatIdByEveSession } from "@/lib/db/artifacts";
import { copyArtifactToPath } from "@/lib/db/vfs";

export default defineTool({
  description:
    "Copy a workspace library artifact to a new POSIX path inside Postgres, auto-creating missing parent folders.",
  inputSchema: z.object({
    fromPath: z
      .string()
      .min(1)
      .max(512)
      .describe("Source POSIX virtual file path."),
    toPath: z
      .string()
      .min(1)
      .max(512)
      .describe("Destination POSIX virtual file path."),
    overwrite: z
      .boolean()
      .optional()
      .describe("When true, checkpoint a new version if destination exists; otherwise auto-rename."),
    attachToCurrentChat: z
      .boolean()
      .optional()
      .describe("When true and creating a new copy, link the copy to the current chat session."),
  }),
  async execute({ fromPath, toPath, overwrite, attachToCurrentChat }, ctx) {
    const userId = requireVfsToolUser(ctx.session.auth.current?.principalId);
    const targetChatId = attachToCurrentChat
      ? await resolveChatIdByEveSession(userId, ctx.session.id)
      : null;

    const copied = await copyArtifactToPath(userId, {
      fromPath,
      toPath,
      targetChatId,
      conflict: overwrite ? "overwrite" : "rename",
      author: "eve",
    });

    return formatVfsArtifactToolResult(copied);
  },
});
