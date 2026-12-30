import assert from "node:assert/strict";
import test, { describe } from "node:test";
import {
  chunkByCountAndBytes,
  resolveSnapshotDeltaStartIndex,
  shouldResumeSavedChat,
} from "../chat/events.ts";

describe("chunkByCountAndBytes", () => {
  test("returns empty array for empty input", () => {
    const chunks = chunkByCountAndBytes([], {
      maxItems: 2,
      maxBytes: 100,
      estimateBytes: () => 10,
    });
    assert.deepEqual(chunks, []);
  });

  test("splits items when maxItems limit is reached", () => {
    const chunks = chunkByCountAndBytes([1, 2, 3, 4, 5], {
      maxItems: 2,
      maxBytes: 1_000,
      estimateBytes: () => 10,
    });
    assert.deepEqual(chunks, [[1, 2], [3, 4], [5]]);
  });

  test("splits items when maxBytes budget would be exceeded", () => {
    const items = [
      { id: "a", size: 60 },
      { id: "b", size: 60 },
      { id: "c", size: 30 },
      { id: "d", size: 20 },
    ];
    const chunks = chunkByCountAndBytes(items, {
      maxItems: 10,
      maxBytes: 100,
      estimateBytes: (item) => item.size,
    });
    assert.deepEqual(
      chunks.map((chunk) => chunk.map((item) => item.id)),
      [["a"], ["b", "c"], ["d"]],
    );
  });

  test("always places a single oversized item in its own chunk", () => {
    const items = [
      { id: "small1", size: 20 },
      { id: "huge", size: 500 },
      { id: "small2", size: 20 },
    ];
    const chunks = chunkByCountAndBytes(items, {
      maxItems: 10,
      maxBytes: 100,
      estimateBytes: (item) => item.size,
    });
    assert.deepEqual(
      chunks.map((chunk) => chunk.map((item) => item.id)),
      [["small1"], ["huge"], ["small2"]],
    );
  });
});

describe("resolveSnapshotDeltaStartIndex", () => {
  const sig = (event: string) => `sig:${event}`;

  test("returns prev.count when tail signature matches", () => {
    const startIndex = resolveSnapshotDeltaStartIndex(
      ["e0", "e1", "e2", "e3"],
      { count: 2, tailSignature: "sig:e1" },
      sig,
    );
    assert.equal(startIndex, 2);
  });

  test("returns prev.count when prev.tailSignature is null and count matches", () => {
    const startIndex = resolveSnapshotDeltaStartIndex(
      ["e0", "e1", "e2"],
      { count: 2, tailSignature: null },
      sig,
    );
    assert.equal(startIndex, 2);
  });

  test("falls back to 0 when tail signature mismatches", () => {
    const startIndex = resolveSnapshotDeltaStartIndex(
      ["e0", "modified", "e2"],
      { count: 2, tailSignature: "sig:e1" },
      sig,
    );
    assert.equal(startIndex, 0);
  });

  test("falls back to 0 when events length is shorter than prev.count", () => {
    const startIndex = resolveSnapshotDeltaStartIndex(
      ["e0"],
      { count: 2, tailSignature: "sig:e1" },
      sig,
    );
    assert.equal(startIndex, 0);
  });

  test("falls back to 0 when prev.count is 0", () => {
    const startIndex = resolveSnapshotDeltaStartIndex(
      ["e0", "e1"],
      { count: 0, tailSignature: null },
      sig,
    );
    assert.equal(startIndex, 0);
  });
});

describe("shouldResumeSavedChat", () => {
  const makeEvent = (type: string) =>
    ({ type } as unknown as Parameters<typeof shouldResumeSavedChat>[0] extends {
      readonly events: readonly (infer E)[];
    } | null | undefined
      ? E
      : never);

  test("returns false when chat or sessionId is missing", () => {
    assert.equal(shouldResumeSavedChat(null), false);
    assert.equal(shouldResumeSavedChat({ events: [], session: undefined }), false);
    assert.equal(shouldResumeSavedChat({ events: [], session: { sessionId: "" } }), false);
  });

  test("returns true when pendingUserMessage is present", () => {
    assert.equal(
      shouldResumeSavedChat({
        events: [makeEvent("turn.settled")],
        pendingUserMessage: "Hello",
        session: { sessionId: "s1" },
      }),
      true,
    );
  });

  test("returns true when session exists with no saved events", () => {
    assert.equal(
      shouldResumeSavedChat({
        events: [],
        session: { sessionId: "s1" },
      }),
      true,
    );
  });

  test("returns true when last event is not settled and false when settled", () => {
    assert.equal(
      shouldResumeSavedChat({
        events: [makeEvent("turn.started")],
        session: { sessionId: "s1" },
      }),
      true,
    );
    assert.equal(
      shouldResumeSavedChat({
        events: [makeEvent("turn.settled")],
        session: { sessionId: "s1" },
      }),
      false,
    );
    assert.equal(
      shouldResumeSavedChat({
        events: [makeEvent("session.ended")],
        session: { sessionId: "s1" },
      }),
      false,
    );
    assert.equal(
      shouldResumeSavedChat({
        events: [makeEvent("turn.paused")],
        session: { sessionId: "s1" },
      }),
      false,
    );
  });
});
