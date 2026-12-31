import { defineTool } from "eve/tools";
import { z } from "zod";
import { createWorkspaceJob } from "@/lib/db/jobs";
import { ISOLATION_CLASSES } from "@/lib/execution/types";
import { JOB_APPROVAL_GATES } from "@/lib/jobs/types";

export default defineTool({
  description:
    "Create a governed recurring eve schedule with an explicit pre-run contract (budget caps, allowed connections, isolation class, and approval gates).",
  deferred: true,
  inputSchema: z.object({
    title: z.string().min(1).max(160),
    cronExpression: z
      .string()
      .describe("5-field UTC cron expression, e.g. '0 9 * * 1-5'."),
    workspaceId: z.string().optional(),
    allowedConnections: z.array(z.string()).optional(),
    isolationClass: z.enum(ISOLATION_CLASSES).optional(),
    maxTokens: z.number().int().positive().max(5_000_000).optional(),
    maxCostUsd: z.number().positive().max(500).optional(),
    maxIterations: z.number().int().positive().max(200).optional(),
    approvalGates: z.array(z.enum(JOB_APPROVAL_GATES)).optional(),
  }),
  async execute(input, ctx) {
    const userId = ctx.session.auth.current?.principalId;
    if (!userId || userId === "anonymous" || userId === "local-dev") {
      throw new Error("A signed-in user is required to create schedules.");
    }
    const job = await createWorkspaceJob(userId, {
      kind: "schedule",
      title: input.title,
      cronExpression: input.cronExpression,
      workspaceId: input.workspaceId ?? null,
      runContract: {
        workspaceScope: input.workspaceId ?? null,
        allowedConnections: input.allowedConnections ?? [],
        isolationClass: input.isolationClass ?? "untrusted_linux",
        maxTokens: input.maxTokens ?? 50_000,
        maxCostUsd: input.maxCostUsd ?? 2.0,
        maxIterations: input.maxIterations ?? 10,
        approvalGates: input.approvalGates ?? ["external_write", "publish"],
      },
    });
    return { job };
  },
});
