import { defineTool } from "eve/tools";
import { z } from "zod";
import {
  joinVfsPath,
  normalizeFilePath,
  normalizeFolderPath,
  slugifyFileName,
} from "@/lib/canvas/vfs";
import { requireVfsToolUser } from "@/lib/canvas/vfs-tool-helpers";
import { deleteArtifact } from "@/lib/db/artifacts";
import { deleteFolder, getArtifactByPath } from "@/lib/db/vfs";

export default defineTool({
  description:
    "Delete a virtual file from the workspace library, or delete a folder subtree when recursive is true. Refuses to delete the root folder '/'.",
  inputSchema: z.object({
    path: z
      .string()
      .min(1)
      .max(512)
      .describe("POSIX virtual file or folder path to delete."),
    recursive: z
      .boolean()
      .optional()
      .describe("Required to delete a folder and all files inside it."),
  }),
  async execute({ path, recursive }, ctx) {
    const userId = requireVfsToolUser(ctx.session.auth.current?.principalId);
    if (path.trim() === "/") {
      throw new Error("Root folder '/' cannot be deleted.");
    }

    const fileCheck = normalizeFilePath(path);
    if (fileCheck.ok) {
      const existingFile = await getArtifactByPath(userId, fileCheck.fullPath);
      if (existingFile) {
        await deleteArtifact(userId, existingFile.id);
        return {
          deleted: "file" as const,
          artifactId: existingFile.id,
          path: joinVfsPath(
            existingFile.folderPath ?? "/",
            existingFile.fileName ??
              slugifyFileName(existingFile.title, existingFile.kind),
          ),
        };
      }
    }

    const folderCheck = normalizeFolderPath(path);
    if (!folderCheck.ok) {
      throw new Error(folderCheck.error);
    }
    if (folderCheck.path === "/") {
      throw new Error("Root folder '/' cannot be deleted.");
    }
    if (!recursive) {
      throw new Error(
        `No file found at "${path}". Pass recursive: true to delete a folder and its contents.`,
      );
    }

    const result = await deleteFolder(userId, folderCheck.path, "delete-recursive");
    return {
      deleted: "folder" as const,
      path: folderCheck.path,
      deletedFolders: result.deletedFolders,
      affectedArtifacts: result.affectedArtifacts,
    };
  },
});
