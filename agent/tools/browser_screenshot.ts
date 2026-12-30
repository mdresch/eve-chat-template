import { defineTool } from "eve/tools";
import { z } from "zod";
import {
  checkPausedForUser,
  checkpointBrowserArtifactUpdate,
  ensureBrowserSessionForTool,
  requireBrowserArtifactForTool,
} from "@/lib/canvas/browser-tool-helpers";
import { refreshRemoteBrowserFrame } from "@/lib/canvas/remote-browser-server";

export default defineTool({
  description:
    "Capture a fresh screenshot from the remote browser sandbox and save it as a versioned snapshot on the linked browser canvas artifact. Respects user control handoff.",
  inputSchema: z.object({
    artifactId: z.string().min(1).describe("ID of the browser canvas artifact."),
  }),
  async execute({ artifactId }, ctx) {
    const { userId, artifact, content } = await requireBrowserArtifactForTool(
      ctx.session.auth.current?.principalId,
      artifactId,
    );
    const paused = checkPausedForUser(userId, artifactId);
    if (paused) return paused;

    await ensureBrowserSessionForTool({
      userId,
      chatId: artifact.chatId ?? "",
      artifactId,
      content,
      title: artifact.title,
    });

    const refreshed = await refreshRemoteBrowserFrame(userId, artifactId);
    if (!refreshed || !refreshed.lastFrameDataUrl) {
      throw new Error(
        refreshed?.error ??
          "Could not capture a screenshot from the remote sandbox.",
      );
    }

    const nextContent = {
      ...content,
      sandboxId: refreshed.sandboxId || content.sandboxId,
      snapshot: {
        capturedAt: refreshed.lastFrameAt ?? new Date().toISOString(),
        screenshotDataUrl: refreshed.lastFrameDataUrl,
        ...(content.snapshot?.excerptMarkdown
          ? { excerptMarkdown: content.snapshot.excerptMarkdown }
          : {}),
        consoleErrors: refreshed.consoleErrors,
      },
    };

    const saved = await checkpointBrowserArtifactUpdate({
      userId,
      artifactId,
      content: nextContent,
      summary: `Captured screenshot from ${refreshed.sandboxId}`,
    });

    return {
      ...saved,
      sandboxId: refreshed.sandboxId,
      capturedAt: nextContent.snapshot.capturedAt,
    };
  },
});
