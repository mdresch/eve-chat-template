import { defineTool } from "eve/tools";
import { z } from "zod";
import { isJobsSchemaMissingError, listWorkspaceJobs } from "@/lib/db/jobs";
import { WORKSPACE_JOB_KINDS, WORKSPACE_JOB_STATUSES } from "@/lib/jobs/types";

export default defineTool({
  description:
    "List governed background jobs and recurring eve schedules for the current user or workspace.",
  deferred: true,
  inputSchema: z.object({
    workspaceId: z.string().optional(),
    status: z.enum(WORKSPACE_JOB_STATUSES).optional(),
    kind: z.enum(WORKSPACE_JOB_KINDS).optional(),
  }),
  annotations: { readOnlyHint: true, idempotentHint: true },
  async execute({ workspaceId, status, kind }, ctx) {
    const userId = ctx.session.auth.current?.principalId;
    if (!userId || userId === "anonymous" || userId === "local-dev") {
      throw new Error("A signed-in user is required to list jobs.");
    }
    try {
      const jobs = await listWorkspaceJobs(userId, {
        workspaceId: workspaceId?.trim() || undefined,
        status,
        kind,
      });
      return { jobs };
    } catch (error) {
      if (isJobsSchemaMissingError(error)) {
        return { jobs: [] };
      }
      throw error;
    }
  },
});
