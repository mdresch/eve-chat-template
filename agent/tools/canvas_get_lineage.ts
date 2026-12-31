import { defineTool } from "eve/tools";
import { z } from "zod";
import {
  LINEAGE_NEIGHBORHOOD_DEFAULT_DEPTH,
  LINEAGE_NEIGHBORHOOD_MAX_DEPTH,
} from "@/lib/canvas/lineage";
import { getArtifactLineageGraph } from "@/lib/db/lineage";

export default defineTool({
  description:
    "Inspect the cycle-safe upstream sources, downstream derived artifacts, external publish targets, and disputed edges for a workspace artifact.",
  deferred: true,
  inputSchema: z.object({
    artifactId: z.string().min(1).describe("Target workspace artifact ID."),
    maxDepth: z
      .number()
      .int()
      .min(1)
      .max(LINEAGE_NEIGHBORHOOD_MAX_DEPTH)
      .optional()
      .describe(`Traversal depth (1-${LINEAGE_NEIGHBORHOOD_MAX_DEPTH}, default ${LINEAGE_NEIGHBORHOOD_DEFAULT_DEPTH}).`),
  }),
  annotations: { readOnlyHint: true, idempotentHint: true },
  async execute({ artifactId, maxDepth }, ctx) {
    const userId = ctx.session.auth.current?.principalId;
    if (!userId || userId === "anonymous" || userId === "local-dev") {
      throw new Error("A signed-in user is required to read artifact lineage.");
    }

    return getArtifactLineageGraph(
      userId,
      artifactId,
      maxDepth ?? LINEAGE_NEIGHBORHOOD_DEFAULT_DEPTH,
    );
  },
});
