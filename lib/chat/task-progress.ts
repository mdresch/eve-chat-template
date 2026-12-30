import type { SessionStreamEvent } from "eve/client";

export type TaskStep = {
  id: string;
  title: string;
  detail?: string;
  status: "pending" | "in_progress" | "completed" | "failed";
};

function asRecord(value: unknown): Record<string, unknown> | undefined {
  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return undefined;
}

function readString(
  record: Record<string, unknown> | undefined,
  keys: readonly string[],
): string | undefined {
  if (!record) {
    return undefined;
  }
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim().length > 0) {
      return value;
    }
  }
  return undefined;
}

function truncateCommand(command: string): string {
  return command.length > 40 ? `${command.slice(0, 38)}…` : command;
}

function formatToolTitle(
  toolName: string | undefined,
  input?: Record<string, unknown>,
): { title: string; detail?: string } {
  switch (toolName) {
    case "bash": {
      const cmd = typeof input?.command === "string" ? input.command : "";
      return {
        title: "Running sandbox command",
        detail: cmd ? truncateCommand(cmd) : undefined,
      };
    }
    case "mxc_exec": {
      const cmd = typeof input?.command === "string" ? input.command : "";
      return {
        title: "Executing in Hyper-V VM",
        detail: cmd ? truncateCommand(cmd) : undefined,
      };
    }
    case "mxc_screenshot": {
      return {
        title: "Capturing Hyper-V screenshot",
        detail: "Guest desktop inspection",
      };
    }
    case "mxc_pool": {
      const action = typeof input?.action === "string" ? input.action : "";
      return {
        title: "Hyper-V pool management",
        detail: action || undefined,
      };
    }
    case "mxc_network": {
      const state = input?.state ? String(input.state) : "";
      return {
        title: "Hyper-V network toggle",
        detail: state || undefined,
      };
    }
    case "read_file": {
      const path = typeof input?.filePath === "string" ? input.filePath : "";
      return {
        title: "Reading file",
        detail: path || undefined,
      };
    }
    case "write_file": {
      const path = typeof input?.filePath === "string" ? input.filePath : "";
      return {
        title: "Writing file",
        detail: path || undefined,
      };
    }
    case "glob": {
      const pattern = typeof input?.pattern === "string" ? input.pattern : "";
      return {
        title: "Searching workspace files",
        detail: pattern || undefined,
      };
    }
    case "grep": {
      const pattern = typeof input?.pattern === "string" ? input.pattern : "";
      return {
        title: "Searching code (grep)",
        detail: pattern || undefined,
      };
    }
    case "web_search": {
      const query = typeof input?.query === "string" ? input.query : "";
      return {
        title: "Searching the web",
        detail: query ? `"${query}"` : undefined,
      };
    }
    case "web_fetch": {
      const url = typeof input?.url === "string" ? input.url : "";
      return {
        title: "Fetching URL",
        detail: url || undefined,
      };
    }
    default: {
      if (typeof toolName !== "string" || toolName.trim().length === 0) {
        return { title: "Running tool" };
      }
      const cleanName = toolName
        .replace(/[_-]+/g, " ")
        .replace(/\b\w/g, (c) => c.toUpperCase());
      return { title: cleanName };
    }
  }
}

function formatCapabilityTitle(
  capability:
    | {
        readonly kind?: string;
        readonly name?: string;
        readonly label?: string;
        readonly remote?: boolean;
      }
    | undefined,
  input?: Record<string, unknown>,
): { title: string; detail?: string } {
  switch (capability?.kind) {
    case "tool":
      return formatToolTitle(capability.name, input);
    case "skill":
      return {
        title: "Loading skill",
        detail:
          readString(input, ["skill", "name", "skillName"]) ??
          capability.name ??
          undefined,
      };
    case "agent":
      return {
        title: capability.remote ? "Running remote agent" : "Running subagent",
        detail: capability.label || capability.name || undefined,
      };
    default:
      return { title: "Running action" };
  }
}

export type PlannedStepInput = {
  readonly id: string;
  readonly title: string;
  readonly toolName?: string;
};

export function deriveTaskSteps(
  events: readonly SessionStreamEvent[],
  options?: {
    readonly awaitingNextTurn?: boolean;
    readonly plannedSteps?: readonly PlannedStepInput[];
  },
): TaskStep[] {
  const plannedSteps = options?.plannedSteps ?? [];

  // Find events in the latest turn
  let turnStartIndex = -1;
  for (let i = events.length - 1; i >= 0; i--) {
    if (events[i]?.type === "turn.started") {
      turnStartIndex = i;
      break;
    }
  }

  const turnEvents = turnStartIndex >= 0 ? events.slice(turnStartIndex) : events;
  const steps: TaskStep[] = [];

  let hasReasoning = false;
  let hasActions = false;
  let hasTextAppended = false;
  const isTurnSettled = turnEvents.some(
    (e) =>
      e.type === "turn.settled" ||
      e.type === "turn.paused" ||
      e.type === "session.ended" ||
      e.type === "interaction.opened",
  );

  // When a follow-up turn has been submitted but its `turn.started` event has
  // not arrived yet, do not render the previous settled turn's completed steps.
  if (options?.awaitingNextTurn && (events.length === 0 || isTurnSettled)) {
    return [
      {
        id: "initial",
        title: "Analyzing request & planning tasks",
        status: "in_progress",
      },
      ...plannedSteps.map((step) => ({
        id: step.id,
        title: step.title,
        status: "pending" as const,
      })),
    ];
  }

  const toolResults = new Map<
    string,
    { status: "completed" | "failed"; error?: string }
  >();
  const partKinds = new Map<string, string>();

  // Collect call settlements and turn progress flags first
  for (const event of turnEvents) {
    if (event.type === "call.settled") {
      const callId = event.data?.callId;
      if (callId) {
        const outcome = event.data?.outcome;
        const isFailed =
          outcome === "failed" ||
          outcome === "rejected" ||
          outcome === "abandoned";
        const errorMessage =
          typeof event.data?.error?.message === "string"
            ? event.data.error.message
            : undefined;
        toolResults.set(callId, {
          status: isFailed ? "failed" : "completed",
          error: errorMessage,
        });
      }
    } else if (event.type === "call.requested") {
      const cap = event.data?.capability;
      if (cap?.kind !== "control" && !cap?.hidden) {
        hasActions = true;
      }
    } else if (event.type === "content.delta") {
      const kind = event.data?.kind ?? partKinds.get(event.data?.partId);
      if (event.data?.partId && event.data?.kind) {
        partKinds.set(event.data.partId, event.data.kind);
      }
      if (kind === "reasoning") {
        hasReasoning = true;
      } else if (kind === "text") {
        hasTextAppended = true;
      }
    } else if (event.type === "content.completed") {
      if (event.data?.partId && event.data?.kind) {
        partKinds.set(event.data.partId, event.data.kind);
      }
      if (event.data?.kind === "reasoning") {
        hasReasoning = true;
      } else if (event.data?.kind === "text") {
        hasTextAppended = true;
      }
    }
  }

  // 1. Analysis / Planning stage
  if (hasReasoning) {
    steps.push({
      id: "analysis",
      title: "Analyzing request & planning tasks",
      status:
        hasActions || hasTextAppended || isTurnSettled
          ? "completed"
          : "in_progress",
    });
  }

  // 2. Call / Tool stages (deduplicated by callId)
  const actionStepIndices = new Map<string, number>();
  const matchedPlannedIndices = new Set<number>();
  let fallbackActionIndex = 0;

  for (const event of turnEvents) {
    if (event.type === "call.requested") {
      const capability = event.data?.capability;
      if (capability?.kind === "control" || capability?.hidden) {
        continue;
      }
      const callId =
        typeof event.data?.callId === "string" && event.data.callId.length > 0
          ? event.data.callId
          : `action-${fallbackActionIndex++}`;
      const callName =
        typeof capability?.name === "string" ? capability.name : undefined;
      if (callName && plannedSteps.length > 0) {
        const matchIndex = plannedSteps.findIndex(
          (planned, idx) =>
            !matchedPlannedIndices.has(idx) && planned.toolName === callName,
        );
        if (matchIndex !== -1) {
          matchedPlannedIndices.add(matchIndex);
        }
      }
      const res = toolResults.get(callId);
      const { title, detail } = formatCapabilityTitle(
        capability,
        asRecord(event.data?.input),
      );
      let status: TaskStep["status"] = "in_progress";
      if (res) {
        status = res.status;
      } else if (isTurnSettled) {
        status = "completed";
      }

      const step: TaskStep = {
        id: callId,
        title,
        detail: res?.error ? `Error: ${res.error}` : detail,
        status,
      };

      const existingIndex = actionStepIndices.get(callId);
      if (existingIndex !== undefined) {
        steps[existingIndex] = step;
      } else {
        actionStepIndices.set(callId, steps.length);
        steps.push(step);
      }
    }
  }

  // Fallback if no specific reasoning or actions yet
  if (steps.length === 0) {
    steps.push({
      id: "initial",
      title: "Analyzing request & planning tasks",
      status: isTurnSettled ? "completed" : "in_progress",
    });
  }

  // 3. Check for turn/model/session failure events
  let failureMessage: string | undefined;
  let isTurnFailed = false;
  for (const event of turnEvents) {
    if (
      (event.type === "turn.settled" && event.data?.outcome === "failed") ||
      (event.type === "model.settled" && event.data?.outcome === "failed") ||
      (event.type === "session.ended" && event.data?.outcome === "failed")
    ) {
      isTurnFailed = true;
      failureMessage = event.data?.error?.message || "Execution failed";
    }
  }

  // Append any unmatched planned steps from the originating template.
  if (plannedSteps.length > 0) {
    for (let i = 0; i < plannedSteps.length; i += 1) {
      if (matchedPlannedIndices.has(i)) {
        continue;
      }
      const planned = plannedSteps[i]!;
      steps.push({
        id: planned.id,
        title: planned.title,
        status: isTurnSettled && !isTurnFailed ? "completed" : "pending",
      });
    }
  }

  // 4. Final synthesis stage (only add if turn didn't fail)
  if (!isTurnFailed && hasTextAppended) {
    steps.push({
      id: "synthesis",
      title: "Synthesizing response & insights",
      status: isTurnSettled ? "completed" : "in_progress",
    });
  }

  if (failureMessage) {
    const inProgressStep =
      steps.find((s) => s.status === "in_progress") || steps[steps.length - 1];
    if (inProgressStep) {
      inProgressStep.status = "failed";
      inProgressStep.detail =
        failureMessage.length > 60
          ? `${failureMessage.slice(0, 58)}…`
          : failureMessage;
    }
  }

  return steps;
}
