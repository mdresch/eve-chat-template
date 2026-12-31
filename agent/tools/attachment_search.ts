import { defineTool } from "eve/tools";
import { z } from "zod";
import { searchWorkspaceChunksHybrid } from "@/lib/db/attachments";
import { getWorkspaceContextForChat } from "@/lib/db/workspaces";
import { resolveToolChatId } from "@/lib/db/artifacts";

export default defineTool({
  description:
    "Search uploaded private workspace/chat attachments using hybrid lexical and structured chunk retrieval, returning provenance-tagged excerpts and retrievalDocIds.",
  inputSchema: z.object({
    query: z.string().min(1).max(400).describe("Search query terms."),
    attachmentIds: z
      .array(z.string().min(1))
      .max(12)
      .optional()
      .describe("Optional attachment IDs from [chat_attachments] to restrict search."),
    workspaceId: z
      .string()
      .optional()
      .describe("Optional workspace ID. Defaults to the current chat's workspace."),
    limit: z
      .number()
      .int()
      .min(1)
      .max(15)
      .optional()
      .describe("Maximum number of ranked excerpts to return (default 8)."),
  }),
  annotations: { readOnlyHint: true, idempotentHint: true },
  async execute({ query, attachmentIds, workspaceId, limit }, ctx) {
    const userId = ctx.session.auth.current?.principalId;
    if (!userId || userId === "anonymous" || userId === "local-dev") {
      throw new Error("A signed-in user is required to search attachments.");
    }

    let resolvedWorkspaceId = workspaceId?.trim() || undefined;
    if (!resolvedWorkspaceId && !attachmentIds?.length) {
      const chatId = await resolveToolChatId(userId, ctx.session);
      if (chatId) {
        const wsContext = await getWorkspaceContextForChat(userId, chatId);
        resolvedWorkspaceId = wsContext?.workspace.id;
      }
    }

    return searchWorkspaceChunksHybrid(userId, {
      query,
      workspaceId: resolvedWorkspaceId,
      attachmentIds,
      limit: limit ?? 8,
    });
  },
});
