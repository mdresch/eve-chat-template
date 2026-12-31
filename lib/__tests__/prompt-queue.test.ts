import assert from "node:assert/strict";
import test, { describe } from "node:test";
import {
  canDispatchQueuedPrompt,
  dequeuePrompt,
  enqueuePrompt,
  getPromptQueueStatusLabel,
  removeQueuedPrompt,
  requeuePromptAtFront,
  type QueuedPrompt,
} from "../chat/prompt-queue.ts";

describe("lib/chat/prompt-queue", () => {
  const readyState = {
    queueLength: 1,
    isDispatching: false,
    isPaused: false,
    isBusy: false,
    isFinalizing: false,
    isDisabled: false,
    isWaitingForInput: false,
    hasPendingUserMessage: false,
    isLoadingChat: false,
    controllerReady: true,
  };

  test("enqueues, dequeues in FIFO order, preserves templateMeta, and removes by id", () => {
    const first: QueuedPrompt = {
      id: "q1",
      text: "First prompt",
      templateMeta: {
        templateSlug: "scorecard",
        templateName: "Scorecard",
        versionNumber: 1,
        variant: "active",
        plannedSteps: [],
        toolCalls: [],
        followUps: [],
      },
      attachments: [
        {
          id: "a1",
          attachmentId: "att-1",
          title: "Brief.pdf",
          sizeBytes: 2_048_000,
          pageOrRowCount: 12,
          parseStatus: "ready",
          source: "upload",
        },
      ],
    };
    const second: QueuedPrompt = { id: "q2", text: "Second prompt" };

    let queue = enqueuePrompt([], first);
    queue = enqueuePrompt(queue, second);
    assert.equal(queue.length, 2);

    const { next, rest } = dequeuePrompt(queue);
    assert.deepEqual(next, first);
    assert.deepEqual(rest, [second]);

    const requeued = requeuePromptAtFront(rest, first);
    assert.deepEqual(
      requeued.map((item) => item.id),
      ["q1", "q2"],
    );

    // Deduplicates by id when requeueing an existing item
    const deduped = requeuePromptAtFront(requeued, first);
    assert.deepEqual(
      deduped.map((item) => item.id),
      ["q1", "q2"],
    );

    assert.deepEqual(
      removeQueuedPrompt(deduped, "q1").map((item) => item.id),
      ["q2"],
    );
    assert.deepEqual(dequeuePrompt([]), { next: null, rest: [] });
  });

  test("canDispatchQueuedPrompt enforces every blocking guard", () => {
    assert.equal(canDispatchQueuedPrompt(readyState), true);

    const blockedKeys: Array<keyof typeof readyState> = [
      "isDispatching",
      "isPaused",
      "isBusy",
      "isFinalizing",
      "isDisabled",
      "isWaitingForInput",
      "hasPendingUserMessage",
      "isLoadingChat",
    ];
    for (const key of blockedKeys) {
      assert.equal(
        canDispatchQueuedPrompt({ ...readyState, [key]: true }),
        false,
        `Expected ${key}=true to block dispatch`,
      );
    }

    assert.equal(
      canDispatchQueuedPrompt({ ...readyState, queueLength: 0 }),
      false,
    );
    assert.equal(
      canDispatchQueuedPrompt({ ...readyState, controllerReady: false }),
      false,
    );
  });

  test("getPromptQueueStatusLabel prioritizes paused, waiting, finalizing, and dispatching", () => {
    assert.equal(
      getPromptQueueStatusLabel({
        isDisabled: false,
        pausedReason: "last send failed — retry when ready",
      }),
      "Paused — last send failed — retry when ready",
    );
    assert.equal(
      getPromptQueueStatusLabel({
        isDisabled: false,
        isWaitingForInput: true,
      }),
      "Paused — answer eve's question first",
    );
    assert.equal(
      getPromptQueueStatusLabel({
        isDisabled: true,
        disabledReason: "Connect Linear",
      }),
      "Paused — resolve action above first",
    );
    assert.equal(
      getPromptQueueStatusLabel({ isDisabled: false, isFinalizing: true }),
      "Saving previous turn...",
    );
    assert.equal(
      getPromptQueueStatusLabel({ isDisabled: false, isDispatching: true }),
      "Sending next prompt...",
    );
    assert.equal(
      getPromptQueueStatusLabel({ isDisabled: false }),
      "Sends automatically in sequence (FIFO)",
    );
  });
});
