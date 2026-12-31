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
