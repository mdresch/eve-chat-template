import type { SessionStreamEvent } from "eve/client";

/**
 * Runtime guard distinguishing eve v27 `SessionStreamEvent` records (which
 * always carry `meta.position: { line, index }`) from pre-v27 legacy rows.
 */
export function isV27SessionStreamEvent(
  value: unknown,
): value is SessionStreamEvent {
  if (!value || typeof value !== "object") {
    return false;
  }
  const candidate = value as {
    type?: unknown;
    meta?: { position?: { line?: unknown; index?: unknown } };
  };
  return (
    typeof candidate.type === "string" &&
    typeof candidate.meta?.position?.line === "number" &&
    typeof candidate.meta?.position?.index === "number"
  );
}

export function isChatTurnSettledEvent(event: SessionStreamEvent): boolean {
  return (
    event.type === "turn.settled" ||
    event.type === "turn.paused" ||
    event.type === "delivery.settled" ||
    event.type === "session.ended" ||
    event.type === "interaction.opened"
  );
}

export function isStreamTurnBoundaryEvent(event: SessionStreamEvent): boolean {
  return (
    event.type === "turn.settled" ||
    event.type === "turn.paused" ||
    event.type === "session.ended" ||
    event.type === "interaction.opened"
  );
}

export function extractLastStreamIndex(
  events: readonly SessionStreamEvent[],
): number {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index];
    if (!event) {
      continue;
    }
    if (typeof event.meta?.next === "number") {
      return event.meta.next;
    }
    if (typeof event.meta?.position?.line === "number") {
      return event.meta.position.line + 1;
    }
  }
  return 0;
}
