import { defineTool } from "eve/tools";
import { z } from "zod";
import {
  checkPausedForUser,
  checkpointBrowserArtifactUpdate,
  ensureBrowserSessionForTool,
  requireBrowserArtifactForTool,
} from "@/lib/canvas/browser-tool-helpers";
import { validateRemoteBrowserInput } from "@/lib/canvas/remote-browser";
import { dispatchRemoteBrowserInput } from "@/lib/canvas/remote-browser-server";

export default defineTool({
  description:
    "Click at normalized viewport coordinates (x, y in 0..1) inside a remote browser canvas session. Respects user control handoff.",
  inputSchema: z.object({
    artifactId: z.string().min(1).describe("ID of the browser canvas artifact."),
    x: z.number().min(0).max(1).optional().describe("Normalized horizontal coordinate (0..1)."),
    y: z.number().min(0).max(1).optional().describe("Normalized vertical coordinate (0..1)."),
    selector: z
      .string()
      .max(200)
      .optional()
      .describe("Optional descriptive selector label (coordinate click is used in MXC guest sessions)."),
  }),
  async execute({ artifactId, x, y, selector }, ctx) {
    const { userId, artifact, content } = await requireBrowserArtifactForTool(
      ctx.session.auth.current?.principalId,
      artifactId,
    );
    const paused = checkPausedForUser(userId, artifactId);
    if (paused) return paused;

    if (x === undefined || y === undefined) {
      throw new Error(
        `Provide normalized coordinates x and y (0..1) to click${selector ? ` "${selector}"` : ""}.`,
      );
    }

    const validated = validateRemoteBrowserInput({ kind: "click", x, y });
    if (!validated.ok) throw new Error(validated.error);

    await ensureBrowserSessionForTool({
      userId,
      chatId: artifact.chatId ?? "",
      artifactId,
      content,
      title: artifact.title,
    });

    const dispatched = await dispatchRemoteBrowserInput({
      userId,
      artifactId,
      actor: "eve",
      event: validated.event,
    });
    if (!dispatched.ok) {
      throw new Error(dispatched.error);
    }

    const nextContent = {
      ...content,
      mode: "remote" as const,
      sandboxId: dispatched.session.sandboxId || content.sandboxId,
      snapshot: {
        capturedAt: dispatched.session.lastFrameAt ?? new Date().toISOString(),
        ...(dispatched.session.lastFrameDataUrl
          ? { screenshotDataUrl: dispatched.session.lastFrameDataUrl }
          : content.snapshot?.screenshotDataUrl
            ? { screenshotDataUrl: content.snapshot.screenshotDataUrl }
            : {}),
        ...(content.snapshot?.excerptMarkdown
          ? { excerptMarkdown: content.snapshot.excerptMarkdown }
          : {}),
        consoleErrors: dispatched.session.consoleErrors,
      },
    };

    const saved = await checkpointBrowserArtifactUpdate({
      userId,
      artifactId,
      content: nextContent,
      summary: `Clicked (${x.toFixed(2)}, ${y.toFixed(2)})${selector ? ` on ${selector}` : ""}`,
    });

    return saved;
  },
});
