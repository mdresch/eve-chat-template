import type { HandleMessageStreamEvent } from "eve/client";

export type TaskStep = {
  id: string;
  title: string;
  detail?: string;
  status: "pending" | "in_progress" | "completed" | "failed";
};

type ActionsRequestedEvent = Extract<
  HandleMessageStreamEvent,
  { type: "actions.requested" }
>;
type RuntimeAction = ActionsRequestedEvent["data"]["actions"][number];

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

function formatActionTitle(action: RuntimeAction): {
  title: string;
  detail?: string;
} {
  // Handle eve's RuntimeActionRequest discriminated union safely.
  switch (action.kind) {
    case "tool-call":
      return formatToolTitle(action.toolName, asRecord(action.input));
    case "load-skill":
      return {
        title: "Loading skill",
        detail: readString(asRecord(action.input), [
          "skill",
          "name",
          "skillName",
        ]),
      };
    case "subagent-call":
      return {
        title: "Running subagent",
        detail: action.subagentName || action.name || undefined,
      };
    case "remote-agent-call":
      return {
        title: "Running remote agent",
        detail: action.remoteAgentName || action.name || undefined,
      };
    default: {
      // Defensive runtime fallback for malformed or legacy persisted events.
      const raw = asRecord(action);
      const toolName = readString(raw, ["toolName"]);
      if (toolName) {
        return formatToolTitle(toolName, asRecord(raw?.input));
      }
      const subagentName = readString(raw, ["subagentName"]);
      if (subagentName) {
        return {
          title: "Running subagent",
          detail: subagentName,
        };
      }
      const remoteAgentName = readString(raw, ["remoteAgentName"]);
      if (remoteAgentName) {
        return {
          title: "Running remote agent",
          detail: remoteAgentName,
        };
      }
      return { title: "Running action" };
    }
  }
}

export type PlannedStepInput = {
  readonly id: string;
  readonly title: string;
  readonly toolName?: string;
};

export function deriveTaskSteps(
  events: readonly HandleMessageStreamEvent[],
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
      e.type === "turn.completed" ||
      e.type === "turn.cancelled" ||
      e.type === "session.waiting" ||
      e.type === "session.completed" ||
      e.type === "turn.failed" ||
      e.type === "session.failed" ||
      e.type === "input.requested",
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

  // Collect action results and turn progress flags first
  for (const event of turnEvents) {
    if (event.type === "action.result") {
      const legacy = event.data as unknown as {
        readonly callId?: unknown;
        readonly error?: unknown;
      };
      const callId =
        event.data?.result?.callId ??
        (typeof legacy?.callId === "string" ? legacy.callId : undefined);
      if (callId) {
        const errorValue: unknown = event.data?.error ?? legacy?.error;
        const errorRecord = asRecord(errorValue);
        const errorMessage =
          typeof errorValue === "string"
            ? errorValue
            : typeof errorRecord?.message === "string"
              ? errorRecord.message
              : undefined;
        const isFailed =
          event.data?.status === "failed" ||
          event.data?.status === "rejected" ||
          Boolean(errorValue) ||
          Boolean(event.data?.result?.isError);
        toolResults.set(callId, {
          status: isFailed ? "failed" : "completed",
          error: errorMessage,
        });
      }
    } else if (event.type === "actions.requested") {
      if (Array.isArray(event.data?.actions) && event.data.actions.length > 0) {
        hasActions = true;
      }
    } else if (event.type === "reasoning.appended") {
      hasReasoning = true;
    } else if (event.type === "message.appended") {
      hasTextAppended = true;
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

  // 2. Action / Tool stages (deduplicated by callId)
  const actionStepIndices = new Map<string, number>();
  const matchedPlannedIndices = new Set<number>();
  let fallbackActionIndex = 0;

  for (const event of turnEvents) {
    if (event.type === "actions.requested") {
      const actions = event.data?.actions;
      if (Array.isArray(actions)) {
        for (const action of actions) {
          const raw = asRecord(action);
          const callId =
            typeof raw?.callId === "string" && raw.callId.length > 0
              ? raw.callId
              : `action-${fallbackActionIndex++}`;
          const actionToolName =
            typeof raw?.toolName === "string" ? raw.toolName : undefined;
          if (actionToolName && plannedSteps.length > 0) {
            const matchIndex = plannedSteps.findIndex(
              (planned, idx) =>
                !matchedPlannedIndices.has(idx) &&
                planned.toolName === actionToolName,
            );
            if (matchIndex !== -1) {
              matchedPlannedIndices.add(matchIndex);
            }
          }
          const res = toolResults.get(callId);
          const { title, detail } = formatActionTitle(action);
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

  // 3. Check for turn/step failure events
  let failureMessage: string | undefined;
  let isTurnFailed = false;
  for (const event of turnEvents) {
    if (
      event.type === "step.failed" ||
      event.type === "turn.failed" ||
      event.type === "session.failed"
    ) {
      isTurnFailed = true;
      const details = asRecord(event.data?.details);
      const detailsMessage =
        typeof details?.message === "string" ? details.message : undefined;
      const eventMessage =
        typeof event.data?.message === "string" ? event.data.message : undefined;
      failureMessage = detailsMessage || eventMessage || "Execution failed";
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
