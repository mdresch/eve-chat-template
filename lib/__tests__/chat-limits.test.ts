import assert from "node:assert/strict";
import test, { describe } from "node:test";
import {
  CHAT_MESSAGE_COUNTER_THRESHOLD_RATIO,
  MAX_CHAT_MESSAGE_CHARS,
  assertChatMessageLength,
  getChatMessageLength,
  getChatMessageLengthError,
} from "../chat/limits.ts";

describe("lib/chat/limits", () => {
  test("exports 100,000 max length and 80% counter threshold", () => {
    assert.equal(MAX_CHAT_MESSAGE_CHARS, 100_000);
    assert.equal(CHAT_MESSAGE_COUNTER_THRESHOLD_RATIO, 0.8);
  });

  test("counts Unicode surrogate pairs as single characters", () => {
    assert.equal(getChatMessageLength("a😀b"), 3);
    assert.equal(getChatMessageLength("🚀🔥✅"), 3);
  });

  test("allows messages up to exactly MAX_CHAT_MESSAGE_CHARS and trims outer whitespace", () => {
    const exact = "x".repeat(MAX_CHAT_MESSAGE_CHARS);
    assert.equal(getChatMessageLengthError(exact), null);
    assert.equal(getChatMessageLengthError(`  \n${exact}\t  `), null);
    assert.doesNotThrow(() => assertChatMessageLength(exact));
  });

  test("rejects messages exceeding MAX_CHAT_MESSAGE_CHARS with formatted error", () => {
    const tooLong = "x".repeat(MAX_CHAT_MESSAGE_CHARS + 1);
    const error = getChatMessageLengthError(tooLong);
    const expectedMessage = `Messages must be ${MAX_CHAT_MESSAGE_CHARS.toLocaleString()} characters or fewer.`;
    assert.equal(error, expectedMessage);
    assert.throws(
      () => assertChatMessageLength(tooLong),
      { message: expectedMessage },
    );
  });
});
