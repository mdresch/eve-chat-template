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
    "Type text into the focused field inside a remote browser canvas session, optionally pressing Enter. Never pass passwords or secrets through chat. Respects user control handoff.",
  inputSchema: z.object({
    artifactId: z.string().min(1).describe("ID of the browser canvas artifact."),
    text: z.string().min(1).max(2_000).describe("Text to type into the active input."),
    selector: z
      .string()
      .max(200)
      .optional()
      .describe("Optional descriptive field label."),
    submit: z.boolean().optional().describe("Press Enter after typing."),
  }),
  async execute({ artifactId, text, selector, submit }, ctx) {
    const { userId, artifact, content } = await requireBrowserArtifactForTool(
      ctx.session.auth.current?.principalId,
      artifactId,
    );
    const paused = checkPausedForUser(userId, artifactId);
    if (paused) return paused;

    const validated = validateRemoteBrowserInput({ kind: "type", text });
    if (!validated.ok) throw new Error(validated.error);

    await ensureBrowserSessionForTool({
      userId,
      chatId: artifact.chatId ?? "",
      artifactId,
      content,
      title: artifact.title,
    });

    let dispatched = await dispatchRemoteBrowserInput({
      userId,
      artifactId,
      actor: "eve",
      event: validated.event,
    });
    if (!dispatched.ok) throw new Error(dispatched.error);

    if (submit) {
      const enterRes = await dispatchRemoteBrowserInput({
        userId,
        artifactId,
        actor: "eve",
        event: { kind: "key", key: "Enter" },
      });
      if (!enterRes.ok) throw new Error(enterRes.error);
      dispatched = enterRes;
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
      summary: `Typed text${selector ? ` into ${selector}` : ""}${submit ? " and submitted" : ""}`,
    });

    return saved;
  },
});
