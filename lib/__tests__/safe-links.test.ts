import assert from "node:assert/strict";
import test, { describe } from "node:test";
import type { HandleMessageStreamEvent } from "eve/client";
import {
  buildVsCodeSandboxHref,
  extractTurnDetailsMap,
  isSafeExternalUrl,
} from "../chat/safe-links.ts";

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

  test("extractTurnDetailsMap aggregates steps, deduplicated tool calls, tokens, and cost", () => {
    const events: HandleMessageStreamEvent[] = [
      {
        type: "actions.requested",
        data: {
          sequence: 0,
          stepIndex: 0,
          turnId: "wrun_1:turn_0",
          actions: [
            { kind: "tool-call", callId: "c1", toolName: "bash", input: {} },
            { kind: "tool-call", callId: "c1", toolName: "bash", input: {} },
            { kind: "load-skill", callId: "c2", input: { skill: "review" } },
          ],
        },
      },
      {
        type: "step.completed",
        data: {
          sequence: 0,
          stepIndex: 0,
          turnId: "wrun_1:turn_0",
          finishReason: "tool-calls",
          usage: {
            inputTokens: 100,
            outputTokens: 40,
            cacheReadTokens: 20,
            costUsd: 0.001,
          },
        },
      },
      {
        type: "step.completed",
        data: {
          sequence: 0,
          stepIndex: 1,
          turnId: "wrun_1:turn_0",
          finishReason: "stop",
          usage: {
            inputTokens: 150,
            outputTokens: 60,
            costUsd: 0.002,
          },
        },
      },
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
