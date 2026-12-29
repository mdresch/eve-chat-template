import { defineTool } from "eve/tools";
import { z } from "zod";
import { getArtifactWithVersions } from "@/lib/db/artifacts";

export default defineTool({
  description:
    "Read the active version of a workspace canvas artifact (including the user's latest manual edits) before making changes or answering questions about it.",
  inputSchema: z.object({
    artifactId: z.string().min(1).describe("Target artifact ID."),
  }),
  async execute({ artifactId }, ctx) {
    const userId = ctx.session.auth.current?.principalId;
    if (!userId || userId === "anonymous" || userId === "local-dev") {
      throw new Error("A signed-in user is required to read canvas artifacts.");
    }

    const artifact = await getArtifactWithVersions(userId, artifactId);
    if (!artifact) {
      throw new Error(`Canvas artifact "${artifactId}" was not found.`);
    }

    const active =
      artifact.versions.find((v) => v.id === artifact.activeVersionId) ??
      artifact.versions[0];
    if (!active) {
      throw new Error(`Artifact "${artifactId}" has no versions yet.`);
    }

    return {
      artifactId: artifact.id,
      chatId: artifact.chatId,
      kind: artifact.kind,
      title: artifact.title,
      versionNumber: active.versionNumber,
      author: active.author,
      updatedAt: artifact.updatedAt,
      content: active.content,
    };
  },
});
