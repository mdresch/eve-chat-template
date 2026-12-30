import { defineTool } from "eve/tools";
import { z } from "zod";
import { copyVfsToSandbox } from "@/lib/canvas/vfs-sandbox-server";
import { requireVfsToolUser } from "@/lib/canvas/vfs-tool-helpers";
import { resolveChatIdByEveSession } from "@/lib/db/artifacts";

export default defineTool({
  description:
    "Materialize a virtual file or folder tree from the Postgres workspace library into the active Docker or Hyper-V sandbox directory so scripts and tools can process it.",
  inputSchema: z.object({
    fromPath: z
      .string()
      .min(1)
      .max(512)
      .describe("Source POSIX virtual file or folder path in the workspace library."),
    sandboxPath: z
      .string()
      .max(512)
      .optional()
      .describe("Optional destination path inside the sandbox (defaults to the sandbox workspace root)."),
    recursive: z
      .boolean()
      .optional()
      .describe("When copying a folder, include nested subfolders (defaults to true)."),
  }),
  async execute({ fromPath, sandboxPath, recursive }, ctx) {
    const userId = requireVfsToolUser(ctx.session.auth.current?.principalId);
    const chatId =
      (await resolveChatIdByEveSession(userId, ctx.session.id)) ?? undefined;

    return copyVfsToSandbox({
      userId,
      fromPath,
      sandboxPath,
      chatId,
      recursive,
    });
  },
});
