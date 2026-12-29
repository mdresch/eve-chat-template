import { randomUUID } from "node:crypto";
import { getUserSandboxPreference } from "@/lib/db/queries";
import {
  mxcCaptureScreenshot,
  mxcExecCommand,
  resolveDefaultSandboxId,
  resolveMxcConfig,
} from "@/lib/mxc/client";
import { validateBrowserUrl } from "./browser-url";
import {
  captureDockerBrowserFrame,
  dispatchDockerBrowserInput,
  startDockerBrowser,
  stopDockerBrowser,
} from "./docker-browser-driver";
import {
  REMOTE_BROWSER_IDLE_TIMEOUT_MS,
  assertActorHasControl,
  buildGuestBrowserCommand,
  createInitialRemoteSessionState,
  formatSandboxConnectionError,
  isSessionIdleExpired,
  toPublicRemoteSessionState,
  transitionRemoteBrowserControl,
  type RemoteBrowserControl,
  type RemoteBrowserInputEvent,
  type RemoteBrowserPublicState,
  type RemoteBrowserSessionState,
} from "./remote-browser";

type GlobalWithRemoteBrowser = typeof globalThis & {
  __eveRemoteBrowserSessions?: Map<string, RemoteBrowserSessionState>;
  __eveRemoteBrowserRateLimits?: Map<string, number[]>;
};

const g = globalThis as GlobalWithRemoteBrowser;
const sessions =
  g.__eveRemoteBrowserSessions ??
  (g.__eveRemoteBrowserSessions = new Map<string, RemoteBrowserSessionState>());
const rateLimits =
  g.__eveRemoteBrowserRateLimits ??
  (g.__eveRemoteBrowserRateLimits = new Map<string, number[]>());

const MAX_EVENTS_PER_SEC = 20;
const RATE_WINDOW_MS = 1_000;
const MAX_CONSOLE_ERRORS = 50;

function sweepExpiredSessions(): void {
  const now = Date.now();
  for (const [artifactId, session] of sessions.entries()) {
    if (isSessionIdleExpired(session, now, REMOTE_BROWSER_IDLE_TIMEOUT_MS)) {
      if (session.backend === "docker") {
        void stopDockerBrowser(artifactId);
      }
      sessions.delete(artifactId);
      rateLimits.delete(artifactId);
    }
  }
}

export function checkRemoteBrowserRateLimit(
  userId: string,
  artifactId: string,
): boolean {
  const key = `${userId}:${artifactId}`;
  const now = Date.now();
  const timestamps = (rateLimits.get(key) ?? []).filter(
    (ts) => now - ts < RATE_WINDOW_MS,
  );
  if (timestamps.length >= MAX_EVENTS_PER_SEC) {
    rateLimits.set(key, timestamps);
    return false;
  }
  timestamps.push(now);
  rateLimits.set(key, timestamps);
  return true;
}

function appendConsoleError(
  existing: readonly string[],
  errorMessage: string,
): readonly string[] {
  const next = [...existing, errorMessage];
  return next.length > MAX_CONSOLE_ERRORS
    ? next.slice(next.length - MAX_CONSOLE_ERRORS)
    : next;
}

export function getRemoteBrowserSession(
  userId: string,
  artifactId: string,
): RemoteBrowserPublicState | null {
  sweepExpiredSessions();
  const session = sessions.get(artifactId);
  if (!session || session.userId !== userId) {
    return null;
  }
  return toPublicRemoteSessionState(session);
}

export function getRemoteBrowserControl(
  userId: string,
  artifactId: string,
): RemoteBrowserControl {
  sweepExpiredSessions();
  const session = sessions.get(artifactId);
  if (!session || session.userId !== userId) {
    return "eve";
  }
  return session.control;
}

export async function startOrAttachRemoteBrowserSession(params: {
  readonly userId: string;
  readonly chatId: string;
  readonly artifactId: string;
  readonly url?: string;
  readonly title?: string;
  readonly sandboxId?: string;
}): Promise<RemoteBrowserPublicState> {
  sweepExpiredSessions();
  const existing = sessions.get(params.artifactId);
  if (
    existing &&
    existing.userId === params.userId &&
    existing.status !== "closed" &&
    existing.status !== "error"
  ) {
    const refreshed: RemoteBrowserSessionState = {
      ...existing,
      lastActivityAt: Date.now(),
      ...(params.url ? { url: params.url } : {}),
      ...(params.title ? { title: params.title } : {}),
    };
    sessions.set(params.artifactId, refreshed);
    return toPublicRemoteSessionState(refreshed);
  }

  let pref = await getUserSandboxPreference(params.userId).catch(() => null);
  if (!pref) {
    pref = await resolveMxcConfig().catch(() => null);
  }
  const mxcEndpoint = pref?.mcpUrl || pref?.remoteHost || "local Hyper-V";
  const initialSafeUrl =
    params.url && validateBrowserUrl(params.url, { allowLocalPreview: true }).ok
      ? validateBrowserUrl(params.url, { allowLocalPreview: true })
      : null;
  const safeUrl = initialSafeUrl?.ok ? initialSafeUrl.url : undefined;

  let resolvedSandboxId = params.sandboxId?.trim() || "auto";
  if (pref?.activeSandbox !== "docker") {
    try {
      resolvedSandboxId = await resolveDefaultSandboxId(params.sandboxId);
    } catch {
      // Keep "auto" and handle offline fallback below.
    }
  }

  let session = createInitialRemoteSessionState({
    sessionId: randomUUID(),
    userId: params.userId,
    chatId: params.chatId,
    artifactId: params.artifactId,
    sandboxId: pref?.activeSandbox === "docker" ? "docker:pending" : resolvedSandboxId,
    backend: pref?.activeSandbox === "docker" ? "docker" : "hyperv",
    url: safeUrl ?? params.url ?? "",
    title: params.title ?? "",
    status: "connecting",
  });
  sessions.set(params.artifactId, session);

  // If the user explicitly picked Docker, launch local Docker Playwright directly.
  if (pref?.activeSandbox === "docker") {
    try {
      const frame = await startDockerBrowser({
        artifactId: params.artifactId,
        initialUrl: safeUrl,
      });
      session = {
        ...session,
        backend: "docker",
        sandboxId: frame.sandboxId,
        status: session.control === "user" ? "paused_for_user" : "connected",
        url: frame.url || session.url,
        title: frame.title || session.title,
        viewportWidth: frame.width,
        viewportHeight: frame.height,
        lastFrameDataUrl: frame.dataUrl || undefined,
        lastFrameAt: new Date().toISOString(),
        consoleErrors: frame.consoleErrors,
        lastActivityAt: Date.now(),
        error: undefined,
      };
    } catch (error) {
      const dockerDetail = formatSandboxConnectionError(error);
      session = {
        ...session,
        backend: "docker",
        status: "error",
        error: `Docker Playwright sandbox unavailable (${dockerDetail}).`,
        consoleErrors: appendConsoleError(session.consoleErrors, dockerDetail),
        lastActivityAt: Date.now(),
      };
    }
    sessions.set(params.artifactId, session);
    return toPublicRemoteSessionState(session);
  }

  // Otherwise try Hyper-V / MXC first, then fall back to local Docker Playwright.
  let mxcDetail = "";
  try {
    const shot = await mxcCaptureScreenshot(resolvedSandboxId);
    if (safeUrl) {
      await mxcExecCommand(
        buildGuestBrowserCommand({ kind: "navigate", url: safeUrl }, shot.width || 1024, shot.height || 768),
        { sandboxId: shot.sandboxId || resolvedSandboxId },
      ).catch(() => {});
    }
    session = {
      ...session,
      backend: "hyperv",
      sandboxId: shot.sandboxId || resolvedSandboxId,
      status: session.control === "user" ? "paused_for_user" : "connected",
      viewportWidth: shot.width || 1024,
      viewportHeight: shot.height || 768,
      lastFrameDataUrl: shot.dataUrl || undefined,
      lastFrameAt: new Date().toISOString(),
      lastActivityAt: Date.now(),
      error: undefined,
      fallbackNotice: undefined,
    };
    sessions.set(params.artifactId, session);
    return toPublicRemoteSessionState(session);
  } catch (error) {
    mxcDetail = formatSandboxConnectionError(error, mxcEndpoint);
  }

  // Automatic local Docker / Playwright fallback when Hyper-V / MXC is offline.
  try {
    const frame = await startDockerBrowser({
      artifactId: params.artifactId,
      initialUrl: safeUrl,
    });
    session = {
      ...session,
      backend: "docker",
      sandboxId: frame.sandboxId,
      fallbackNotice: `Hyper-V / MXC unreachable (${mxcDetail}) — using local Docker Playwright sandbox.`,
      status: session.control === "user" ? "paused_for_user" : "connected",
      url: frame.url || session.url,
      title: frame.title || session.title,
      viewportWidth: frame.width,
      viewportHeight: frame.height,
      lastFrameDataUrl: frame.dataUrl || undefined,
      lastFrameAt: new Date().toISOString(),
      consoleErrors: frame.consoleErrors,
      lastActivityAt: Date.now(),
      error: undefined,
    };
  } catch (dockerError) {
    const dockerDetail = formatSandboxConnectionError(dockerError);
    session = {
      ...session,
      backend: "hyperv",
      status: "error",
      error: `Hyper-V / MXC unreachable (${mxcDetail}). Local Docker fallback unavailable (${dockerDetail}).`,
      consoleErrors: appendConsoleError(
        appendConsoleError(session.consoleErrors, mxcDetail),
        dockerDetail,
      ),
      lastActivityAt: Date.now(),
    };
  }

  sessions.set(params.artifactId, session);
  return toPublicRemoteSessionState(session);
}

export async function refreshRemoteBrowserFrame(
  userId: string,
  artifactId: string,
): Promise<RemoteBrowserPublicState | null> {
  sweepExpiredSessions();
  const session = sessions.get(artifactId);
  if (!session || session.userId !== userId || session.status === "closed") {
    return null;
  }

  if (session.backend === "docker") {
    try {
      const frame = await captureDockerBrowserFrame(artifactId);
      const updated: RemoteBrowserSessionState = {
        ...session,
        sandboxId: frame.sandboxId,
        status: session.control === "user" ? "paused_for_user" : "connected",
        url: frame.url || session.url,
        title: frame.title || session.title,
        viewportWidth: frame.width,
        viewportHeight: frame.height,
        lastFrameDataUrl: frame.dataUrl || session.lastFrameDataUrl,
        lastFrameAt: new Date().toISOString(),
        consoleErrors: frame.consoleErrors,
        error: undefined,
      };
      sessions.set(artifactId, updated);
      return toPublicRemoteSessionState(updated);
    } catch (error) {
      const message = formatSandboxConnectionError(error);
      const updated: RemoteBrowserSessionState = {
        ...session,
        status: "error",
        error: `Docker Playwright session lost (${message}).`,
        consoleErrors: appendConsoleError(session.consoleErrors, message),
      };
      sessions.set(artifactId, updated);
      return toPublicRemoteSessionState(updated);
    }
  }

  try {
    const shot = await mxcCaptureScreenshot(session.sandboxId);
    const updated: RemoteBrowserSessionState = {
      ...session,
      sandboxId: shot.sandboxId || session.sandboxId,
      status: session.control === "user" ? "paused_for_user" : "connected",
      viewportWidth: shot.width || session.viewportWidth,
      viewportHeight: shot.height || session.viewportHeight,
      lastFrameDataUrl: shot.dataUrl || session.lastFrameDataUrl,
      lastFrameAt: new Date().toISOString(),
      error: undefined,
    };
    sessions.set(artifactId, updated);
    return toPublicRemoteSessionState(updated);
  } catch (error) {
    const message = formatSandboxConnectionError(error, session.sandboxId);
    const updated: RemoteBrowserSessionState = {
      ...session,
      status: "error",
      error: `Hyper-V / MXC unreachable (${message}).`,
      consoleErrors: appendConsoleError(session.consoleErrors, message),
    };
    sessions.set(artifactId, updated);
    return toPublicRemoteSessionState(updated);
  }
}

export function setRemoteBrowserControl(
  userId: string,
  artifactId: string,
  nextControl: RemoteBrowserControl,
): RemoteBrowserPublicState | null {
  sweepExpiredSessions();
  const session = sessions.get(artifactId);
  if (!session || session.userId !== userId) {
    return null;
  }
  const updated = transitionRemoteBrowserControl(session, nextControl);
  sessions.set(artifactId, updated);
  return toPublicRemoteSessionState(updated);
}

export function closeRemoteBrowserSession(
  userId: string,
  artifactId: string,
): boolean {
  const session = sessions.get(artifactId);
  if (!session || session.userId !== userId) {
    return false;
  }
  if (session.backend === "docker") {
    void stopDockerBrowser(artifactId);
  }
  sessions.delete(artifactId);
  rateLimits.delete(`${userId}:${artifactId}`);
  return true;
}

export async function navigateRemoteBrowserSession(
  userId: string,
  artifactId: string,
  rawUrl: string,
): Promise<
  | { readonly ok: true; readonly session: RemoteBrowserPublicState }
  | { readonly ok: false; readonly error: string; readonly status: number }
> {
  const check = validateBrowserUrl(rawUrl, { allowLocalPreview: true });
  if (!check.ok) {
    return { ok: false, error: check.error, status: 400 };
  }

  sweepExpiredSessions();
  const session = sessions.get(artifactId);
  if (!session || session.userId !== userId || session.status === "closed") {
    return {
      ok: false,
      error: "No active remote browser session for this artifact.",
      status: 404,
    };
  }

  if (session.backend === "docker") {
    try {
      const frame = await dispatchDockerBrowserInput(artifactId, {
        kind: "navigate",
        url: check.url,
      });
      const updated: RemoteBrowserSessionState = {
        ...session,
        url: frame.url || check.url,
        title: frame.title || session.title,
        status: session.control === "user" ? "paused_for_user" : "connected",
        lastFrameDataUrl: frame.dataUrl || session.lastFrameDataUrl,
        lastFrameAt: new Date().toISOString(),
        consoleErrors: frame.consoleErrors,
        lastActivityAt: Date.now(),
        error: undefined,
      };
      sessions.set(artifactId, updated);
      return { ok: true, session: toPublicRemoteSessionState(updated) };
    } catch (error) {
      const message = formatSandboxConnectionError(error);
      return { ok: false, error: message, status: 502 };
    }
  }

  try {
    const command = buildGuestBrowserCommand(
      { kind: "navigate", url: check.url },
      session.viewportWidth,
      session.viewportHeight,
    );
    await mxcExecCommand(command, { sandboxId: session.sandboxId });
    const shot = await mxcCaptureScreenshot(session.sandboxId).catch(() => null);
    const updated: RemoteBrowserSessionState = {
      ...session,
      url: check.url,
      status: session.control === "user" ? "paused_for_user" : "connected",
      lastFrameDataUrl: shot?.dataUrl || session.lastFrameDataUrl,
      lastFrameAt: shot?.dataUrl ? new Date().toISOString() : session.lastFrameAt,
      lastActivityAt: Date.now(),
      error: undefined,
    };
    sessions.set(artifactId, updated);
    return { ok: true, session: toPublicRemoteSessionState(updated) };
  } catch (error) {
    const message = formatSandboxConnectionError(error, session.sandboxId);
    return { ok: false, error: message, status: 502 };
  }
}

export async function dispatchRemoteBrowserInput(params: {
  readonly userId: string;
  readonly artifactId: string;
  readonly actor: RemoteBrowserControl;
  readonly event: RemoteBrowserInputEvent;
}): Promise<
  | { readonly ok: true; readonly session: RemoteBrowserPublicState }
  | { readonly ok: false; readonly error: string; readonly status: number }
> {
  sweepExpiredSessions();
  const session = sessions.get(params.artifactId);
  if (!session || session.userId !== params.userId) {
    return {
      ok: false,
      error: "No active remote browser session for this artifact.",
      status: 404,
    };
  }

  const controlCheck = assertActorHasControl(session, params.actor);
  if (!controlCheck.ok) {
    return { ok: false, error: controlCheck.error, status: 409 };
  }

  // Note: deliberately never log event.text (may contain user credentials/MFA).
  if (session.backend === "docker") {
    try {
      const frame = await dispatchDockerBrowserInput(params.artifactId, params.event);
      const updated: RemoteBrowserSessionState = {
        ...session,
        url: frame.url || (params.event.kind === "navigate" ? params.event.url : session.url),
        title: frame.title || session.title,
        status: session.control === "user" ? "paused_for_user" : "connected",
        lastFrameDataUrl: frame.dataUrl || session.lastFrameDataUrl,
        lastFrameAt: new Date().toISOString(),
        consoleErrors: frame.consoleErrors,
        lastActivityAt: Date.now(),
        error: undefined,
      };
      sessions.set(params.artifactId, updated);
      return { ok: true, session: toPublicRemoteSessionState(updated) };
    } catch (error) {
      const message = formatSandboxConnectionError(error);
      const updated: RemoteBrowserSessionState = {
        ...session,
        status: "error",
        error: `Docker Playwright input failed (${message}).`,
        consoleErrors: appendConsoleError(session.consoleErrors, message),
        lastActivityAt: Date.now(),
      };
      sessions.set(params.artifactId, updated);
      return { ok: false, error: message, status: 502 };
    }
  }

  const command = buildGuestBrowserCommand(
    params.event,
    session.viewportWidth,
    session.viewportHeight,
  );

  try {
    const execRes = await mxcExecCommand(command, {
      sandboxId: session.sandboxId,
    });
    let nextErrors = session.consoleErrors;
    if (execRes.exitCode !== 0 && execRes.stderr) {
      nextErrors = appendConsoleError(nextErrors, execRes.stderr.slice(0, 300));
    }

    let nextFrameDataUrl = session.lastFrameDataUrl;
    let nextFrameAt = session.lastFrameAt;
    try {
      const shot = await mxcCaptureScreenshot(session.sandboxId);
      if (shot.dataUrl) {
        nextFrameDataUrl = shot.dataUrl;
        nextFrameAt = new Date().toISOString();
      }
    } catch {
      // Keep prior frame if immediate post-input capture fails.
    }

    const updated: RemoteBrowserSessionState = {
      ...session,
      url: params.event.kind === "navigate" ? params.event.url : session.url,
      status: session.control === "user" ? "paused_for_user" : "connected",
      consoleErrors: nextErrors,
      lastFrameDataUrl: nextFrameDataUrl,
      lastFrameAt: nextFrameAt,
      lastActivityAt: Date.now(),
      error: undefined,
    };
    sessions.set(params.artifactId, updated);
    return { ok: true, session: toPublicRemoteSessionState(updated) };
  } catch (error) {
    const message = formatSandboxConnectionError(error, session.sandboxId);
    const updated: RemoteBrowserSessionState = {
      ...session,
      status: "error",
      error: message,
      consoleErrors: appendConsoleError(session.consoleErrors, message),
      lastActivityAt: Date.now(),
    };
    sessions.set(params.artifactId, updated);
    return { ok: false, error: message, status: 502 };
  }
}
