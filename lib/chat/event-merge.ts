import type { HandleMessageStreamEvent } from "eve/client";

function canonicalizeValue(value: unknown): unknown {
  if (value === null || typeof value !== "object") {
    return value;
  }

  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeValue(item));
  }

  const record = value as Record<string, unknown>;
  const sorted: Record<string, unknown> = {};
  const keys = Object.keys(record).sort();

  for (const key of keys) {
    const entry = record[key];
    if (entry !== undefined) {
      sorted[key] = canonicalizeValue(entry);
    }
  }

  return sorted;
}

/**
 * Produces a deterministic JSON string with lexicographically sorted object
 * keys so events loaded from Postgres `jsonb` compare identically to live JS
 * stream events.
 */
export function canonicalJsonStringify(value: unknown): string {
  return JSON.stringify(canonicalizeValue(value));
}

export function getStreamEventSignature(event: HandleMessageStreamEvent): string {
  return canonicalJsonStringify(event);
}

export function appendUniqueStreamEvent(
  events: readonly HandleMessageStreamEvent[],
  event: HandleMessageStreamEvent,
  seenKeys: Set<string>,
): HandleMessageStreamEvent[] {
  const key = getStreamEventSignature(event);

  if (seenKeys.has(key)) {
    return events as HandleMessageStreamEvent[];
  }

  seenKeys.add(key);

  return [...events, event];
}

export function mergeStreamEventLogs(
  events: readonly HandleMessageStreamEvent[],
  streamedEvents: readonly HandleMessageStreamEvent[],
): HandleMessageStreamEvent[] {
  if (streamedEvents.length === 0) {
    return events as HandleMessageStreamEvent[];
  }

  let merged: HandleMessageStreamEvent[] = [...events];
  const seenKeys = new Set(merged.map(getStreamEventSignature));

  for (const event of streamedEvents) {
    const next = appendUniqueStreamEvent(merged, event, seenKeys);

    if (next !== merged) {
      merged = next;
    }
  }

  return merged;
}

type StepSanitizeState = {
  completedMessages: string[];
  completedReasonings: string[];
  hasTerminalMessageCompleted: boolean;
  hasMessageCompletedInSegment: boolean;
  hasReasoningCompletedInSegment: boolean;
};

function getOrCreateStepState(
  states: Map<string, StepSanitizeState>,
  key: string,
): StepSanitizeState {
  let state = states.get(key);
  if (!state) {
    state = {
      completedMessages: [],
      completedReasonings: [],
      hasTerminalMessageCompleted: false,
      hasMessageCompletedInSegment: false,
      hasReasoningCompletedInSegment: false,
    };
    states.set(key, state);
  }
  return state;
}

function getEventTurnAndStep(event: HandleMessageStreamEvent): {
  turnId: string | undefined;
  stepIndex: number | undefined;
} {
  if (!("data" in event) || typeof event.data !== "object" || !event.data) {
    return { turnId: undefined, stepIndex: undefined };
  }
  const data = event.data as { turnId?: unknown; stepIndex?: unknown };
  return {
    turnId: typeof data.turnId === "string" ? data.turnId : undefined,
    stepIndex: typeof data.stepIndex === "number" ? data.stepIndex : undefined,
  };
}

/**
 * Deduplicates canonical event duplicates and drops stale/replayed text or
 * reasoning deltas that arrive after a message/turn has already completed so
 * eve's defaultMessageReducer cannot append duplicate assistant text parts.
 */
export function sanitizeEventsForReducer(
  events: readonly HandleMessageStreamEvent[],
): HandleMessageStreamEvent[] {
  const result: HandleMessageStreamEvent[] = [];
  const seenKeys = new Set<string>();
  const completedTurns = new Set<string>();
  const stepStates = new Map<string, StepSanitizeState>();

  for (const event of events) {
    const key = getStreamEventSignature(event);
    if (seenKeys.has(key)) {
      continue;
    }
    seenKeys.add(key);

    const { turnId, stepIndex } = getEventTurnAndStep(event);
    const stepKey =
      turnId !== undefined && stepIndex !== undefined
        ? `${turnId}:${stepIndex}`
        : undefined;

    switch (event.type) {
      case "message.appended": {
        if (turnId !== undefined && completedTurns.has(turnId)) {
          continue;
        }
        if (stepKey !== undefined) {
          const state = stepStates.get(stepKey);
          if (state) {
            if (state.hasTerminalMessageCompleted) {
              continue;
            }
            if (
              state.hasMessageCompletedInSegment &&
              state.completedMessages.some((msg) =>
                msg.startsWith(event.data.messageSoFar),
              )
            ) {
              continue;
            }
          }
        }
        break;
      }
      case "message.completed": {
        if (turnId !== undefined && completedTurns.has(turnId)) {
          continue;
        }
        if (stepKey !== undefined) {
          const state = getOrCreateStepState(stepStates, stepKey);
          if (
            event.data.message !== null &&
            state.completedMessages.includes(event.data.message)
          ) {
            continue;
          }
          if (event.data.message !== null) {
            state.completedMessages.push(event.data.message);
          }
          state.hasMessageCompletedInSegment = true;
          if (event.data.finishReason !== "tool-calls") {
            state.hasTerminalMessageCompleted = true;
          }
        }
        break;
      }
      case "reasoning.appended": {
        if (turnId !== undefined && completedTurns.has(turnId)) {
          continue;
        }
        if (stepKey !== undefined) {
          const state = stepStates.get(stepKey);
          if (state) {
            if (state.hasTerminalMessageCompleted) {
              continue;
            }
            if (
              state.hasReasoningCompletedInSegment &&
              state.completedReasonings.some((reasoning) =>
                reasoning.startsWith(event.data.reasoningSoFar),
              )
            ) {
              continue;
            }
          }
        }
        break;
      }
      case "reasoning.completed": {
        if (turnId !== undefined && completedTurns.has(turnId)) {
          continue;
        }
        if (stepKey !== undefined) {
          const state = getOrCreateStepState(stepStates, stepKey);
          if (state.completedReasonings.includes(event.data.reasoning)) {
            continue;
          }
          state.completedReasonings.push(event.data.reasoning);
          state.hasReasoningCompletedInSegment = true;
        }
        break;
      }
      case "actions.requested":
      case "action.result": {
        if (stepKey !== undefined) {
          const state = stepStates.get(stepKey);
          if (state && !state.hasTerminalMessageCompleted) {
            state.hasMessageCompletedInSegment = false;
            state.hasReasoningCompletedInSegment = false;
          }
        }
        break;
      }
      case "step.completed": {
        if (stepKey !== undefined) {
          const state = getOrCreateStepState(stepStates, stepKey);
          state.hasTerminalMessageCompleted = true;
        }
        break;
      }
      case "turn.completed":
      case "turn.cancelled": {
        if (turnId !== undefined) {
          completedTurns.add(turnId);
        }
        break;
      }
      default:
        break;
    }

    result.push(event);
  }

  return result;
}
