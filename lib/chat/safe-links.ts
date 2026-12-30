import type { SessionStreamEvent } from "eve/client";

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
  events: readonly SessionStreamEvent[],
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
  const runIdToTurnId = new Map<string, string>();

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
    if (event.type === "model.requested") {
      const turnId =
        "turnId" in event.data.owner
          ? event.data.owner.turnId
          : event.scope?.turnId;
      if (turnId) {
        runIdToTurnId.set(event.data.runId, turnId);
      }
    } else if (event.type === "model.settled") {
      const turnId =
        event.scope?.turnId ?? runIdToTurnId.get(event.data.runId);
      if (turnId) {
        const entry = getEntry(turnId);
        entry.stepCount += 1;
        if (event.data.finishReason) {
          entry.finishReason = event.data.finishReason;
        }
      }
    } else if (event.type === "call.requested") {
      const owner = event.data.owner;
      const turnId =
        event.scope?.turnId ??
        ("turnId" in owner
          ? owner.turnId
          : "runId" in owner
            ? runIdToTurnId.get(owner.runId)
            : undefined);
      if (turnId) {
        const entry = getEntry(turnId);
        const callId = event.data.callId;
        if (callId && !entry.seenCalls.has(callId)) {
          entry.seenCalls.add(callId);
          entry.toolCount += 1;
        }
      }
    } else if (event.type === "usage.recorded") {
      const owner = event.data.owner;
      const turnId =
        event.scope?.turnId ??
        (owner && "runId" in owner ? runIdToTurnId.get(owner.runId) : undefined);
      if (turnId && event.data.usage) {
        const entry = getEntry(turnId);
        entry.inputTokens += event.data.usage.inputTokens ?? 0;
        entry.outputTokens += event.data.usage.outputTokens ?? 0;
        entry.cacheReadTokens += event.data.usage.cacheReadTokens ?? 0;
        entry.costUsd += event.data.usage.costUsd ?? 0;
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
