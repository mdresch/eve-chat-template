import { defineTool } from "eve/tools";
import { z } from "zod";
import { recordIdempotentExternalPublish } from "@/lib/db/jobs";
import { getWorkspaceById } from "@/lib/db/workspaces";
import { computeDeterministicIdempotencyKey } from "@/lib/jobs/types";
import { invokeGovernedMcpCall } from "@/lib/mcp/gateway";

export default defineTool({
  description:
    "Publish a one-way snapshot of a workspace artifact to an external system through the governed MCP gateway. Requires an approved actionDigest before executing mutating external publishes, and records a published_to lineage edge idempotently.",
  deferred: true,
  inputSchema: z.object({
    artifactId: z.string().min(1),
    versionId: z.string().optional(),
    workspaceId: z.string().optional(),
    targetSystem: z
      .string()
      .describe("Target MCP server/system ID (e.g. notion, github, linear, shortcut)."),
    externalUrl: z.string().describe("Strict https:// destination URL."),
    approvedDigest: z
      .string()
      .optional()
      .describe("Exact actionDigest approved by the user for this publish."),
    note: z.string().optional(),
  }),
  async execute(input, ctx) {
    const userId = ctx.session.auth.current?.principalId;
    if (!userId || userId === "anonymous" || userId === "local-dev") {
      throw new Error("A signed-in user is required to publish artifacts.");
    }

    let allowedConnections: readonly string[] | null = null;
    if (input.workspaceId) {
      const ws = await getWorkspaceById(userId, input.workspaceId).catch(() => null);
      allowedConnections = ws?.allowedConnections ?? null;
    }

    const gatewayOutcome = await invokeGovernedMcpCall(
      {
        tenantId: userId,
        workspaceId: input.workspaceId ?? null,
        actorType: "agent",
        actorId: "eve",
      },
      {
        serverId: input.targetSystem,
        toolName: "publish_snapshot",
        args: {
          artifactId: input.artifactId,
          versionId: input.versionId ?? null,
          externalUrl: input.externalUrl,
        },
        workspaceAllowedConnections: allowedConnections,
        approvedDigest: input.approvedDigest ?? null,
      },
    );

    if (gatewayOutcome.decision.verdict !== "allow") {
      return {
        published: false,
        verdict: gatewayOutcome.decision.verdict,
        requiresApproval: gatewayOutcome.decision.requiresApproval,
        actionDigest: gatewayOutcome.decision.actionDigest,
        reason: gatewayOutcome.decision.reason,
      };
    }

    const idempotencyKey = computeDeterministicIdempotencyKey({
      tenantId: userId,
      jobId: input.artifactId,
      stepKey: "publish_snapshot",
      targetSystem: input.targetSystem,
      actionDigest: gatewayOutcome.decision.actionDigest,
    });

    const res = await recordIdempotentExternalPublish(userId, {
      artifactId: input.artifactId,
      versionId: input.versionId ?? null,
      workspaceId: input.workspaceId ?? null,
      targetSystem: input.targetSystem,
      externalUrl: input.externalUrl,
      idempotencyKey,
      note: input.note ?? null,
    });

    return {
      published: true,
      deduplicated: res.deduplicated,
      publish: res.publish,
      actionDigest: gatewayOutcome.decision.actionDigest,
    };
  },
});
