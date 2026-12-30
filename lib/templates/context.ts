import type { SessionStreamEvent } from "eve/client";
import type { Viewer } from "../chat/types.ts";

const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const MAX_TOOL_SUMMARY_CHARS = 500;

export type TemplateContext = {
  readonly user: {
    readonly name: string;
    readonly email: string;
  };
  readonly chat: {
    readonly id: string;
    readonly title: string;
  };
  readonly turn: {
    readonly lastAssistantText: string;
    readonly messageCount: number;
  };
  readonly tool_result: {
    readonly summary: string;
    readonly lastToolName: string;
    readonly status: string;
  };
  readonly connections: {
    readonly enabled: readonly string[];
  };
  readonly params: Record<string, unknown>;
};

export type BuildTemplateContextInput = {
  readonly viewer?: Pick<Viewer, "name" | "email"> | null;
  readonly chat?: {
    readonly id?: string | null;
    readonly title?: string | null;
  } | null;
  readonly events?: readonly SessionStreamEvent[];
  readonly enabledConnections?: readonly string[];
  readonly params?: Readonly<Record<string, unknown>>;
};

function truncateSummary(text: string): string {
  const normalized = text.trim();
  if (normalized.length <= MAX_TOOL_SUMMARY_CHARS) {
    return normalized;
  }
  return `${normalized.slice(0, MAX_TOOL_SUMMARY_CHARS)}…`;
}

function summarizeUnknownOutput(output: unknown): string {
  if (output === null || output === undefined) {
    return "";
  }
  if (typeof output === "string") {
    return truncateSummary(output);
  }
  try {
    return truncateSummary(JSON.stringify(output));
  } catch {
    return "";
  }
}

function sanitizeParams(
  params?: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  const clean: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
  if (!params) {
    return clean;
  }
  for (const key of Object.keys(params)) {
    if (
      !FORBIDDEN_KEYS.has(key) &&
      Object.prototype.hasOwnProperty.call(params, key)
    ) {
      clean[key] = params[key];
    }
  }
  return clean;
}

/**
 * Builds the read-only template evaluation context from viewer, chat, and
 * eve stream event state without exposing credentials or tokens.
 */
export function buildTemplateContext(
  input: BuildTemplateContextInput = {},
): TemplateContext {
  const events = input.events ?? [];
  const callNames = new Map<string, string>();
  let messageCount = 0;
  let lastAssistantText = "";
  let lastToolName = "";
  let toolStatus = "";
  let toolSummary = "";

  for (const event of events) {
    if (event.type === "call.requested") {
      if (event.data?.callId && event.data?.capability?.name) {
        callNames.set(event.data.callId, event.data.capability.name);
      }
    } else if (event.type === "delivery.consumed") {
      messageCount += 1;
    } else if (
      event.type === "content.completed" &&
      event.data?.kind === "text" &&
      event.data?.phase === "reply" &&
      typeof event.data?.value === "string" &&
      event.data.value.trim().length > 0
    ) {
      lastAssistantText = event.data.value;
      messageCount += 1;
    } else if (event.type === "call.settled") {
      toolStatus = event.data?.outcome ?? "completed";
      lastToolName = callNames.get(event.data?.callId) ?? "";

      if (event.data?.error?.message) {
        toolSummary = truncateSummary(event.data.error.message);
      } else {
        toolSummary = summarizeUnknownOutput(event.data?.output);
      }
    }
  }

  return {
    user: {
      name: input.viewer?.name ?? "",
      email: input.viewer?.email ?? "",
    },
    chat: {
      id: input.chat?.id ?? "",
      title: input.chat?.title ?? "",
    },
    turn: {
      lastAssistantText,
      messageCount,
    },
    tool_result: {
      summary: toolSummary,
      lastToolName,
      status: toolStatus,
    },
    connections: {
      enabled: [...(input.enabledConnections ?? [])],
    },
    params: sanitizeParams(input.params),
  };
}
