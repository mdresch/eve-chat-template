import type { SessionStreamEvent } from "eve/client";
import { isV27SessionStreamEvent } from "./events.ts";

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

export function getStreamEventSignature(event: SessionStreamEvent): string {
  const pos = event.meta?.position;
  if (typeof pos?.line === "number" && typeof pos?.index === "number") {
    return `pos:${pos.line}:${pos.index}:${event.type}`;
  }
  return canonicalJsonStringify(event);
}

export function appendUniqueStreamEvent(
  events: readonly SessionStreamEvent[],
  event: SessionStreamEvent,
  seenKeys: Set<string>,
): SessionStreamEvent[] {
  const key = getStreamEventSignature(event);

  if (seenKeys.has(key)) {
    return events as SessionStreamEvent[];
  }

  seenKeys.add(key);

  return [...events, event];
}

export function mergeStreamEventLogs(
  events: readonly SessionStreamEvent[],
  streamedEvents: readonly SessionStreamEvent[],
): SessionStreamEvent[] {
  if (streamedEvents.length === 0) {
    return events as SessionStreamEvent[];
  }

  let merged: SessionStreamEvent[] = [...events];
  const seenKeys = new Set(merged.map(getStreamEventSignature));

  for (const event of streamedEvents) {
    const next = appendUniqueStreamEvent(merged, event, seenKeys);

    if (next !== merged) {
      merged = next;
    }
  }

  return merged;
}

/**
 * Filters a raw persisted event array down to valid eve v27
 * `SessionStreamEvent` entries, dropping pre-v27 legacy rows.
 */
export function filterV27Events(
  events: readonly unknown[],
): SessionStreamEvent[] {
  const valid: SessionStreamEvent[] = [];
  for (const event of events) {
    if (isV27SessionStreamEvent(event)) {
      valid.push(event);
    }
  }
  return valid;
}
