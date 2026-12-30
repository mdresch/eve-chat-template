import { defineTool } from "eve/tools";
import { z } from "zod";
import { requireVfsToolUser } from "@/lib/canvas/vfs-tool-helpers";
import { createFolder } from "@/lib/db/vfs";

export default defineTool({
  description:
    "Create a virtual folder in the workspace library (automatically creating any missing parent folders, like mkdir -p).",
  inputSchema: z.object({
    path: z
      .string()
      .min(1)
      .max(512)
      .describe("POSIX virtual folder path to create, e.g. '/projects/apollo/specs'."),
  }),
  async execute({ path }, ctx) {
    const userId = requireVfsToolUser(ctx.session.auth.current?.principalId);
    return createFolder(userId, path);
  },
});
