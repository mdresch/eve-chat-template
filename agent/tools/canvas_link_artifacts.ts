import { defineTool } from "eve/tools";
import { z } from "zod";
import { ARTIFACT_LINEAGE_RELATION_TYPES } from "@/lib/canvas/lineage";
import { createArtifactLink } from "@/lib/db/lineage";

export default defineTool({
  description:
    "Create a typed lineage edge linking two workspace artifacts (e.g., derived_from, cited_by, embedded_in, generated_from_attachment, disputes) or recording an external https:// publish target (published_to).",
  inputSchema: z.object({
    sourceArtifactId: z
      .string()
      .min(1)
      .describe("Upstream source artifact ID (or published artifact ID for published_to)."),
    targetArtifactId: z
      .string()
      .min(1)
      .optional()
      .describe("Downstream internal target artifact ID. Must be omitted when relationType is 'published_to'."),
    relationType: z
      .enum(ARTIFACT_LINEAGE_RELATION_TYPES)
      .describe("Edge type: derived_from, cited_by, embedded_in, generated_from_attachment, published_to, or disputes."),
    externalUrl: z
      .string()
      .optional()
      .describe("Required strict https:// URL when relationType is 'published_to'. Must be omitted for internal relations."),
    externalSystem: z
      .string()
      .optional()
      .describe("Optional external system name (e.g., notion, linear, shortcut, github, m365, azure)."),
    note: z.string().max(500).optional().describe("Short explanation of the relationship."),
  }),
  async execute(
    {
      sourceArtifactId,
      targetArtifactId,
      relationType,
      externalUrl,
      externalSystem,
      note,
    },
    ctx,
  ) {
    const userId = ctx.session.auth.current?.principalId;
    if (!userId || userId === "anonymous" || userId === "local-dev") {
      throw new Error("A signed-in user is required to link artifacts.");
    }

    const edge = await createArtifactLink(userId, {
      sourceArtifactId,
      targetArtifactId: targetArtifactId ?? null,
      relationType,
      externalUrl: externalUrl ?? null,
      externalSystem: externalSystem ?? null,
      turnId: ctx.session.turn.id,
      note: note ?? null,
      createdBy: "agent",
    });

    return edge;
  },
});
