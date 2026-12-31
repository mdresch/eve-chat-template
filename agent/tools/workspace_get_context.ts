import { defineTool } from "eve/tools";
import { z } from "zod";
import { resolveToolChatId } from "@/lib/db/artifacts";
import {
  getWorkspaceContextForChat,
  getWorkspaceContextForWorkspace,
} from "@/lib/db/workspaces";

export default defineTool({
  description:
    "Load the active workspace context (instructions, pinned artifact paths, and episodic/semantic memory items) for the current chat or a specified workspace ID.",
  inputSchema: z.object({
    workspaceId: z
      .string()
      .optional()
      .describe("Optional workspace ID. Defaults to the workspace linked to the current chat."),
    chatId: z
      .string()
      .optional()
      .describe("Optional chat ID used to resolve the active workspace."),
  }),
  annotations: { readOnlyHint: true, idempotentHint: true },
  async execute({ workspaceId, chatId }, ctx) {
    const userId = ctx.session.auth.current?.principalId;
    if (!userId || userId === "anonymous" || userId === "local-dev") {
      throw new Error("A signed-in user is required to read workspace context.");
    }

    if (workspaceId?.trim()) {
      const context = await getWorkspaceContextForWorkspace(
        userId,
        workspaceId.trim(),
      );
      return context ?? { workspace: null, pinnedArtifacts: [], memory: [] };
    }

    const resolvedChatId = await resolveToolChatId(userId, ctx.session, chatId);
    if (!resolvedChatId) {
      return { workspace: null, pinnedArtifacts: [], memory: [] };
    }

    const context = await getWorkspaceContextForChat(userId, resolvedChatId);
    return context ?? { workspace: null, pinnedArtifacts: [], memory: [] };
  },
});
