import { defineTool } from "eve/tools";
import { z } from "zod";
import {
  checkPausedForUser,
  checkpointBrowserArtifactUpdate,
  extractMarkdownTables,
  requireBrowserArtifactForTool,
} from "@/lib/canvas/browser-tool-helpers";
import { fetchSafePageSnapshot } from "@/lib/canvas/snapshot-fetch";

export default defineTool({
  description:
    "Extract structured content (markdown, tables, or links) from the current URL of a browser canvas artifact using SSRF-safe server fetching. Respects user control handoff.",
  inputSchema: z.object({
    artifactId: z.string().min(1).describe("ID of the browser canvas artifact."),
    mode: z
      .enum(["markdown", "tables", "links"])
      .describe("Extraction mode: markdown, tables, or links."),
  }),
  async execute({ artifactId, mode }, ctx) {
    const { userId, content } = await requireBrowserArtifactForTool(
      ctx.session.auth.current?.principalId,
      artifactId,
    );
    const paused = checkPausedForUser(userId, artifactId);
    if (paused) return paused;

    if (!content.url) {
      throw new Error("Browser artifact has no URL yet. Navigate to a URL first.");
    }

    const snapshot = await fetchSafePageSnapshot(content.url);
    if (!snapshot.ok) {
      throw new Error(snapshot.error);
    }

    const nextContent = {
      ...content,
      title: snapshot.title || content.title,
      snapshot: {
        capturedAt: snapshot.capturedAt,
        ...(content.snapshot?.screenshotDataUrl
          ? { screenshotDataUrl: content.snapshot.screenshotDataUrl }
          : {}),
        excerptMarkdown: snapshot.excerptMarkdown,
        ...(content.snapshot?.consoleErrors
          ? { consoleErrors: content.snapshot.consoleErrors }
          : {}),
      },
    };

    const saved = await checkpointBrowserArtifactUpdate({
      userId,
      artifactId,
      content: nextContent,
      summary: `Extracted ${mode} from ${snapshot.title || snapshot.url}`,
    });

    if (mode === "links") {
      return { ...saved, url: snapshot.url, mode, links: snapshot.links };
    }
    if (mode === "tables") {
      const tables = extractMarkdownTables(snapshot.excerptMarkdown);
      return {
        ...saved,
        url: snapshot.url,
        mode,
        tables,
        excerptMarkdown: snapshot.excerptMarkdown.slice(0, 4_000),
      };
    }

    return {
      ...saved,
      url: snapshot.url,
      mode,
      excerptMarkdown: snapshot.excerptMarkdown,
    };
  },
});
