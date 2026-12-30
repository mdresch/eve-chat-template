import { defineTool } from "eve/tools";
import { z } from "zod";
import { WORKSPACE_ARTIFACT_KINDS } from "@/lib/canvas/types";
import { requireVfsToolUser } from "@/lib/canvas/vfs-tool-helpers";
import { listVfsTree } from "@/lib/db/vfs";

export default defineTool({
  description:
    "List virtual folders and workspace library artifacts under a POSIX path (defaults to '/'). Supports recursive traversal and filtering by kind, search query, or starred status.",
  inputSchema: z.object({
    path: z
      .string()
      .optional()
      .describe("Virtual folder path to list, e.g. '/' or '/projects/apollo'."),
    recursive: z
      .boolean()
      .optional()
      .describe("When true, include all nested subfolders and files."),
    kind: z
      .enum(WORKSPACE_ARTIFACT_KINDS)
      .optional()
      .describe("Optional artifact kind filter."),
    query: z
      .string()
      .max(200)
      .optional()
      .describe("Optional substring filter matched against title, filename, path, and tags."),
    starred: z
      .boolean()
      .optional()
      .describe("When true, return only starred artifacts."),
  }),
  async execute({ path, recursive, kind, query, starred }, ctx) {
    const userId = requireVfsToolUser(ctx.session.auth.current?.principalId);
    return listVfsTree(userId, {
      folderPath: path ?? "/",
      recursive,
      kind,
      query,
      starred,
    });
  },
});
