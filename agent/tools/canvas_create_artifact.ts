import { defineTool } from "eve/tools";
import { z } from "zod";
import {
  WORKSPACE_ARTIFACT_KINDS,
  createDefaultArtifactContent,
  describeArtifactContentSchema,
  normalizeArtifactContentInput,
  type WorkspaceArtifactContent,
} from "@/lib/canvas/types";
import { createArtifact, resolveToolChatId } from "@/lib/db/artifacts";
import { createArtifactLink, resolveUpstreamHashes } from "@/lib/db/lineage";
import { getWorkspaceContextForChat } from "@/lib/db/workspaces";

export default defineTool({
  description:
    "Create a new workspace canvas artifact (document, sheet, slides, board, media, or browser) linked to the current chat so the user can view, edit, and version it beside the conversation. Use this directly for spreadsheets and slide decks — no external connection is required. If content is omitted, starter content is created and can be updated with canvas_update_artifact.",
  inputSchema: z.object({
    chatId: z
      .string()
      .optional()
      .describe(
        "Optional chat ID owning the artifact. Defaults to the current chat session.",
      ),
    kind: z
      .enum(WORKSPACE_ARTIFACT_KINDS)
      .describe("Canvas artifact kind: document, sheet, slides, board, media, or browser."),
    title: z.string().min(1).max(160).describe("Human-readable artifact title."),
    markdown: z
      .string()
      .optional()
      .describe("Convenience Markdown body when kind is 'document'."),
    content: z
      .record(z.string(), z.unknown())
      .optional()
      .describe(
        'Optional JSON content matching the kind schema (omitting creates starter content). Shapes — document: {"kind":"document","markdown":"# ..."}; sheet: {"kind":"sheet","sheets":[{"id":"sheet-1","name":"Sheet 1","columns":[{"key":"A","format":"text"}],"cells":{"A1":{"raw":"Header"}}}]} (also accepts {"headers":[...],"rows":[[...]]}); slides: {"kind":"slides","theme":{"id":"clean-light"},"slides":[{"id":"slide-1","layout":"title","title":"...","blocks":[]}]}; board: {"kind":"board","view":"kanban","columns":[{"id":"todo","title":"To Do"}],"items":[]}.',
      ),
    summary: z
      .string()
      .max(300)
      .optional()
      .describe("Short summary of what was created."),
    workspaceId: z
      .string()
      .optional()
      .describe("Optional workspace ID owning the artifact. Defaults to the current chat's workspace."),
    derivedFromArtifactIds: z
      .array(z.string().min(1))
      .max(20)
      .optional()
      .describe("Optional upstream artifact IDs this artifact was derived from; records inputs_hash and derived_from lineage edges."),
  }),
  async execute(
    {
      chatId,
      kind,
      title,
      markdown,
      content,
      summary,
      workspaceId,
      derivedFromArtifactIds,
    },
    ctx,
  ) {
    const userId = ctx.session.auth.current?.principalId;
    if (!userId || userId === "anonymous" || userId === "local-dev") {
      throw new Error("A signed-in user is required to create canvas artifacts.");
    }

    const resolvedChatId = await resolveToolChatId(userId, ctx.session, chatId);
    if (!resolvedChatId) {
      throw new Error(
        "Could not resolve the active chat for this session. Pass chatId explicitly.",
      );
    }

    let finalContent: WorkspaceArtifactContent;
    if (content) {
      const normalized = normalizeArtifactContentInput(content, kind);
      if (!normalized) {
        throw new Error(
          `Invalid content payload for artifact kind "${kind}". Expected shape: ${describeArtifactContentSchema(kind)}`,
        );
      }
      finalContent = normalized;
    } else if (kind === "document" && typeof markdown === "string") {
      finalContent = { kind: "document", markdown };
    } else {
      finalContent = createDefaultArtifactContent(kind, title);
    }

    let resolvedWorkspaceId = workspaceId?.trim() || null;
    if (!resolvedWorkspaceId) {
      const wsContext = await getWorkspaceContextForChat(userId, resolvedChatId);
      resolvedWorkspaceId = wsContext?.workspace.id ?? null;
    }

    const upstream =
      derivedFromArtifactIds && derivedFromArtifactIds.length > 0
        ? await resolveUpstreamHashes(userId, derivedFromArtifactIds)
        : null;

    const created = await createArtifact(userId, {
      chatId: resolvedChatId,
      workspaceId: resolvedWorkspaceId,
      kind,
      title,
      content: finalContent,
      author: "eve",
      summary: summary ?? `Created ${kind} artifact`,
      provenance: {
        sourceChatId: resolvedChatId,
        sourceTurnId: ctx.session.turn.id,
        sourceToolCallId: ctx.callId,
        runId: ctx.session.id,
        actorType: "agent",
        actorId: "eve",
        inputsHash: upstream?.inputsHash ?? null,
      },
    });

    if (upstream && upstream.resolved.length > 0) {
      const createdVersionId = created.versions[0]?.id ?? null;
      for (const source of upstream.resolved) {
        await createArtifactLink(userId, {
          sourceArtifactId: source.artifactId,
          sourceVersionId: source.versionId,
          targetArtifactId: created.id,
          targetVersionId: createdVersionId,
          relationType: "derived_from",
          turnId: ctx.session.turn.id,
          createdBy: "agent",
          workspaceId: resolvedWorkspaceId,
        });
      }
    }

    return {
      artifactId: created.id,
      chatId: created.chatId,
      workspaceId: created.workspaceId ?? null,
      kind: created.kind,
      title: created.title,
      versionNumber: created.versions[0]?.versionNumber ?? 1,
      contentHash: created.versions[0]?.contentHash ?? null,
      inputsHash: created.versions[0]?.inputsHash ?? null,
      summary: created.versions[0]?.summary ?? summary ?? `Created ${kind} artifact`,
    };
  },
});
