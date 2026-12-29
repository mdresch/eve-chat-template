import type { HandleMessageStreamEvent } from "eve/client";

const SAFE_RELATIVE_PATH = /^\/(?!\/)/;

/**
 * Allows only `https://` URLs and safe same-origin relative paths starting
 * with a single `/`. Rejects `javascript:`, `data:`, `http://`, and
 * protocol-relative `//` URLs.
 */
export function isSafeExternalUrl(href: string | undefined): boolean {
  if (!href || typeof href !== "string") {
    return false;
  }
  const trimmed = href.trim();
  if (trimmed.length === 0) {
    return false;
  }
  if (SAFE_RELATIVE_PATH.test(trimmed)) {
    return true;
  }
  try {
    const url = new URL(trimmed);
    return url.protocol === "https:";
  } catch {
    return false;
  }
}

export function buildVsCodeSandboxHref(
  containerName: string | null | undefined,
): string | null {
  if (!containerName || typeof containerName !== "string") {
    return null;
  }
  const trimmed = containerName.trim();
  if (trimmed.length === 0 || trimmed.startsWith("hv:")) {
    return null;
  }
  return `vscode://vscode-remote/attached-container+${encodeURIComponent(trimmed)}/workspace`;
}

export type TurnDetailsSummary = {
  readonly turnId: string;
  readonly stepCount: number;
  readonly toolCount: number;
  readonly finishReason?: string;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadTokens: number;
  readonly costUsd: number;
};

export function extractTurnDetailsMap(
  events: readonly HandleMessageStreamEvent[],
): Map<string, TurnDetailsSummary> {
  const map = new Map<
    string,
    {
      turnId: string;
      stepCount: number;
      toolCount: number;
      finishReason?: string;
      inputTokens: number;
      outputTokens: number;
      cacheReadTokens: number;
      costUsd: number;
      seenCalls: Set<string>;
    }
  >();

  const getEntry = (turnId: string) => {
    let entry = map.get(turnId);
    if (!entry) {
      entry = {
        turnId,
        stepCount: 0,
        toolCount: 0,
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        costUsd: 0,
        seenCalls: new Set(),
      };
      map.set(turnId, entry);
    }
    return entry;
  };

  for (const event of events) {
    if (event.type === "step.completed") {
      const entry = getEntry(event.data.turnId);
      entry.stepCount += 1;
      entry.finishReason = event.data.finishReason;
      if (event.data.usage) {
        entry.inputTokens += event.data.usage.inputTokens ?? 0;
        entry.outputTokens += event.data.usage.outputTokens ?? 0;
        entry.cacheReadTokens += event.data.usage.cacheReadTokens ?? 0;
        entry.costUsd += event.data.usage.costUsd ?? 0;
      }
    } else if (event.type === "actions.requested") {
      const entry = getEntry(event.data.turnId);
      if (Array.isArray(event.data.actions)) {
        for (const action of event.data.actions) {
          const callId =
            action && typeof action === "object" && "callId" in action
              ? String(action.callId)
              : "";
          if (callId && !entry.seenCalls.has(callId)) {
            entry.seenCalls.add(callId);
            entry.toolCount += 1;
          }
        }
      }
    }
  }

  const result = new Map<string, TurnDetailsSummary>();
  for (const [turnId, entry] of map.entries()) {
    result.set(turnId, {
      turnId: entry.turnId,
      stepCount: entry.stepCount,
      toolCount: entry.toolCount,
      finishReason: entry.finishReason,
      inputTokens: entry.inputTokens,
      outputTokens: entry.outputTokens,
      cacheReadTokens: entry.cacheReadTokens,
      costUsd: entry.costUsd,
    });
  }
  return result;
}
