import type { TemplateExecutionMetadata } from "../templates/execution.ts";
import type { ComposerAttachment } from "./attachments.ts";

export type QueuedPrompt = {
  readonly id: string;
  readonly text: string;
  readonly templateMeta?: TemplateExecutionMetadata;
  readonly attachments?: readonly ComposerAttachment[];
};

export function enqueuePrompt(
  queue: readonly QueuedPrompt[],
  item: QueuedPrompt,
): QueuedPrompt[] {
  return [...queue, item];
}

export function dequeuePrompt(queue: readonly QueuedPrompt[]): {
  readonly next: QueuedPrompt | null;
  readonly rest: QueuedPrompt[];
} {
  if (queue.length === 0) {
    return { next: null, rest: [] };
  }
  return {
    next: queue[0]!,
    rest: queue.slice(1),
  };
}

export function requeuePromptAtFront(
  queue: readonly QueuedPrompt[],
  item: QueuedPrompt,
): QueuedPrompt[] {
  const withoutDuplicate = queue.filter((entry) => entry.id !== item.id);
  return [item, ...withoutDuplicate];
}

export function removeQueuedPrompt(
  queue: readonly QueuedPrompt[],
  id: string,
): QueuedPrompt[] {
  return queue.filter((entry) => entry.id !== id);
}

export function canDispatchQueuedPrompt(state: {
  readonly queueLength: number;
  readonly isDispatching: boolean;
  readonly isPaused: boolean;
  readonly isBusy: boolean;
  readonly isFinalizing: boolean;
  readonly isDisabled: boolean;
  readonly isWaitingForInput: boolean;
  readonly hasPendingUserMessage: boolean;
  readonly isLoadingChat: boolean;
  readonly controllerReady: boolean;
}): boolean {
  if (state.queueLength === 0) return false;
  if (state.isDispatching) return false;
  if (state.isPaused) return false;
  if (state.isBusy) return false;
  if (state.isFinalizing) return false;
  if (state.isDisabled) return false;
  if (state.isWaitingForInput) return false;
  if (state.hasPendingUserMessage) return false;
  if (state.isLoadingChat) return false;
  if (!state.controllerReady) return false;
  return true;
}

export function getPromptQueueStatusLabel(state: {
  readonly isWaitingForInput?: boolean;
  readonly isDisabled: boolean;
  readonly disabledReason?: string;
  readonly isFinalizing?: boolean;
  readonly isDispatching?: boolean;
  readonly pausedReason?: string | null;
}): string {
  if (state.pausedReason) {
    return `Paused — ${state.pausedReason}`;
  }
  if (state.isWaitingForInput) {
    return "Paused — answer eve's question first";
  }
  if (state.isDisabled && state.disabledReason) {
    return "Paused — resolve action above first";
  }
  if (state.isFinalizing) {
    return "Saving previous turn...";
  }
  if (state.isDispatching) {
    return "Sending next prompt...";
  }
  return "Sends automatically in sequence (FIFO)";
}
