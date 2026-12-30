import { defineTool } from "eve/tools";
import { z } from "zod";
import { pushBrowserHistory, validateBrowserUrl } from "@/lib/canvas/browser-url";
import {
  checkPausedForUser,
  checkpointBrowserArtifactUpdate,
  ensureBrowserSessionForTool,
  requireBrowserArtifactForTool,
} from "@/lib/canvas/browser-tool-helpers";
import { dispatchRemoteBrowserInput } from "@/lib/canvas/remote-browser-server";
import { fetchSafePageSnapshot } from "@/lib/canvas/snapshot-fetch";

export default defineTool({
  description:
    "Navigate a linked browser canvas artifact to a URL. Uses the active remote sandbox session when available and updates the artifact snapshot. Respects user control handoff.",
  inputSchema: z.object({
    artifactId: z.string().min(1).describe("ID of the browser canvas artifact."),
    url: z.string().min(1).max(2_048).describe("Target https:// (or localhost preview) URL."),
  }),
  async execute({ artifactId, url }, ctx) {
    const { userId, artifact, content } = await requireBrowserArtifactForTool(
      ctx.session.auth.current?.principalId,
      artifactId,
    );
    const paused = checkPausedForUser(userId, artifactId);
    if (paused) return paused;

    const urlCheck = validateBrowserUrl(url, { allowLocalPreview: true });
    if (!urlCheck.ok) {
      throw new Error(urlCheck.error);
    }

    const session = await ensureBrowserSessionForTool({
      userId,
      chatId: artifact.chatId ?? "",
      artifactId,
      content,
      title: artifact.title,
    });

    let screenshotDataUrl = content.snapshot?.screenshotDataUrl;
    let consoleErrors = content.snapshot?.consoleErrors;
    if (session.status === "connected") {
      const dispatched = await dispatchRemoteBrowserInput({
        userId,
        artifactId,
        actor: "eve",
        event: { kind: "navigate", url: urlCheck.url },
      });
      if (dispatched.ok) {
        screenshotDataUrl = dispatched.session.lastFrameDataUrl ?? screenshotDataUrl;
        consoleErrors = dispatched.session.consoleErrors;
      }
    }

    const snapshot = await fetchSafePageSnapshot(urlCheck.url);
    const nextContent = pushBrowserHistory(
      {
        ...content,
        mode: session.status === "connected" ? "remote" : snapshot.ok && snapshot.frameBlocked ? "snapshot" : content.mode,
        sandboxId: session.sandboxId || content.sandboxId,
        snapshot: {
          capturedAt: snapshot.ok ? snapshot.capturedAt : new Date().toISOString(),
          ...(screenshotDataUrl ? { screenshotDataUrl } : {}),
          ...(snapshot.ok
            ? { excerptMarkdown: snapshot.excerptMarkdown }
            : content.snapshot?.excerptMarkdown
              ? { excerptMarkdown: content.snapshot.excerptMarkdown }
              : {}),
          ...(consoleErrors && consoleErrors.length > 0 ? { consoleErrors } : {}),
        },
      },
      snapshot.ok ? snapshot.url : urlCheck.url,
      snapshot.ok ? snapshot.title : undefined,
    );

    const saved = await checkpointBrowserArtifactUpdate({
      userId,
      artifactId,
      content: nextContent,
      summary: `Navigated to ${snapshot.ok ? snapshot.title : urlCheck.url}`,
    });

    return {
      ...saved,
      url: nextContent.url,
      pageTitle: nextContent.title ?? "",
      remoteStatus: session.status,
      excerptPreview: snapshot.ok ? snapshot.excerptMarkdown.slice(0, 600) : undefined,
    };
  },
});
