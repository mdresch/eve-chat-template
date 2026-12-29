import assert from "node:assert/strict";
import test, { describe } from "node:test";
import type { HandleMessageStreamEvent } from "eve/client";
import {
  mergeStreamEventLogs,
  sanitizeEventsForReducer,
} from "../chat/event-merge.ts";
import { isChatTurnSettledEvent } from "../chat/events.ts";

describe("lib/chat/event-merge", () => {
  test("mergeStreamEventLogs deduplicates identical events with reordered keys", () => {
    const fromPostgres = {
      type: "message.appended",
      data: {
        messageDelta: "Hello",
        messageSoFar: "Hello",
        sequence: 1,
        stepIndex: 0,
        turnId: "wrun_1:turn_1",
      },
      meta: { at: "2026-12-27T15:00:00.000Z" },
    } as HandleMessageStreamEvent;

    // Simulate live JS event with different key order (as Postgres jsonb reorders keys)
    const fromLiveStream = {
      meta: { at: "2026-12-27T15:00:00.000Z" },
      data: {
        turnId: "wrun_1:turn_1",
        stepIndex: 0,
        sequence: 1,
        messageSoFar: "Hello",
        messageDelta: "Hello",
      },
      type: "message.appended",
    } as HandleMessageStreamEvent;

    const merged = mergeStreamEventLogs([fromPostgres], [fromLiveStream]);
    assert.equal(merged.length, 1);
  });

  test("sanitizeEventsForReducer drops replayed truncated message.appended after message.completed", () => {
    const fullText =
      "Here are some potential enhancements for eve Chat Templates:\n\n{{tool_result.summary}} and more.";
    const truncatedPrefix =
      "Here are some potential enhancements for eve Chat Templates:\n\n{{tool_result.summary";

    const events: HandleMessageStreamEvent[] = [
      {
        type: "turn.started",
        data: { sequence: 1, turnId: "wrun_1:turn_1" },
      },
      {
        type: "message.appended",
        data: {
          sequence: 1,
          stepIndex: 0,
          turnId: "wrun_1:turn_1",
          messageDelta: fullText,
          messageSoFar: fullText,
        },
      },
      {
        type: "message.completed",
        data: {
          sequence: 1,
          stepIndex: 0,
          turnId: "wrun_1:turn_1",
          finishReason: "stop",
          message: fullText,
        },
      },
      // Replayed truncated delta from a stale/duplicate stream or snapshot
      {
        type: "message.appended",
        data: {
          sequence: 1,
          stepIndex: 0,
          turnId: "wrun_1:turn_1",
          messageDelta: truncatedPrefix,
          messageSoFar: truncatedPrefix,
        },
      },
    ];

    const sanitized = sanitizeEventsForReducer(events);
    assert.equal(sanitized.length, 3);
    assert.deepEqual(
      sanitized.map((e) => e.type),
      ["turn.started", "message.appended", "message.completed"],
    );
  });

  test("sanitizeEventsForReducer drops duplicate message.completed and stale deltas after turn.completed", () => {
    const events: HandleMessageStreamEvent[] = [
      {
        type: "turn.started",
        data: { sequence: 1, turnId: "wrun_1:turn_1" },
      },
      {
        type: "message.appended",
        data: {
          sequence: 1,
          stepIndex: 0,
          turnId: "wrun_1:turn_1",
          messageDelta: "Done",
          messageSoFar: "Done",
        },
      },
      {
        type: "message.completed",
        data: {
          sequence: 1,
          stepIndex: 0,
          turnId: "wrun_1:turn_1",
          finishReason: "stop",
          message: "Done",
        },
      },
      {
        type: "turn.completed",
        data: { sequence: 1, turnId: "wrun_1:turn_1" },
      },
      // Duplicate message.completed with different finishReason or stale timestamp
      {
        type: "message.completed",
        data: {
          sequence: 1,
          stepIndex: 0,
          turnId: "wrun_1:turn_1",
          finishReason: "stop",
          message: "Done",
        },
        meta: { at: "2026-12-27T15:00:05.000Z" },
      },
      // Stale delta after turn completion
      {
        type: "message.appended",
        data: {
          sequence: 1,
          stepIndex: 0,
          turnId: "wrun_1:turn_1",
          messageDelta: "Stale",
          messageSoFar: "Stale",
        },
      },
    ];

    const sanitized = sanitizeEventsForReducer(events);
    assert.deepEqual(
      sanitized.map((e) => e.type),
      ["turn.started", "message.appended", "message.completed", "turn.completed"],
    );
  });

  test("sanitizeEventsForReducer preserves legitimate multi-segment assistant text within one step", () => {
    const events: HandleMessageStreamEvent[] = [
      {
        type: "turn.started",
        data: { sequence: 1, turnId: "wrun_1:turn_1" },
      },
      {
        type: "message.appended",
        data: {
          sequence: 1,
          stepIndex: 0,
          turnId: "wrun_1:turn_1",
          messageDelta: "Let me check.",
          messageSoFar: "Let me check.",
        },
      },
      {
        type: "message.completed",
        data: {
          sequence: 1,
          stepIndex: 0,
          turnId: "wrun_1:turn_1",
          finishReason: "tool-calls",
          message: "Let me check.",
        },
      },
      {
        type: "actions.requested",
        data: {
          sequence: 1,
          stepIndex: 0,
          turnId: "wrun_1:turn_1",
          actions: [
            {
              kind: "tool-call",
              callId: "call-1",
              toolName: "bash",
              input: { command: "ls" },
            },
          ],
        },
      },
      {
        type: "action.result",
        data: {
          sequence: 1,
          stepIndex: 0,
          turnId: "wrun_1:turn_1",
          status: "completed",
          result: {
            kind: "tool-result",
            callId: "call-1",
            toolName: "bash",
            output: "ok",
          },
        },
      },
      {
        type: "message.appended",
        data: {
          sequence: 1,
          stepIndex: 0,
          turnId: "wrun_1:turn_1",
          messageDelta: "All good.",
          messageSoFar: "All good.",
        },
      },
      {
        type: "message.completed",
        data: {
          sequence: 1,
          stepIndex: 0,
          turnId: "wrun_1:turn_1",
          finishReason: "stop",
          message: "All good.",
        },
      },
    ];

    const sanitized = sanitizeEventsForReducer(events);
    assert.equal(sanitized.length, 7);
    assert.deepEqual(
      sanitized.map((e) => e.type),
      [
        "turn.started",
        "message.appended",
        "message.completed",
        "actions.requested",
        "action.result",
        "message.appended",
        "message.completed",
      ],
    );
  });

  test("sanitizeEventsForReducer drops replayed reasoning.appended and duplicate reasoning.completed", () => {
    const events: HandleMessageStreamEvent[] = [
      {
        type: "turn.started",
        data: { sequence: 1, turnId: "wrun_1:turn_1" },
      },
      {
        type: "reasoning.appended",
        data: {
          sequence: 1,
          stepIndex: 0,
          turnId: "wrun_1:turn_1",
          reasoningDelta: "Thinking carefully.",
          reasoningSoFar: "Thinking carefully.",
        },
      },
      {
        type: "reasoning.completed",
        data: {
          sequence: 1,
          stepIndex: 0,
          turnId: "wrun_1:turn_1",
          reasoning: "Thinking carefully.",
        },
      },
      // Replayed truncated reasoning delta
      {
        type: "reasoning.appended",
        data: {
          sequence: 1,
          stepIndex: 0,
          turnId: "wrun_1:turn_1",
          reasoningDelta: "Thinking",
          reasoningSoFar: "Thinking",
        },
      },
      // Duplicate reasoning completed with meta
      {
        type: "reasoning.completed",
        data: {
          sequence: 1,
          stepIndex: 0,
          turnId: "wrun_1:turn_1",
          reasoning: "Thinking carefully.",
        },
        meta: { at: "2026-12-27T15:00:01.000Z" },
      },
    ];

    const sanitized = sanitizeEventsForReducer(events);
    assert.deepEqual(
      sanitized.map((e) => e.type),
      ["turn.started", "reasoning.appended", "reasoning.completed"],
    );
  });

  test("isChatTurnSettledEvent treats turn.cancelled and terminal events as settled", () => {
    const settledTypes = [
      "authorization.required",
      "session.completed",
      "session.failed",
      "session.waiting",
      "turn.cancelled",
      "turn.completed",
      "turn.failed",
    ] as const;

    for (const type of settledTypes) {
      assert.equal(
        isChatTurnSettledEvent({ type } as HandleMessageStreamEvent),
        true,
        `Expected ${type} to be settled`,
      );
    }

    assert.equal(
      isChatTurnSettledEvent({ type: "turn.started" } as HandleMessageStreamEvent),
      false,
    );
    assert.equal(
      isChatTurnSettledEvent({ type: "message.appended" } as HandleMessageStreamEvent),
      false,
    );
  });
});
