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

export const CHAT_EVENT_DB_CHUNK_MAX_ROWS = 200;
export const CHAT_EVENT_DB_CHUNK_MAX_BYTES = 512 * 1024;
export const CHAT_EVENT_HTTP_CHUNK_MAX_ROWS = 200;
export const CHAT_EVENT_HTTP_CHUNK_MAX_BYTES = 1_500_000;

export function chunkByCountAndBytes<T>(
  items: readonly T[],
  options: {
    readonly maxItems: number;
    readonly maxBytes: number;
    readonly estimateBytes: (item: T) => number;
  },
): T[][] {
  if (items.length === 0) {
    return [];
  }

  const maxItems = Math.max(1, options.maxItems);
  const maxBytes = Math.max(1, options.maxBytes);
  const chunks: T[][] = [];
  let current: T[] = [];
  let currentBytes = 0;

  for (const item of items) {
    const itemBytes = Math.max(0, options.estimateBytes(item));
    if (
      current.length >= maxItems ||
      (current.length > 0 && currentBytes + itemBytes > maxBytes)
    ) {
      chunks.push(current);
      current = [];
      currentBytes = 0;
    }
    current.push(item);
    currentBytes += itemBytes;
  }

  if (current.length > 0) {
    chunks.push(current);
  }

  return chunks;
}

export function resolveSnapshotDeltaStartIndex<T>(
  events: readonly T[],
  prev: { readonly count: number; readonly tailSignature: string | null },
  getSignature: (event: T) => string,
): number {
  if (prev.count <= 0 || events.length < prev.count) {
    return 0;
  }
  if (prev.tailSignature === null) {
    return prev.count;
  }
  const tailEvent = events[prev.count - 1];
  if (tailEvent === undefined) {
    return 0;
  }
  return getSignature(tailEvent) === prev.tailSignature ? prev.count : 0;
}

export function shouldResumeSavedChat(
  chat:
    | {
        readonly events: readonly SessionStreamEvent[];
        readonly pendingUserMessage?: string | null;
        readonly session?: { readonly sessionId?: string } | null;
      }
    | null
    | undefined,
): boolean {
  if (!chat?.session?.sessionId) {
    return false;
  }
  if (typeof chat.pendingUserMessage === "string" && chat.pendingUserMessage.trim().length > 0) {
    return true;
  }
  if (chat.events.length === 0) {
    return true;
  }
  const lastEvent = chat.events[chat.events.length - 1];
  return lastEvent ? !isChatTurnSettledEvent(lastEvent) : false;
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
