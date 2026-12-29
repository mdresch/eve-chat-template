import { validateBrowserUrl } from "./browser-url.ts";

export type RemoteBrowserControl = "eve" | "user";
export type RemoteBrowserBackend = "hyperv" | "docker";

export type RemoteBrowserStatus =
  | "idle"
  | "connecting"
  | "connected"
  | "paused_for_user"
  | "error"
  | "closed";

export type RemoteBrowserInputEvent =
  | {
      readonly kind: "click" | "dblclick" | "move";
      readonly x: number;
      readonly y: number;
    }
  | {
      readonly kind: "type";
      readonly text: string;
    }
  | {
      readonly kind: "key";
      readonly key: string;
    }
  | {
      readonly kind: "scroll";
      readonly deltaY: number;
      readonly x?: number;
      readonly y?: number;
    }
  | {
      readonly kind: "navigate";
      readonly url: string;
    };

export type RemoteBrowserSessionState = {
  readonly sessionId: string;
  readonly userId: string;
  readonly chatId: string;
  readonly artifactId: string;
  readonly sandboxId: string;
  readonly backend?: RemoteBrowserBackend;
  readonly fallbackNotice?: string;
  readonly control: RemoteBrowserControl;
  readonly status: RemoteBrowserStatus;
  readonly url: string;
  readonly title: string;
  readonly viewportWidth: number;
  readonly viewportHeight: number;
  readonly lastFrameDataUrl?: string;
  readonly lastFrameAt?: string;
  readonly consoleErrors: readonly string[];
  readonly createdAt: number;
  readonly lastActivityAt: number;
  readonly error?: string;
};

export type RemoteBrowserPublicState = Omit<
  RemoteBrowserSessionState,
  "userId"
>;

export const REMOTE_BROWSER_IDLE_TIMEOUT_MS = 10 * 60 * 1000;
export const REMOTE_BROWSER_MAX_TEXT_LENGTH = 2_000;
export const REMOTE_BROWSER_MAX_SCROLL_DELTA = 5_000;

export const ALLOWED_REMOTE_SPECIAL_KEYS = [
  "Enter",
  "Tab",
  "Backspace",
  "Delete",
  "Escape",
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "Home",
  "End",
  "PageUp",
  "PageDown",
  "Space",
  "F5",
  "F11",
] as const;

const SPECIAL_KEY_SET = new Set<string>(ALLOWED_REMOTE_SPECIAL_KEYS);

const SENDKEYS_MAP: Readonly<Record<string, string>> = {
  Enter: "{ENTER}",
  Tab: "{TAB}",
  Backspace: "{BACKSPACE}",
  Delete: "{DELETE}",
  Escape: "{ESC}",
  ArrowUp: "{UP}",
  ArrowDown: "{DOWN}",
  ArrowLeft: "{LEFT}",
  ArrowRight: "{RIGHT}",
  Home: "{HOME}",
  End: "{END}",
  PageUp: "{PGUP}",
  PageDown: "{PGDN}",
  Space: " ",
  F5: "{F5}",
  F11: "{F11}",
};

export type RemoteBrowserInputValidationResult =
  | { readonly ok: true; readonly event: RemoteBrowserInputEvent }
  | { readonly ok: false; readonly error: string };

function isFiniteUnitCoord(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isFinite(value) &&
    value >= 0 &&
    value <= 1
  );
}

export function validateRemoteBrowserInput(
  raw: unknown,
): RemoteBrowserInputValidationResult {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: "Input event must be an object." };
  }
  const obj = raw as Record<string, unknown>;
  const kind = obj.kind;

  if (kind === "click" || kind === "dblclick" || kind === "move") {
    if (!isFiniteUnitCoord(obj.x) || !isFiniteUnitCoord(obj.y)) {
      return {
        ok: false,
        error: "Pointer coordinates x and y must be finite numbers between 0 and 1.",
      };
    }
    return { ok: true, event: { kind, x: obj.x, y: obj.y } };
  }

  if (kind === "type") {
    if (typeof obj.text !== "string") {
      return { ok: false, error: "Input text must be a string." };
    }
    if (obj.text.length < 1 || obj.text.length > REMOTE_BROWSER_MAX_TEXT_LENGTH) {
      return {
        ok: false,
        error: `Input text length must be between 1 and ${REMOTE_BROWSER_MAX_TEXT_LENGTH} characters.`,
      };
    }
    if (obj.text.includes("\0")) {
      return { ok: false, error: "Input text cannot contain null bytes." };
    }
    return { ok: true, event: { kind: "type", text: obj.text } };
  }

  if (kind === "key") {
    if (typeof obj.key !== "string" || obj.key.length === 0) {
      return { ok: false, error: "Key must be a non-empty string." };
    }
    const isSpecial = SPECIAL_KEY_SET.has(obj.key);
    const isPrintableAscii =
      obj.key.length === 1 &&
      obj.key.charCodeAt(0) >= 0x20 &&
      obj.key.charCodeAt(0) <= 0x7e;
    if (!isSpecial && !isPrintableAscii) {
      return {
        ok: false,
        error: `Key "${obj.key}" is not allowed.`,
      };
    }
    return { ok: true, event: { kind: "key", key: obj.key } };
  }

  if (kind === "scroll") {
    if (
      typeof obj.deltaY !== "number" ||
      !Number.isFinite(obj.deltaY) ||
      Math.abs(obj.deltaY) > REMOTE_BROWSER_MAX_SCROLL_DELTA
    ) {
      return {
        ok: false,
        error: `Scroll deltaY must be a finite number within ±${REMOTE_BROWSER_MAX_SCROLL_DELTA}.`,
      };
    }
    let x: number | undefined;
    let y: number | undefined;
    if (obj.x !== undefined) {
      if (!isFiniteUnitCoord(obj.x)) {
        return { ok: false, error: "Optional scroll x must be between 0 and 1." };
      }
      x = obj.x;
    }
    if (obj.y !== undefined) {
      if (!isFiniteUnitCoord(obj.y)) {
        return { ok: false, error: "Optional scroll y must be between 0 and 1." };
      }
      y = obj.y;
    }
    return {
      ok: true,
      event: {
        kind: "scroll",
        deltaY: obj.deltaY,
        ...(x !== undefined ? { x } : {}),
        ...(y !== undefined ? { y } : {}),
      },
    };
  }

  if (kind === "navigate") {
    if (typeof obj.url !== "string") {
      return { ok: false, error: "Navigation URL must be a string." };
    }
    const check = validateBrowserUrl(obj.url, { allowLocalPreview: true });
    if (!check.ok) {
      return { ok: false, error: check.error };
    }
    return { ok: true, event: { kind: "navigate", url: check.url } };
  }

  return { ok: false, error: `Unsupported input event kind "${String(kind)}".` };
}

export function createInitialRemoteSessionState(params: {
  readonly sessionId: string;
  readonly userId: string;
  readonly chatId: string;
  readonly artifactId: string;
  readonly sandboxId: string;
  readonly backend?: RemoteBrowserBackend;
  readonly fallbackNotice?: string;
  readonly url?: string;
  readonly title?: string;
  readonly viewportWidth?: number;
  readonly viewportHeight?: number;
  readonly control?: RemoteBrowserControl;
  readonly status?: RemoteBrowserStatus;
  readonly nowMs?: number;
}): RemoteBrowserSessionState {
  const now = params.nowMs ?? Date.now();
  return {
    sessionId: params.sessionId,
    userId: params.userId,
    chatId: params.chatId,
    artifactId: params.artifactId,
    sandboxId: params.sandboxId,
    ...(params.backend ? { backend: params.backend } : {}),
    ...(params.fallbackNotice ? { fallbackNotice: params.fallbackNotice } : {}),
    control: params.control ?? "eve",
    status: params.status ?? "connecting",
    url: params.url ?? "",
    title: params.title ?? "",
    viewportWidth: params.viewportWidth ?? 1024,
    viewportHeight: params.viewportHeight ?? 768,
    consoleErrors: [],
    createdAt: now,
    lastActivityAt: now,
  };
}

export function transitionRemoteBrowserControl(
  state: RemoteBrowserSessionState,
  nextControl: RemoteBrowserControl,
  nowMs = Date.now(),
): RemoteBrowserSessionState {
  if (state.status === "closed") {
    return state;
  }

  let nextStatus = state.status;
  if (nextControl === "user" && state.status === "connected") {
    nextStatus = "paused_for_user";
  } else if (nextControl === "eve" && state.status === "paused_for_user") {
    nextStatus = "connected";
  }

  return {
    ...state,
    control: nextControl,
    status: nextStatus,
    lastActivityAt: nowMs,
  };
}

export function assertActorHasControl(
  state: RemoteBrowserSessionState,
  actor: RemoteBrowserControl,
): { readonly ok: true } | { readonly ok: false; readonly error: string } {
  if (state.status === "closed") {
    return { ok: false, error: "Remote browser session is closed." };
  }
  if (state.control !== actor) {
    if (actor === "eve") {
      return {
        ok: false,
        error:
          "User currently has control of the remote browser. Wait until control is handed back to eve.",
      };
    }
    return {
      ok: false,
      error:
        "eve is currently driving the remote browser. Click Take control before sending input.",
    };
  }
  return { ok: true };
}

export function mapNormalizedCoords(
  x: number,
  y: number,
  width: number,
  height: number,
): { readonly px: number; readonly py: number } {
  const safeW = Math.max(1, Math.round(width));
  const safeH = Math.max(1, Math.round(height));
  const clampedX = Math.min(1, Math.max(0, Number.isFinite(x) ? x : 0));
  const clampedY = Math.min(1, Math.max(0, Number.isFinite(y) ? y : 0));
  return {
    px: Math.round(clampedX * safeW),
    py: Math.round(clampedY * safeH),
  };
}

export function isSessionIdleExpired(
  state: RemoteBrowserSessionState,
  nowMs = Date.now(),
  idleTimeoutMs = REMOTE_BROWSER_IDLE_TIMEOUT_MS,
): boolean {
  return nowMs - state.lastActivityAt > idleTimeoutMs;
}

export function toPublicRemoteSessionState(
  state: RemoteBrowserSessionState,
): RemoteBrowserPublicState {
  const { userId: _omit, ...publicState } = state;
  return publicState;
}

function escapePowerShellSingleQuoted(value: string): string {
  return value.replace(/'/g, "''");
}

function escapeSendKeysText(value: string): string {
  // Escape characters with special meaning in System.Windows.Forms.SendKeys
  return value
    .replace(/\r\n|\r|\n/g, "{ENTER}")
    .replace(/([+^%~(){}[\]])/g, "{$1}");
}

/**
 * Builds a PowerShell snippet to execute strictly inside the isolated
 * Windows Hyper-V guest VM (never on the host Next.js server).
 */
export function buildGuestBrowserCommand(
  event: RemoteBrowserInputEvent,
  viewportWidth: number,
  viewportHeight: number,
): string {
  const safeW = Math.max(1, Math.round(viewportWidth));
  const safeH = Math.max(1, Math.round(viewportHeight));

  if (event.kind === "navigate") {
    const escapedUrl = escapePowerShellSingleQuoted(event.url);
    return `Start-Process '${escapedUrl}'`;
  }

  if (event.kind === "click" || event.kind === "dblclick" || event.kind === "move") {
    const { px, py } = mapNormalizedCoords(event.x, event.y, safeW, safeH);
    const clickOps =
      event.kind === "move"
        ? ""
        : event.kind === "dblclick"
          ? "[EveMouse]::mouse_event(0x0002,0,0,0,0); [EveMouse]::mouse_event(0x0004,0,0,0,0); Start-Sleep -Milliseconds 60; [EveMouse]::mouse_event(0x0002,0,0,0,0); [EveMouse]::mouse_event(0x0004,0,0,0,0);"
          : "[EveMouse]::mouse_event(0x0002,0,0,0,0); [EveMouse]::mouse_event(0x0004,0,0,0,0);";
    return [
      "Add-Type -AssemblyName System.Windows.Forms;",
      "Add-Type -MemberDefinition '[DllImport(\"user32.dll\")] public static extern void mouse_event(int flags, int dx, int dy, int data, int extraInfo);' -Name 'EveMouse' -Namespace 'Win32' -ErrorAction SilentlyContinue;",
      `[System.Windows.Forms.Cursor]::Position = New-Object System.Drawing.Point(${px}, ${py});`,
      clickOps,
    ]
      .filter(Boolean)
      .join(" ");
  }

  if (event.kind === "scroll") {
    const wheelDelta = Math.round(-event.deltaY);
    const movePrefix =
      event.x !== undefined && event.y !== undefined
        ? (() => {
            const { px, py } = mapNormalizedCoords(event.x, event.y, safeW, safeH);
            return `[System.Windows.Forms.Cursor]::Position = New-Object System.Drawing.Point(${px}, ${py}); `;
          })()
        : "";
    return [
      "Add-Type -AssemblyName System.Windows.Forms;",
      "Add-Type -MemberDefinition '[DllImport(\"user32.dll\")] public static extern void mouse_event(int flags, int dx, int dy, int data, int extraInfo);' -Name 'EveMouse' -Namespace 'Win32' -ErrorAction SilentlyContinue;",
      `${movePrefix}[EveMouse]::mouse_event(0x0800,0,0,${wheelDelta},0);`,
    ].join(" ");
  }

  if (event.kind === "type") {
    const escaped = escapePowerShellSingleQuoted(escapeSendKeysText(event.text));
    return `Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.SendKeys]::SendWait('${escaped}')`;
  }

  if (event.kind === "key") {
    const mappedKey = SENDKEYS_MAP[event.key] ?? escapeSendKeysText(event.key);
    const escapedKey = escapePowerShellSingleQuoted(mappedKey);
    return `Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.SendKeys]::SendWait('${escapedKey}')`;
  }

  return "";
}

function extractHostPort(endpoint?: string | null): string | null {
  const trimmed = endpoint?.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    return parsed.host || null;
  } catch {
    // Strip any embedded credentials or path segments from bare host strings.
    const noCreds = trimmed.includes("@") ? trimmed.split("@").pop()! : trimmed;
    return noCreds.split(/[/?#]/)[0]?.trim() || null;
  }
}

function extractNetworkErrorCode(error: unknown, depth = 0): string | null {
  if (!error || typeof error !== "object" || depth > 4) {
    return null;
  }
  const obj = error as {
    code?: unknown;
    name?: unknown;
    message?: unknown;
    cause?: unknown;
    errors?: unknown;
  };
  if (typeof obj.code === "string" && obj.code.trim()) {
    return obj.code.trim();
  }
  if (obj.name === "TimeoutError" || obj.name === "AbortError") {
    return "Request timed out";
  }
  if (Array.isArray(obj.errors)) {
    for (const inner of obj.errors) {
      const code = extractNetworkErrorCode(inner, depth + 1);
      if (code) return code;
    }
  }
  if (obj.cause && obj.cause !== error) {
    const causeCode = extractNetworkErrorCode(obj.cause, depth + 1);
    if (causeCode) return causeCode;
  }
  if (typeof obj.message === "string") {
    const codeMatch = obj.message.match(
      /\b(ECONNREFUSED|EHOSTUNREACH|ENETUNREACH|ETIMEDOUT|ENOTFOUND|ECONNRESET|EAI_AGAIN|ABORT_ERR)\b/,
    );
    if (codeMatch?.[1]) return codeMatch[1];
  }
  return null;
}

/**
 * Formats a concise, secret-free connection diagnostic such as:
 * "192.168.178.63:8000 — ECONNREFUSED".
 */
export function formatSandboxConnectionError(
  error: unknown,
  targetEndpoint?: string | null,
): string {
  const host = extractHostPort(targetEndpoint);
  const code = extractNetworkErrorCode(error);
  const rawMessage =
    error instanceof Error ? error.message.trim() : String(error).trim();
  const detail = code ?? (rawMessage || "unreachable");
  return host ? `${host} — ${detail}` : detail;
}

export type CdpCommand = {
  readonly method: string;
  readonly params: Readonly<Record<string, unknown>>;
};

const CDP_KEY_MAP: Readonly<
  Record<
    string,
    {
      readonly key: string;
      readonly code: string;
      readonly keyCode: number;
      readonly text?: string;
    }
  >
> = {
  Enter: { key: "Enter", code: "Enter", keyCode: 13, text: "\r" },
  Tab: { key: "Tab", code: "Tab", keyCode: 9 },
  Backspace: { key: "Backspace", code: "Backspace", keyCode: 8 },
  Delete: { key: "Delete", code: "Delete", keyCode: 46 },
  Escape: { key: "Escape", code: "Escape", keyCode: 27 },
  ArrowUp: { key: "ArrowUp", code: "ArrowUp", keyCode: 38 },
  ArrowDown: { key: "ArrowDown", code: "ArrowDown", keyCode: 40 },
  ArrowLeft: { key: "ArrowLeft", code: "ArrowLeft", keyCode: 37 },
  ArrowRight: { key: "ArrowRight", code: "ArrowRight", keyCode: 39 },
  Home: { key: "Home", code: "Home", keyCode: 36 },
  End: { key: "End", code: "End", keyCode: 35 },
  PageUp: { key: "PageUp", code: "PageUp", keyCode: 33 },
  PageDown: { key: "PageDown", code: "PageDown", keyCode: 34 },
  Space: { key: " ", code: "Space", keyCode: 32, text: " " },
  F5: { key: "F5", code: "F5", keyCode: 116 },
  F11: { key: "F11", code: "F11", keyCode: 122 },
};

export function buildCdpCommandsForInput(
  event: RemoteBrowserInputEvent,
  viewportWidth: number,
  viewportHeight: number,
): readonly CdpCommand[] {
  const safeW = Math.max(1, Math.round(viewportWidth));
  const safeH = Math.max(1, Math.round(viewportHeight));

  if (event.kind === "navigate") {
    return [{ method: "Page.navigate", params: { url: event.url } }];
  }

  if (event.kind === "move") {
    const { px, py } = mapNormalizedCoords(event.x, event.y, safeW, safeH);
    return [
      { method: "Input.dispatchMouseEvent", params: { type: "mouseMoved", x: px, y: py } },
    ];
  }

  if (event.kind === "click") {
    const { px, py } = mapNormalizedCoords(event.x, event.y, safeW, safeH);
    return [
      { method: "Input.dispatchMouseEvent", params: { type: "mouseMoved", x: px, y: py } },
      {
        method: "Input.dispatchMouseEvent",
        params: { type: "mousePressed", x: px, y: py, button: "left", clickCount: 1 },
      },
      {
        method: "Input.dispatchMouseEvent",
        params: { type: "mouseReleased", x: px, y: py, button: "left", clickCount: 1 },
      },
    ];
  }

  if (event.kind === "dblclick") {
    const { px, py } = mapNormalizedCoords(event.x, event.y, safeW, safeH);
    return [
      { method: "Input.dispatchMouseEvent", params: { type: "mouseMoved", x: px, y: py } },
      {
        method: "Input.dispatchMouseEvent",
        params: { type: "mousePressed", x: px, y: py, button: "left", clickCount: 1 },
      },
      {
        method: "Input.dispatchMouseEvent",
        params: { type: "mouseReleased", x: px, y: py, button: "left", clickCount: 1 },
      },
      {
        method: "Input.dispatchMouseEvent",
        params: { type: "mousePressed", x: px, y: py, button: "left", clickCount: 2 },
      },
      {
        method: "Input.dispatchMouseEvent",
        params: { type: "mouseReleased", x: px, y: py, button: "left", clickCount: 2 },
      },
    ];
  }

  if (event.kind === "scroll") {
    const { px, py } = mapNormalizedCoords(
      event.x ?? 0.5,
      event.y ?? 0.5,
      safeW,
      safeH,
    );
    return [
      {
        method: "Input.dispatchMouseEvent",
        params: {
          type: "mouseWheel",
          x: px,
          y: py,
          deltaX: 0,
          deltaY: Math.round(event.deltaY),
        },
      },
    ];
  }

  if (event.kind === "type") {
    return [{ method: "Input.insertText", params: { text: event.text } }];
  }

  if (event.kind === "key") {
    const mapped = CDP_KEY_MAP[event.key];
    if (mapped) {
      return [
        {
          method: "Input.dispatchKeyEvent",
          params: {
            type: "keyDown",
            key: mapped.key,
            code: mapped.code,
            windowsVirtualKeyCode: mapped.keyCode,
            ...(mapped.text ? { text: mapped.text } : {}),
          },
        },
        {
          method: "Input.dispatchKeyEvent",
          params: {
            type: "keyUp",
            key: mapped.key,
            code: mapped.code,
            windowsVirtualKeyCode: mapped.keyCode,
          },
        },
      ];
    }
    const keyCode = event.key.toUpperCase().charCodeAt(0);
    return [
      {
        method: "Input.dispatchKeyEvent",
        params: {
          type: "keyDown",
          key: event.key,
          text: event.key,
          windowsVirtualKeyCode: keyCode,
        },
      },
      {
        method: "Input.dispatchKeyEvent",
        params: {
          type: "keyUp",
          key: event.key,
          windowsVirtualKeyCode: keyCode,
        },
      },
    ];
  }

  return [];
}

const PREFERRED_DOCKER_IMAGE_PREFIXES = [
  "mcr.microsoft.com/playwright:",
  "chromedp/headless-shell:",
  "zenika/alpine-chrome:",
  "browserless/chrome:",
] as const;

export const DEFAULT_DOCKER_BROWSER_IMAGE = "chromedp/headless-shell:latest";

export function selectDockerBrowserImage(
  availableImages: readonly string[],
  configuredImage?: string | null,
): string {
  const configured = configuredImage?.trim();
  if (configured) {
    return configured;
  }
  const normalized = availableImages.map((img) => img.trim()).filter(Boolean);
  for (const prefix of PREFERRED_DOCKER_IMAGE_PREFIXES) {
    const match = normalized.find((img) => img.startsWith(prefix));
    if (match) return match;
  }
  return DEFAULT_DOCKER_BROWSER_IMAGE;
}

export function buildDockerBrowserRunArgs(params: {
  readonly containerName: string;
  readonly image: string;
  readonly width: number;
  readonly height: number;
}): string[] {
  const safeW = Math.max(320, Math.min(2560, Math.round(params.width)));
  const safeH = Math.max(240, Math.min(1600, Math.round(params.height)));
  const baseArgs = [
    "run",
    "-d",
    "--rm",
    "--name",
    params.containerName,
    "--label",
    "eve.canvas.remote-browser=true",
    "--shm-size=1g",
    "--memory=1g",
    "--cap-drop=ALL",
    "--security-opt=no-new-privileges",
    "-p",
    "127.0.0.1::9222",
  ];

  const isHeadlessShell = params.image.includes("chromedp/headless-shell");
  if (isHeadlessShell) {
    return [
      ...baseArgs,
      params.image,
      "--no-sandbox",
      "--disable-dev-shm-usage",
      "--disable-gpu",
      `--window-size=${safeW},${safeH}`,
      "--remote-debugging-address=0.0.0.0",
      "--remote-debugging-port=9222",
    ];
  }

  // Supports mcr.microsoft.com/playwright and standard Debian/Ubuntu Chromium images.
  const launcher =
    `BIN="$(command -v chromium || command -v chromium-browser || command -v google-chrome || find /ms-playwright -maxdepth 4 -type f \\( -name chrome -o -name chrome-headless-shell \\) 2>/dev/null | head -n 1)"; ` +
    `if [ -z "$BIN" ]; then echo "No Chromium binary found in image" >&2; exit 1; fi; ` +
    `exec "$BIN" --headless=new --no-sandbox --disable-dev-shm-usage --disable-gpu --window-size=${safeW},${safeH} --remote-debugging-address=0.0.0.0 --remote-debugging-port=9222 about:blank`;

  return [...baseArgs, "--entrypoint", "sh", params.image, "-c", launcher];
}
