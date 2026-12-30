import assert from "node:assert/strict";
import test, { describe } from "node:test";
import type { SessionStreamEvent } from "eve/client";
import {
  canonicalJsonStringify,
  filterV27Events,
  getStreamEventSignature,
  mergeStreamEventLogs,
} from "../chat/event-merge.ts";
import {
  extractLastStreamIndex,
  isChatTurnSettledEvent,
  isStreamTurnBoundaryEvent,
  isV27SessionStreamEvent,
} from "../chat/events.ts";

function v27(
  event: Record<string, unknown>,
  line: number,
  index = 0,
  extraMeta?: { next?: number },
): SessionStreamEvent {
  return {
    ...event,
    meta: {
      at: "2026-12-30T00:00:00.000Z",
      position: { line, index },
      ...extraMeta,
    },
  } as SessionStreamEvent;
}

describe("lib/chat/event-merge", () => {
  test("canonicalJsonStringify normalizes object key ordering", () => {
    const a = { type: "content.delta", data: { delta: "Hi", partId: "p1" } };
    const b = { data: { partId: "p1", delta: "Hi" }, type: "content.delta" };
    assert.equal(canonicalJsonStringify(a), canonicalJsonStringify(b));
  });

  test("mergeStreamEventLogs deduplicates identical events by meta.position", () => {
    const fromPostgres = v27(
      {
        type: "content.delta",
        data: { partId: "p1", kind: "text", delta: "Hello" },
      },
      1,
      0,
    );

    const fromLiveStream = {
      meta: {
        position: { index: 0, line: 1 },
        at: "2026-12-30T00:00:00.000Z",
      },
      data: { delta: "Hello", kind: "text", partId: "p1" },
      type: "content.delta",
    } as SessionStreamEvent;

    assert.equal(
      getStreamEventSignature(fromPostgres),
      getStreamEventSignature(fromLiveStream),
    );
    const merged = mergeStreamEventLogs([fromPostgres], [fromLiveStream]);
    assert.equal(merged.length, 1);
  });

  test("isV27SessionStreamEvent and filterV27Events drop pre-v27 legacy rows", () => {
    const valid = v27(
      {
        type: "turn.started",
        data: { turnId: "t1", cause: { deliveryId: "d1" }, follows: null },
      },
      0,
    );
    const legacy = {
      type: "message.appended",
      data: { messageDelta: "Hi", messageSoFar: "Hi", sequence: 1, stepIndex: 0, turnId: "t1" },
      meta: { at: "2026-12-27T15:00:00.000Z" },
    };

    assert.equal(isV27SessionStreamEvent(valid), true);
    assert.equal(isV27SessionStreamEvent(legacy), false);
    assert.equal(isV27SessionStreamEvent(null), false);
    assert.deepEqual(filterV27Events([legacy, valid, null]), [valid]);
  });

  test("isChatTurnSettledEvent and isStreamTurnBoundaryEvent classify v27 events", () => {
    const settledTypes = [
      "turn.settled",
      "turn.paused",
      "delivery.settled",
      "session.ended",
      "interaction.opened",
    ] as const;

    for (const type of settledTypes) {
      assert.equal(
        isChatTurnSettledEvent(v27({ type, data: {} }, 1)),
        true,
        `Expected ${type} to be settled`,
      );
    }

    assert.equal(
      isStreamTurnBoundaryEvent(v27({ type: "delivery.settled", data: {} }, 1)),
      false,
    );
    assert.equal(
      isStreamTurnBoundaryEvent(v27({ type: "turn.paused", data: {} }, 1)),
      true,
    );
    assert.equal(
      isChatTurnSettledEvent(v27({ type: "turn.started", data: {} }, 0)),
      false,
    );
    assert.equal(
      isChatTurnSettledEvent(v27({ type: "content.delta", data: {} }, 0)),
      false,
    );
  });

  test("extractLastStreamIndex prefers meta.next and falls back to position.line + 1", () => {
    assert.equal(extractLastStreamIndex([]), 0);
    assert.equal(
      extractLastStreamIndex([v27({ type: "turn.started", data: {} }, 4)]),
      5,
    );
    assert.equal(
      extractLastStreamIndex([
        v27({ type: "turn.settled", data: {} }, 4, 0, { next: 9 }),
      ]),
      9,
    );
  });
});
