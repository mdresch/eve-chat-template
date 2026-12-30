import { defineTool } from "eve/tools";
import { z } from "zod";
import { isSafeMediaSrc } from "@/lib/canvas/media-schema";
import {
  WORKSPACE_ARTIFACT_KINDS,
  createDefaultArtifactContent,
  describeArtifactContentSchema,
  normalizeArtifactContentInput,
  type MediaCanvasContent,
  type WorkspaceArtifactContent,
  type WorkspaceArtifactKind,
} from "@/lib/canvas/types";
import {
  inferArtifactKindFromFileName,
  normalizeFilePath,
  splitExtension,
} from "@/lib/canvas/vfs";
import {
  formatVfsArtifactToolResult,
  requireVfsToolUser,
} from "@/lib/canvas/vfs-tool-helpers";
import {
  checkpointArtifactVersion,
  createArtifact,
  resolveToolChatId,
} from "@/lib/db/artifacts";
import { getArtifactByPath } from "@/lib/db/vfs";

function deriveTitleFromFileName(fileName: string): string {
  const { stem } = splitExtension(fileName);
  const cleaned = stem.replace(/[-_]+/g, " ").trim();
  if (!cleaned) return "Untitled";
  return cleaned.replace(/\b\w/g, (ch) => ch.toUpperCase());
}

export default defineTool({
  description:
    "Write a new workspace library artifact at a POSIX path, or checkpoint a new eve-authored version when overwrite is true and the file already exists. Infers artifact kind from the file extension when omitted.",
  inputSchema: z.object({
    path: z
      .string()
      .min(1)
      .max(512)
      .describe("Target POSIX virtual file path, e.g. '/reports/summary.md'."),
    kind: z
      .enum(WORKSPACE_ARTIFACT_KINDS)
      .optional()
      .describe("Optional artifact kind. Inferred from extension when omitted."),
    title: z
      .string()
      .min(1)
      .max(160)
      .optional()
      .describe("Optional human-readable title. Defaults to a label derived from the file name."),
    markdown: z
      .string()
      .optional()
      .describe("Convenience Markdown body when writing a 'document' artifact."),
    content: z
      .record(z.string(), z.unknown())
      .optional()
      .describe("Full JSON content payload matching the artifact kind schema."),
    summary: z
      .string()
      .max(300)
      .optional()
      .describe("Short summary of what was created or changed in this version."),
    overwrite: z
      .boolean()
      .optional()
      .describe("When true, checkpoint a new version if a file already exists at path."),
    attachToCurrentChat: z
      .boolean()
      .optional()
      .describe("When true and creating a new file, link it to the current chat session."),
  }),
  async execute(
    {
      path,
      kind,
      title,
      markdown,
      content,
      summary,
      overwrite,
      attachToCurrentChat,
    },
    ctx,
  ) {
    const userId = requireVfsToolUser(ctx.session.auth.current?.principalId);
    const dest = normalizeFilePath(path);
    if (!dest.ok) {
      throw new Error(dest.error);
    }

    const existing = await getArtifactByPath(userId, dest.fullPath);
    if (existing && !overwrite) {
      throw new Error(
        `A file already exists at "${dest.fullPath}". Pass overwrite: true to save a new version.`,
      );
    }
    if (existing && kind && existing.kind !== kind) {
      throw new Error(
        `Cannot overwrite "${dest.fullPath}" (${existing.kind}) with a "${kind}" artifact.`,
      );
    }

    const resolvedKind: WorkspaceArtifactKind | null = existing
      ? existing.kind
      : (kind ??
        inferArtifactKindFromFileName(dest.fileName) ??
        (typeof markdown === "string" ? "document" : null));

    if (!resolvedKind) {
      throw new Error(
        `Could not infer artifact kind from "${dest.fileName}". Specify kind explicitly or use a canonical extension (.md, .sheet.json, .slides.json, .board.json, .media.json, .browser.json).`,
      );
    }

    const derivedTitle = title?.trim() || deriveTitleFromFileName(dest.fileName);

    let finalContent: WorkspaceArtifactContent;
    if (content) {
      const normalized = normalizeArtifactContentInput(content, resolvedKind);
      if (!normalized) {
        throw new Error(
          `Invalid content payload for artifact kind "${resolvedKind}". Expected shape: ${describeArtifactContentSchema(resolvedKind)}`,
        );
      }
      if (resolvedKind === "media") {
        const media = normalized as MediaCanvasContent;
        for (const item of media.items) {
          if (!isSafeMediaSrc(item.src)) {
            throw new Error(
              `Media item "${item.title}" has an unsafe or oversized source URL.`,
            );
          }
        }
      }
      finalContent = normalized;
    } else if (resolvedKind === "document" && typeof markdown === "string") {
      finalContent = { kind: "document", markdown };
    } else if (existing && overwrite) {
      throw new Error(
        `Provide "content"${resolvedKind === "document" ? ' or "markdown"' : ""} when overwriting "${dest.fullPath}".`,
      );
    } else {
      finalContent = createDefaultArtifactContent(resolvedKind, derivedTitle);
    }

    if (existing && overwrite) {
      const updated = await checkpointArtifactVersion(userId, {
        artifactId: existing.id,
        content: finalContent,
        author: "eve",
        ...(title?.trim() ? { title: title.trim() } : {}),
        summary: summary?.trim() || `Updated ${dest.fullPath}`,
      });
      return formatVfsArtifactToolResult(updated);
    }

    const chatId = attachToCurrentChat
      ? await resolveToolChatId(userId, ctx.session)
      : null;

    const created = await createArtifact(userId, {
      chatId,
      folderPath: dest.folderPath,
      fileName: dest.fileName,
      kind: resolvedKind,
      title: derivedTitle,
      content: finalContent,
      author: "eve",
      summary: summary?.trim() || `Created ${dest.fullPath}`,
    });
    return formatVfsArtifactToolResult(created);
  },
});
