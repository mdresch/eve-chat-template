import { defineTool } from "eve/tools";
import { z } from "zod";
import {
  WORKSPACE_MEMORY_KIND_VALUES,
  WORKSPACE_MEMORY_STORE_VALUES,
} from "@/lib/chat/workspace-context";
import { resolveToolChatId } from "@/lib/db/artifacts";
import {
  getWorkspaceContextForChat,
  listWorkspaceMemory,
} from "@/lib/db/workspaces";

export default defineTool({
  description:
    "Search or filter durable episodic and semantic memory items inside the active workspace.",
  deferred: true,
  inputSchema: z.object({
    workspaceId: z
      .string()
      .optional()
      .describe("Optional workspace ID. Defaults to the current chat's workspace."),
    store: z.enum(WORKSPACE_MEMORY_STORE_VALUES).optional(),
    kind: z.enum(WORKSPACE_MEMORY_KIND_VALUES).optional(),
    query: z.string().optional().describe("Optional keyword filter over keys and values."),
  }),
  annotations: { readOnlyHint: true, idempotentHint: true },
  async execute({ workspaceId, store, kind, query }, ctx) {
    const userId = ctx.session.auth.current?.principalId;
    if (!userId || userId === "anonymous" || userId === "local-dev") {
      throw new Error("A signed-in user is required to list workspace memory.");
    }

    let targetWorkspaceId = workspaceId?.trim() || null;
    if (!targetWorkspaceId) {
      const resolvedChatId = await resolveToolChatId(userId, ctx.session);
      if (resolvedChatId) {
        const wsContext = await getWorkspaceContextForChat(userId, resolvedChatId);
        targetWorkspaceId = wsContext?.workspace.id ?? null;
      }
    }

    if (!targetWorkspaceId) {
      return { items: [] };
    }

    const items = await listWorkspaceMemory(userId, targetWorkspaceId, {
      store,
      kind,
      query,
    });
    return { items };
  },
});
