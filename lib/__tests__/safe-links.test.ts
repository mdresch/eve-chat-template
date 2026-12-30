import assert from "node:assert/strict";
import test, { describe } from "node:test";
import type { SessionStreamEvent } from "eve/client";
import {
  buildVsCodeSandboxHref,
  extractTurnDetailsMap,
  isSafeExternalUrl,
} from "../chat/safe-links.ts";

function v27(
  event: Record<string, unknown>,
  line: number,
  index = 0,
): SessionStreamEvent {
  return {
    ...event,
    meta: {
      at: "2026-12-30T00:00:00.000Z",
      position: { line, index },
    },
  } as SessionStreamEvent;
}

describe("lib/chat/safe-links", () => {
  test("allows https URLs and single-slash relative routes, rejects unsafe schemes", () => {
    assert.equal(isSafeExternalUrl("https://example.com/docs"), true);
    assert.equal(isSafeExternalUrl("/templates"), true);
    assert.equal(isSafeExternalUrl("/chat/abc"), true);

    assert.equal(isSafeExternalUrl("javascript:alert(1)"), false);
    assert.equal(isSafeExternalUrl("data:text/html,<script>"), false);
    assert.equal(isSafeExternalUrl("http://insecure.example.com"), false);
    assert.equal(isSafeExternalUrl("//evil.example.com"), false);
    assert.equal(isSafeExternalUrl(""), false);
    assert.equal(isSafeExternalUrl(undefined), false);
  });

  test("buildVsCodeSandboxHref skips Hyper-V and empty names", () => {
    assert.equal(
      buildVsCodeSandboxHref("eve-sandbox-123"),
      "vscode://vscode-remote/attached-container+eve-sandbox-123/workspace",
    );
    assert.equal(buildVsCodeSandboxHref("hv:vm-1"), null);
    assert.equal(buildVsCodeSandboxHref(""), null);
    assert.equal(buildVsCodeSandboxHref(null), null);
  });

  test("extractTurnDetailsMap aggregates steps, deduplicated calls, tokens, and cost", () => {
    const events: SessionStreamEvent[] = [
      v27(
        {
          type: "model.requested",
          scope: { turnId: "wrun_1:turn_0" },
          data: { runId: "r1", owner: { turnId: "wrun_1:turn_0" } },
        },
        0,
      ),
      v27(
        {
          type: "call.requested",
          scope: { turnId: "wrun_1:turn_0", runId: "r1" },
          data: {
            callId: "c1",
            owner: { runId: "r1" },
            capability: { kind: "tool", name: "bash" },
            input: {},
          },
        },
        1,
      ),
      v27(
        {
          type: "call.requested",
          scope: { turnId: "wrun_1:turn_0", runId: "r1" },
          data: {
            callId: "c1",
            owner: { runId: "r1" },
            capability: { kind: "tool", name: "bash" },
            input: {},
          },
        },
        2,
      ),
      v27(
        {
          type: "call.requested",
          scope: { turnId: "wrun_1:turn_0", runId: "r1" },
          data: {
            callId: "c2",
            owner: { runId: "r1" },
            capability: { kind: "skill", name: "review" },
            input: { skill: "review" },
          },
        },
        3,
      ),
      v27(
        {
          type: "usage.recorded",
          scope: { turnId: "wrun_1:turn_0", runId: "r1" },
          data: {
            owner: { runId: "r1" },
            kind: "model",
            usage: {
              inputTokens: 100,
              outputTokens: 40,
              cacheReadTokens: 20,
              cacheWriteTokens: 0,
              costUsd: 0.001,
            },
          },
        },
        4,
      ),
      v27(
        {
          type: "model.settled",
          scope: { turnId: "wrun_1:turn_0" },
          data: { runId: "r1", outcome: "completed", finishReason: "tool-calls" },
        },
        5,
      ),
      v27(
        {
          type: "model.requested",
          data: { runId: "r2", owner: { turnId: "wrun_1:turn_0" } },
        },
        6,
      ),
      v27(
        {
          type: "usage.recorded",
          data: {
            owner: { runId: "r2" },
            kind: "model",
            usage: {
              inputTokens: 150,
              outputTokens: 60,
              cacheReadTokens: 0,
              cacheWriteTokens: 0,
              costUsd: 0.002,
            },
          },
        },
        7,
      ),
      v27(
        {
          type: "model.settled",
          data: { runId: "r2", outcome: "completed", finishReason: "stop" },
        },
        8,
      ),
    ];

    const map = extractTurnDetailsMap(events);
    const details = map.get("wrun_1:turn_0");
    assert.ok(details);
    assert.equal(details.stepCount, 2);
    assert.equal(details.toolCount, 2);
    assert.equal(details.finishReason, "stop");
    assert.equal(details.inputTokens, 250);
    assert.equal(details.outputTokens, 100);
    assert.equal(details.cacheReadTokens, 20);
    assert.ok(Math.abs(details.costUsd - 0.003) < 1e-9);
  });
});
