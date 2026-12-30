import { defineTool } from "eve/tools";
import { z } from "zod";
import { WORKSPACE_ARTIFACT_KINDS } from "@/lib/canvas/types";
import { copySandboxFileToVfs } from "@/lib/canvas/vfs-sandbox-server";
import {
  formatVfsArtifactToolResult,
  requireVfsToolUser,
} from "@/lib/canvas/vfs-tool-helpers";
import { resolveChatIdByEveSession } from "@/lib/db/artifacts";

export default defineTool({
  description:
    "Read a file generated inside the active Docker or Hyper-V sandbox and save or checkpoint it as an eve-authored artifact in the Postgres workspace library.",
  inputSchema: z.object({
    sandboxPath: z
      .string()
      .min(1)
      .max(512)
      .describe("Source file path inside the active sandbox."),
    toPath: z
      .string()
      .min(1)
      .max(512)
      .describe("Destination POSIX virtual file path in the workspace library."),
    kind: z
      .enum(WORKSPACE_ARTIFACT_KINDS)
      .optional()
      .describe("Optional artifact kind fallback when importing text files with unknown extensions."),
    summary: z
      .string()
      .max(300)
      .optional()
      .describe("Short summary describing this imported artifact or version."),
    overwrite: z
      .boolean()
      .optional()
      .describe("When true, checkpoint a new version if destination exists; otherwise auto-rename."),
  }),
  async execute({ sandboxPath, toPath, kind, summary, overwrite }, ctx) {
    const userId = requireVfsToolUser(ctx.session.auth.current?.principalId);
    const chatId =
      (await resolveChatIdByEveSession(userId, ctx.session.id)) ?? undefined;

    const saved = await copySandboxFileToVfs({
      userId,
      sandboxPath,
      toPath,
      chatId,
      kind,
      conflict: overwrite ? "overwrite" : "rename",
      author: "eve",
      summary,
    });

    return formatVfsArtifactToolResult(saved);
  },
});
