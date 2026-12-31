export const SYSTEM_ACTIVITY_STATES = [
  "thinking",
  "retrieving_evidence",
  "executing_tool",
  "waiting_approval",
  "processing_attachment",
  "saving_artifact",
  "recovering_error",
  "finished",
] as const;

export type SystemActivityState = (typeof SYSTEM_ACTIVITY_STATES)[number];

const ACTIVITY_LABELS: Readonly<Record<SystemActivityState, string>> = {
  thinking: "Thinking…",
  retrieving_evidence: "Retrieving evidence…",
  executing_tool: "Executing tool…",
  waiting_approval: "Waiting for approval",
  processing_attachment: "Processing attachment…",
  saving_artifact: "Saving artifact…",
  recovering_error: "Recovering from error…",
  finished: "Finished",
};

export function getSystemActivityLabel(state: SystemActivityState): string {
  return ACTIVITY_LABELS[state];
}

const RETRIEVAL_TOOL_NAMES = new Set<string>([
  "attachment_search",
  "vfs_read",
  "vfs_list",
  "workspace_get_context",
  "workspace_list_memory",
  "canvas_get_lineage",
  "canvas_read_artifact",
]);

export type DeriveSystemActivityInput = {
  readonly isWaitingForInput?: boolean;
  readonly hasErrorRecovery?: boolean;
  readonly hasUploadingOrParsingAttachment?: boolean;
  readonly canvasSaveState?: "idle" | "saving" | "saved" | "error";
  readonly activeToolNames?: readonly string[];
  readonly isBusy?: boolean;
  readonly isFinalizing?: boolean;
};

export function deriveSystemActivityState(
  input: DeriveSystemActivityInput,
): SystemActivityState {
  if (input.isWaitingForInput) {
    return "waiting_approval";
  }
  if (input.hasErrorRecovery || input.canvasSaveState === "error") {
    return "recovering_error";
  }
  if (input.hasUploadingOrParsingAttachment) {
    return "processing_attachment";
  }
  if (input.canvasSaveState === "saving") {
    return "saving_artifact";
  }
  const activeTools = input.activeToolNames ?? [];
  if (activeTools.length > 0) {
    if (activeTools.some((name) => RETRIEVAL_TOOL_NAMES.has(name))) {
      return "retrieving_evidence";
    }
    return "executing_tool";
  }
  if (input.isBusy || input.isFinalizing) {
    return "thinking";
  }
  return "finished";
}
