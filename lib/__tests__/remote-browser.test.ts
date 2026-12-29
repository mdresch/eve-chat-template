import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  REMOTE_BROWSER_IDLE_TIMEOUT_MS,
  REMOTE_BROWSER_MAX_TEXT_LENGTH,
  assertActorHasControl,
  buildCdpCommandsForInput,
  buildDockerBrowserRunArgs,
  buildGuestBrowserCommand,
  createInitialRemoteSessionState,
  formatSandboxConnectionError,
  isSessionIdleExpired,
  mapNormalizedCoords,
  selectDockerBrowserImage,
  transitionRemoteBrowserControl,
  validateRemoteBrowserInput,
} from "../canvas/remote-browser.ts";

describe("validateRemoteBrowserInput", () => {
  it("accepts valid normalized pointer events", () => {
    const res = validateRemoteBrowserInput({ kind: "click", x: 0.25, y: 0.75 });
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.deepEqual(res.event, { kind: "click", x: 0.25, y: 0.75 });
    }
  });

  it("rejects out-of-bounds or non-finite pointer coordinates", () => {
    assert.equal(
      validateRemoteBrowserInput({ kind: "click", x: -0.01, y: 0.5 }).ok,
      false,
    );
    assert.equal(
      validateRemoteBrowserInput({ kind: "dblclick", x: 0.5, y: 1.01 }).ok,
      false,
    );
    assert.equal(
      validateRemoteBrowserInput({ kind: "move", x: Number.NaN, y: 0.5 }).ok,
      false,
    );
  });

  it("validates type text length and rejects null bytes", () => {
    assert.equal(validateRemoteBrowserInput({ kind: "type", text: "" }).ok, false);
    assert.equal(
      validateRemoteBrowserInput({
        kind: "type",
        text: "a".repeat(REMOTE_BROWSER_MAX_TEXT_LENGTH + 1),
      }).ok,
      false,
    );
    assert.equal(
      validateRemoteBrowserInput({ kind: "type", text: "abc\0def" }).ok,
      false,
    );
    const ok = validateRemoteBrowserInput({ kind: "type", text: "hello world" });
    assert.equal(ok.ok, true);
  });

  it("validates allowed keys and printable ASCII characters", () => {
    assert.equal(validateRemoteBrowserInput({ kind: "key", key: "Enter" }).ok, true);
    assert.equal(validateRemoteBrowserInput({ kind: "key", key: "a" }).ok, true);
    assert.equal(
      validateRemoteBrowserInput({ kind: "key", key: "Control+Alt+Delete" }).ok,
      false,
    );
    assert.equal(
      validateRemoteBrowserInput({ kind: "key", key: "\u0007" }).ok,
      false,
    );
  });

  it("validates scroll delta bounds and optional coordinates", () => {
    assert.equal(
      validateRemoteBrowserInput({ kind: "scroll", deltaY: 240, x: 0.5, y: 0.5 }).ok,
      true,
    );
    assert.equal(
      validateRemoteBrowserInput({ kind: "scroll", deltaY: 99_999 }).ok,
      false,
    );
    assert.equal(
      validateRemoteBrowserInput({ kind: "scroll", deltaY: 120, x: 1.5 }).ok,
      false,
    );
  });

  it("validates navigate URLs and rejects dangerous schemes", () => {
    assert.equal(
      validateRemoteBrowserInput({
        kind: "navigate",
        url: "https://example.com/pricing",
      }).ok,
      true,
    );
    assert.equal(
      validateRemoteBrowserInput({
        kind: "navigate",
        url: "http://localhost:3000/app",
      }).ok,
      true,
    );
    assert.equal(
      validateRemoteBrowserInput({
        kind: "navigate",
        url: "javascript:alert(1)",
      }).ok,
      false,
    );
    assert.equal(
      validateRemoteBrowserInput({
        kind: "navigate",
        url: "file:///etc/passwd",
      }).ok,
      false,
    );
  });
});

describe("remote browser control state machine", () => {
  it("transitions cleanly between eve and user control", () => {
    const initial = createInitialRemoteSessionState({
      sessionId: "s-1",
      userId: "u-1",
      chatId: "c-1",
      artifactId: "a-1",
      sandboxId: "hv:demo",
      status: "connected",
      control: "eve",
      nowMs: 1_000,
    });

    assert.equal(assertActorHasControl(initial, "eve").ok, true);
    assert.equal(assertActorHasControl(initial, "user").ok, false);

    const userControlled = transitionRemoteBrowserControl(initial, "user", 2_000);
    assert.equal(userControlled.control, "user");
    assert.equal(userControlled.status, "paused_for_user");
    assert.equal(assertActorHasControl(userControlled, "eve").ok, false);
    assert.equal(assertActorHasControl(userControlled, "user").ok, true);

    const handedBack = transitionRemoteBrowserControl(userControlled, "eve", 3_000);
    assert.equal(handedBack.control, "eve");
    assert.equal(handedBack.status, "connected");
    assert.equal(assertActorHasControl(handedBack, "eve").ok, true);
  });

  it("does not reopen a closed session on control transition", () => {
    const closed = createInitialRemoteSessionState({
      sessionId: "s-2",
      userId: "u-1",
      chatId: "c-1",
      artifactId: "a-2",
      sandboxId: "hv:demo",
      status: "closed",
      control: "eve",
    });

    const next = transitionRemoteBrowserControl(closed, "user");
    assert.equal(next.status, "closed");
    assert.equal(assertActorHasControl(next, "eve").ok, false);
    assert.equal(assertActorHasControl(next, "user").ok, false);
  });
});

describe("remote browser helpers", () => {
  it("maps normalized coordinates and detects idle expiration", () => {
    assert.deepEqual(mapNormalizedCoords(0.5, 0.25, 1024, 768), {
      px: 512,
      py: 192,
    });
    assert.deepEqual(mapNormalizedCoords(-2, 2, 100, 200), { px: 0, py: 200 });

    const state = createInitialRemoteSessionState({
      sessionId: "s-3",
      userId: "u-1",
      chatId: "c-1",
      artifactId: "a-3",
      sandboxId: "hv:demo",
      nowMs: 1_000,
    });
    assert.equal(
      isSessionIdleExpired(state, 1_000 + REMOTE_BROWSER_IDLE_TIMEOUT_MS),
      false,
    );
    assert.equal(
      isSessionIdleExpired(state, 1_000 + REMOTE_BROWSER_IDLE_TIMEOUT_MS + 1),
      true,
    );
  });

  it("escapes guest PowerShell commands safely", () => {
    const navCmd = buildGuestBrowserCommand(
      { kind: "navigate", url: "https://example.com/a'b" },
      1024,
      768,
    );
    assert.equal(navCmd, "Start-Process 'https://example.com/a''b'");

    const typeCmd = buildGuestBrowserCommand(
      { kind: "type", text: "p@ss+word'1()" },
      1024,
      768,
    );
    assert.match(typeCmd, /\{[+]\}/);
    assert.match(typeCmd, /''1/);
    assert.match(typeCmd, /\{\(\}/);
  });
});

describe("sandbox diagnostics and Docker CDP helpers", () => {
  it("formats unreachable MXC errors cleanly without leaking credentials", () => {
    const refusedErr = Object.assign(new Error("fetch failed"), {
      cause: Object.assign(new Error("connect ECONNREFUSED"), {
        code: "ECONNREFUSED",
      }),
    });
    assert.equal(
      formatSandboxConnectionError(refusedErr, "http://192.168.178.63:8000/sse"),
      "192.168.178.63:8000 — ECONNREFUSED",
    );

    const aggErr = Object.assign(new Error("fetch failed"), {
      cause: new AggregateError(
        [Object.assign(new Error("unreachable"), { code: "EHOSTUNREACH" })],
        "aggregate",
      ),
    });
    assert.equal(
      formatSandboxConnectionError(
        aggErr,
        "http://user:secret@192.168.178.63:8000/sse?token=abc",
      ),
      "192.168.178.63:8000 — EHOSTUNREACH",
    );

    const timeoutErr = Object.assign(new Error("The operation was aborted"), {
      name: "TimeoutError",
    });
    assert.equal(
      formatSandboxConnectionError(timeoutErr, "http://192.168.178.63:8000/sse"),
      "192.168.178.63:8000 — Request timed out",
    );
  });

  it("builds CDP commands for navigate, click, dblclick, scroll, type, and key", () => {
    assert.deepEqual(
      buildCdpCommandsForInput(
        { kind: "navigate", url: "https://example.com/" },
        1024,
        768,
      ),
      [{ method: "Page.navigate", params: { url: "https://example.com/" } }],
    );

    const click = buildCdpCommandsForInput(
      { kind: "click", x: 0.5, y: 0.5 },
      1000,
      500,
    );
    assert.equal(click.length, 3);
    assert.equal(click[1]?.params.type, "mousePressed");
    assert.equal(click[1]?.params.x, 500);
    assert.equal(click[1]?.params.y, 250);

    const dbl = buildCdpCommandsForInput(
      { kind: "dblclick", x: 0.1, y: 0.2 },
      1000,
      500,
    );
    assert.equal(dbl.length, 5);
    assert.equal(dbl[4]?.params.clickCount, 2);

    const scroll = buildCdpCommandsForInput(
      { kind: "scroll", deltaY: 200 },
      1000,
      500,
    );
    assert.equal(scroll[0]?.params.type, "mouseWheel");
    assert.equal(scroll[0]?.params.deltaY, 200);

    assert.deepEqual(
      buildCdpCommandsForInput({ kind: "type", text: "hello" }, 1000, 500),
      [{ method: "Input.insertText", params: { text: "hello" } }],
    );

    const enter = buildCdpCommandsForInput(
      { kind: "key", key: "Enter" },
      1000,
      500,
    );
    assert.equal(enter.length, 2);
    assert.equal(enter[0]?.params.text, "\r");
  });

  it("selects Docker browser images and enforces hardened docker run flags", () => {
    assert.equal(
      selectDockerBrowserImage(["node:22", "mcr.microsoft.com/playwright:v1.50.0-noble"]),
      "mcr.microsoft.com/playwright:v1.50.0-noble",
    );
    assert.equal(
      selectDockerBrowserImage(["node:22"], "custom/chromium:1"),
      "custom/chromium:1",
    );
    assert.equal(
      selectDockerBrowserImage(["node:22"]),
      "chromedp/headless-shell:latest",
    );

    const shellArgs = buildDockerBrowserRunArgs({
      containerName: "eve-rb-test",
      image: "chromedp/headless-shell:latest",
      width: 1024,
      height: 768,
    });
    assert.ok(shellArgs.includes("127.0.0.1::9222"));
    assert.ok(shellArgs.includes("--cap-drop=ALL"));
    assert.ok(shellArgs.includes("--security-opt=no-new-privileges"));
    assert.ok(!shellArgs.includes("--entrypoint"));

    const pwArgs = buildDockerBrowserRunArgs({
      containerName: "eve-rb-pw",
      image: "mcr.microsoft.com/playwright:v1.50.0-noble",
      width: 1280,
      height: 720,
    });
    assert.ok(pwArgs.includes("--entrypoint"));
    assert.ok(pwArgs.includes("127.0.0.1::9222"));
  });
});
