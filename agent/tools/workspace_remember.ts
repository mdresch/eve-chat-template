import { defineTool } from "eve/tools";
import { z } from "zod";
import {
  WORKSPACE_MEMORY_KIND_VALUES,
  WORKSPACE_MEMORY_STORE_VALUES,
} from "@/lib/chat/workspace-context";
import { resolveToolChatId } from "@/lib/db/artifacts";
import {
  getWorkspaceContextForChat,
  upsertWorkspaceMemoryItem,
} from "@/lib/db/workspaces";

export default defineTool({
  description:
    "Store or update a durable episodic or semantic memory item (fact, decision, constraint, glossary, preference, or event) inside the active workspace.",
  inputSchema: z.object({
    workspaceId: z
      .string()
      .optional()
      .describe("Optional workspace ID. Defaults to the workspace linked to the current chat."),
    store: z
      .enum(WORKSPACE_MEMORY_STORE_VALUES)
      .describe("Memory store: 'episodic' (timestamped decisions/events) or 'semantic' (distilled facts/constraints/glossary/preferences)."),
    kind: z
      .enum(WORKSPACE_MEMORY_KIND_VALUES)
      .describe("Category: fact, decision, constraint, glossary, preference, or event."),
    key: z
      .string()
      .min(1)
      .max(120)
      .describe("Stable key used to deduplicate and update this item within the workspace store."),
    value: z
      .string()
      .min(1)
      .max(2_000)
      .describe("Concise memory statement."),
    sourceArtifactId: z
      .string()
      .optional()
      .describe("Optional workspace artifact ID that supports this memory item."),
  }),
  async execute({ workspaceId, store, kind, key, value, sourceArtifactId }, ctx) {
    const userId = ctx.session.auth.current?.principalId;
    if (!userId || userId === "anonymous" || userId === "local-dev") {
      throw new Error("A signed-in user is required to save workspace memory.");
    }

    const resolvedChatId = await resolveToolChatId(userId, ctx.session);
    let targetWorkspaceId = workspaceId?.trim() || null;

    if (!targetWorkspaceId && resolvedChatId) {
      const wsContext = await getWorkspaceContextForChat(userId, resolvedChatId);
      targetWorkspaceId = wsContext?.workspace.id ?? null;
    }

    if (!targetWorkspaceId) {
      throw new Error(
        "No active workspace is linked to this chat. Pass workspaceId explicitly.",
      );
    }

    const item = await upsertWorkspaceMemoryItem(userId, {
      workspaceId: targetWorkspaceId,
      store,
      kind,
      key,
      value,
      sourceChatId: resolvedChatId,
      sourceTurnId: ctx.session.turn.id,
      sourceArtifactId: sourceArtifactId?.trim() || null,
    });

    return {
      id: item.id,
      workspaceId: item.workspaceId,
      store: item.store,
      kind: item.kind,
      key: item.key,
      value: item.value,
      updatedAt: item.updatedAt,
    };
  },
});
