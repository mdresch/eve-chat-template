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
  }),
  async execute({ chatId, kind, title, markdown, content, summary }, ctx) {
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

    const created = await createArtifact(userId, {
      chatId: resolvedChatId,
      kind,
      title,
      content: finalContent,
      author: "eve",
      summary: summary ?? `Created ${kind} artifact`,
    });

    return {
      artifactId: created.id,
      chatId: created.chatId,
      kind: created.kind,
      title: created.title,
      versionNumber: created.versions[0]?.versionNumber ?? 1,
      summary: created.versions[0]?.summary ?? summary ?? `Created ${kind} artifact`,
    };
  },
});
