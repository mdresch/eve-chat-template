import { execFile } from "node:child_process";
import { promisify } from "node:util";
import {
  buildCdpCommandsForInput,
  buildDockerBrowserRunArgs,
  formatSandboxConnectionError,
  selectDockerBrowserImage,
  type RemoteBrowserInputEvent,
} from "./remote-browser";

const execFileAsync = promisify(execFile);

const MAX_CONSOLE_ERRORS = 50;
const CDP_REQUEST_TIMEOUT_MS = 10_000;
const CDP_READY_TIMEOUT_MS = 15_000;

export type DockerBrowserFrameResult = {
  readonly sandboxId: string;
  readonly containerName: string;
  readonly dataUrl: string;
  readonly width: number;
  readonly height: number;
  readonly url: string;
  readonly title: string;
  readonly consoleErrors: readonly string[];
};

type PendingCdpRequest = {
  readonly resolve: (result: Record<string, unknown>) => void;
  readonly reject: (error: Error) => void;
  readonly timer: ReturnType<typeof setTimeout>;
};

type DockerBrowserHandle = {
  readonly artifactId: string;
  readonly containerName: string;
  readonly image: string;
  readonly cdpPort: number;
  readonly width: number;
  readonly height: number;
  readonly ws: WebSocket;
  readonly pending: Map<number, PendingCdpRequest>;
  nextId: number;
  url: string;
  title: string;
  consoleErrors: string[];
  closed: boolean;
};

type GlobalWithDockerBrowser = typeof globalThis & {
  __eveDockerBrowserHandles?: Map<string, DockerBrowserHandle>;
};

const g = globalThis as GlobalWithDockerBrowser;
const handles =
  g.__eveDockerBrowserHandles ??
  (g.__eveDockerBrowserHandles = new Map<string, DockerBrowserHandle>());

function recordError(handle: DockerBrowserHandle, message: string): void {
  const clean = message.trim().slice(0, 300);
  if (!clean) return;
  handle.consoleErrors.push(clean);
  if (handle.consoleErrors.length > MAX_CONSOLE_ERRORS) {
    handle.consoleErrors = handle.consoleErrors.slice(
      handle.consoleErrors.length - MAX_CONSOLE_ERRORS,
    );
  }
}

function makeContainerName(artifactId: string): string {
  const short = artifactId.replace(/[^a-zA-Z0-9]/g, "").slice(0, 12).toLowerCase();
  return `eve-rb-${short || "session"}`;
}

async function execDocker(args: readonly string[], timeoutMs = 15_000): Promise<string> {
  const { stdout } = await execFileAsync("docker", [...args], {
    timeout: timeoutMs,
    windowsHide: true,
  });
  return stdout.trim();
}

async function sendCdp(
  handle: DockerBrowserHandle,
  method: string,
  params: Readonly<Record<string, unknown>> = {},
): Promise<Record<string, unknown>> {
  if (handle.closed) {
    throw new Error("Docker browser session is closed.");
  }
  const id = handle.nextId++;
  return new Promise<Record<string, unknown>>((resolve, reject) => {
    const timer = setTimeout(() => {
      handle.pending.delete(id);
      reject(new Error(`CDP command "${method}" timed out.`));
    }, CDP_REQUEST_TIMEOUT_MS);

    handle.pending.set(id, { resolve, reject, timer });
    try {
      handle.ws.send(JSON.stringify({ id, method, params }));
    } catch (error) {
      clearTimeout(timer);
      handle.pending.delete(id);
      reject(error instanceof Error ? error : new Error(String(error)));
    }
  });
}

async function waitForCdpTarget(cdpPort: number): Promise<string> {
  const deadline = Date.now() + CDP_READY_TIMEOUT_MS;
  let lastError: unknown = null;

  while (Date.now() < deadline) {
    try {
      const response = await fetch(`http://127.0.0.1:${cdpPort}/json/list`, {
        signal: AbortSignal.timeout(2_000),
      });
      if (response.ok) {
        const targets = (await response.json()) as Array<{
          readonly type?: string;
          readonly webSocketDebuggerUrl?: string;
        }>;
        const page =
          targets.find((t) => t.type === "page" && t.webSocketDebuggerUrl) ??
          targets.find((t) => Boolean(t.webSocketDebuggerUrl));
        if (page?.webSocketDebuggerUrl) {
          return page.webSocketDebuggerUrl;
        }
      }
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 350));
  }

  throw new Error(
    `Chromium CDP endpoint on 127.0.0.1:${cdpPort} did not become ready (${formatSandboxConnectionError(lastError)}).`,
  );
}

async function connectWebSocket(url: string): Promise<WebSocket> {
  return new Promise<WebSocket>((resolve, reject) => {
    const ws = new WebSocket(url);
    const timer = setTimeout(() => {
      try {
        ws.close();
      } catch {
        // ignore
      }
      reject(new Error("Timed out connecting to Chromium CDP WebSocket."));
    }, 5_000);

    const handleOpen = () => {
      clearTimeout(timer);
      ws.removeEventListener("error", handleError);
      resolve(ws);
    };
    const handleError = () => {
      clearTimeout(timer);
      ws.removeEventListener("open", handleOpen);
      reject(new Error("Failed to connect to Chromium CDP WebSocket."));
    };

    ws.addEventListener("open", handleOpen, { once: true });
    ws.addEventListener("error", handleError, { once: true });
  });
}

async function readPageStateAndScreenshot(
  handle: DockerBrowserHandle,
): Promise<DockerBrowserFrameResult> {
  try {
    const evalRes = await sendCdp(handle, "Runtime.evaluate", {
      expression: "({ url: location.href, title: document.title })",
      returnByValue: true,
    });
    const value = (evalRes.result as { value?: { url?: unknown; title?: unknown } } | undefined)
      ?.value;
    if (value && typeof value.url === "string") handle.url = value.url;
    if (value && typeof value.title === "string") handle.title = value.title;
  } catch {
    // Keep last known URL/title if page is mid-navigation.
  }

  const shot = await sendCdp(handle, "Page.captureScreenshot", {
    format: "jpeg",
    quality: 75,
  });
  const base64 = typeof shot.data === "string" ? shot.data : "";
  return {
    sandboxId: `docker:${handle.containerName}`,
    containerName: handle.containerName,
    dataUrl: base64 ? `data:image/jpeg;base64,${base64}` : "",
    width: handle.width,
    height: handle.height,
    url: handle.url,
    title: handle.title,
    consoleErrors: [...handle.consoleErrors],
  };
}

export async function startDockerBrowser(params: {
  readonly artifactId: string;
  readonly initialUrl?: string;
  readonly width?: number;
  readonly height?: number;
}): Promise<DockerBrowserFrameResult> {
  const existing = handles.get(params.artifactId);
  if (existing && !existing.closed) {
    if (params.initialUrl) {
      await sendCdp(existing, "Page.navigate", { url: params.initialUrl }).catch(
        () => {},
      );
      await new Promise((resolve) => setTimeout(resolve, 700));
    }
    return readPageStateAndScreenshot(existing);
  }

  const width = params.width ?? 1024;
  const height = params.height ?? 768;

  try {
    await execDocker(["info", "--format", "{{.ServerVersion}}"], 3_000);
  } catch (error) {
    throw new Error(
      `Docker daemon is not reachable (${formatSandboxConnectionError(error)}). Start Docker Desktop to enable the local Playwright fallback.`,
    );
  }

  let localImages: string[] = [];
  try {
    const raw = await execDocker(["images", "--format", "{{.Repository}}:{{.Tag}}"], 5_000);
    localImages = raw ? raw.split(/\r?\n/) : [];
  } catch {
    // Fall back to default image below.
  }

  const image = selectDockerBrowserImage(
    localImages,
    process.env.EVE_REMOTE_BROWSER_DOCKER_IMAGE,
  );
  const containerName = makeContainerName(params.artifactId);

  // Clean up any stale container with the same name.
  await execDocker(["rm", "-f", containerName], 5_000).catch(() => {});

  const runArgs = buildDockerBrowserRunArgs({
    containerName,
    image,
    width,
    height,
  });

  try {
    await execDocker(runArgs, 90_000);
  } catch (error) {
    throw new Error(
      `Failed to launch Docker browser container (${image}): ${formatSandboxConnectionError(error)}`,
    );
  }

  let ws: WebSocket | null = null;
  try {
    const portOutput = await execDocker(["port", containerName, "9222/tcp"], 5_000);
    const portMatch = portOutput.match(/:(\d+)\s*$/m);
    if (!portMatch?.[1]) {
      throw new Error(`Could not resolve mapped CDP port from "${portOutput}".`);
    }
    const cdpPort = Number.parseInt(portMatch[1], 10);
    const wsUrl = await waitForCdpTarget(cdpPort);
    ws = await connectWebSocket(wsUrl);

    const handle: DockerBrowserHandle = {
      artifactId: params.artifactId,
      containerName,
      image,
      cdpPort,
      width,
      height,
      ws,
      pending: new Map(),
      nextId: 1,
      url: params.initialUrl ?? "about:blank",
      title: "",
      consoleErrors: [],
      closed: false,
    };

    ws.addEventListener("message", (event) => {
      try {
        const text =
          typeof event.data === "string" ? event.data : String(event.data);
        const msg = JSON.parse(text) as {
          id?: number;
          result?: Record<string, unknown>;
          error?: { message?: string };
          method?: string;
          params?: Record<string, unknown>;
        };
        if (typeof msg.id === "number") {
          const pending = handle.pending.get(msg.id);
          if (!pending) return;
          clearTimeout(pending.timer);
          handle.pending.delete(msg.id);
          if (msg.error) {
            pending.reject(new Error(msg.error.message ?? "CDP error"));
          } else {
            pending.resolve(msg.result ?? {});
          }
          return;
        }
        if (msg.method === "Runtime.consoleAPICalled" && msg.params?.type === "error") {
          const args = Array.isArray(msg.params.args) ? msg.params.args : [];
          const summary = args
            .map((arg) => {
              const obj = arg as { value?: unknown; description?: unknown };
              return typeof obj.value === "string"
                ? obj.value
                : typeof obj.description === "string"
                  ? obj.description
                  : "";
            })
            .filter(Boolean)
            .join(" ");
          if (summary) recordError(handle, summary);
        } else if (msg.method === "Runtime.exceptionThrown") {
          const details = msg.params?.exceptionDetails as
            | { text?: unknown; exception?: { description?: unknown } }
            | undefined;
          const desc =
            typeof details?.exception?.description === "string"
              ? details.exception.description
              : typeof details?.text === "string"
                ? details.text
                : "";
          if (desc) recordError(handle, desc);
        }
      } catch {
        // Ignore malformed CDP message.
      }
    });

    ws.addEventListener("close", () => {
      handle.closed = true;
      for (const pending of handle.pending.values()) {
        clearTimeout(pending.timer);
        pending.reject(new Error("Docker browser WebSocket closed."));
      }
      handle.pending.clear();
      if (handles.get(params.artifactId) === handle) {
        handles.delete(params.artifactId);
      }
    });

    handles.set(params.artifactId, handle);

    await sendCdp(handle, "Page.enable");
    await sendCdp(handle, "Runtime.enable");
    await sendCdp(handle, "Emulation.setDeviceMetricsOverride", {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: false,
    });

    if (params.initialUrl) {
      await sendCdp(handle, "Page.navigate", { url: params.initialUrl });
      await new Promise((resolve) => setTimeout(resolve, 1_200));
    }

    return await readPageStateAndScreenshot(handle);
  } catch (error) {
    if (ws) {
      try {
        ws.close();
      } catch {
        // ignore
      }
    }
    handles.delete(params.artifactId);
    await execDocker(["rm", "-f", containerName], 5_000).catch(() => {});
    throw error;
  }
}

export async function captureDockerBrowserFrame(
  artifactId: string,
): Promise<DockerBrowserFrameResult> {
  const handle = handles.get(artifactId);
  if (!handle || handle.closed) {
    throw new Error("Docker browser session is not running.");
  }
  return readPageStateAndScreenshot(handle);
}

export async function dispatchDockerBrowserInput(
  artifactId: string,
  event: RemoteBrowserInputEvent,
): Promise<DockerBrowserFrameResult> {
  const handle = handles.get(artifactId);
  if (!handle || handle.closed) {
    throw new Error("Docker browser session is not running.");
  }

  // Note: deliberately never log event.text (may contain user credentials/MFA).
  const commands = buildCdpCommandsForInput(event, handle.width, handle.height);
  for (const cmd of commands) {
    await sendCdp(handle, cmd.method, cmd.params);
  }

  await new Promise((resolve) =>
    setTimeout(resolve, event.kind === "navigate" ? 900 : 180),
  );
  return readPageStateAndScreenshot(handle);
}

export async function stopDockerBrowser(artifactId: string): Promise<void> {
  const handle = handles.get(artifactId);
  const containerName = handle?.containerName ?? makeContainerName(artifactId);
  if (handle) {
    handle.closed = true;
    handles.delete(artifactId);
    try {
      handle.ws.close();
    } catch {
      // ignore
    }
  }
  await execDocker(["rm", "-f", containerName], 5_000).catch(() => {});
}
