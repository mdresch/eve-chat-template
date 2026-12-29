export type CanvasModeId =
  | "analyze-decision"
  | "build-work-product"
  | "explore-path";

export type CanvasZoneId =
  | "objective"
  | "evidence"
  | "alternatives"
  | "actions";

export type CanvasStarterMode = {
  readonly id: CanvasModeId;
  readonly title: string;
  readonly description: string;
  readonly starterPrompt: string;
  readonly zones: Readonly<Record<CanvasZoneId, string>>;
};

export type CanvasAgent = {
  readonly id: string;
  readonly label: string;
  readonly shortLabel?: string;
  readonly description: string;
  readonly promptPrefix: string;
};

export const CANVAS_STARTER_MODES: readonly CanvasStarterMode[] = [
  {
    id: "analyze-decision",
    title: "Analyze a decision",
    description: "Compare options with evidence, risks, and next actions.",
    starterPrompt:
      "Analyze this decision with a clear Objective, supporting Evidence, realistic Alternatives (including pros, cons, and risks), and recommended next Actions: ",
    zones: {
      objective: "Define the decision, criteria, and target outcome.",
      evidence: "Attach data, constraints, and stakeholder facts.",
      alternatives: "Compare trade-offs, costs, and key risks.",
      actions: "Recommend a path with concrete next steps.",
    },
  },
  {
    id: "build-work-product",
    title: "Build a work product",
    description: "Create a plan, report, model, or project artifact.",
    starterPrompt:
      "Create a structured work product (plan, report, business case, or project artifact) with a clear Objective, grounded Evidence, evaluated Alternatives, and actionable next Actions for: ",
    zones: {
      objective: "Specify the artifact, audience, and scope.",
      evidence: "Provide source notes, metrics, or references.",
      alternatives: "Outline options, assumptions, and open choices.",
      actions: "List deliverables, owners, and milestones.",
    },
  },
  {
    id: "explore-path",
    title: "Explore a path",
    description: "Branch the conversation into focused investigations.",
    starterPrompt:
      "Explore this topic by breaking it into focused investigation threads, summarizing key Evidence, comparing promising Alternatives, highlighting unknowns, and proposing next Actions: ",
    zones: {
      objective: "State the question or hypothesis to investigate.",
      evidence: "List what we already know and what is missing.",
      alternatives: "Map candidate hypotheses and paths to test.",
      actions: "Propose focused research steps and checkpoints.",
    },
  },
];

export const DEFAULT_CANVAS_ZONES: Readonly<Record<CanvasZoneId, string>> = {
  objective: "What outcome are we trying to create?",
  evidence: "Sources, files, and live data",
  alternatives: "Compare paths before you commit",
  actions: "Simulate, export, or hand off",
};

export const CANVAS_ZONE_SNIPPETS: Readonly<Record<CanvasZoneId, string>> = {
  objective: "Objective: ",
  evidence: "Evidence: ",
  alternatives: "Alternatives: ",
  actions: "Actions: ",
};

export const CANVAS_AGENTS: readonly CanvasAgent[] = [
  {
    id: "pmbok-specialist",
    label: "PMBOK Specialist",
    shortLabel: "PMBOK pipeline",
    description:
      "Turn a raw idea into PMBOK deliverables (Ideation, Business Case, Charter, Plans) and publish to Notion, Linear, or Shortcut.",
    promptPrefix:
      "Use the pmbok-specialist subagent to guide this project through the PMBOK deliverable pipeline: ",
  },
  {
    id: "ideation",
    label: "Ideation",
    description:
      "Turn a raw project idea into a structured Ideation Document.",
    promptPrefix:
      "Delegate to the ideation specialist to draft a structured Ideation Document for: ",
  },
  {
    id: "business-case",
    label: "Business Case",
    description:
      "Turn an Ideation Document or proposal into a PMBOK-style Business Case.",
    promptPrefix:
      "Delegate to the business-case specialist to build a PMBOK-style Business Case for: ",
  },
  {
    id: "stakeholder-register",
    label: "Stakeholder Register",
    description:
      "Identify stakeholders, influence, and engagement strategies (PMBOK 13.1).",
    promptPrefix:
      "Delegate to the stakeholder-register specialist to build a Stakeholder Register for: ",
  },
  {
    id: "project-charter",
    label: "Project Charter",
    description:
      "Turn a Business Case into a formal PMBOK Project Charter (4.1).",
    promptPrefix:
      "Delegate to the project-charter specialist to draft a Project Charter for: ",
  },
  {
    id: "management-plans",
    label: "Management Plans",
    description:
      "Develop subsidiary plans and the integrated Project Management Plan (4.2).",
    promptPrefix:
      "Delegate to the management-plans specialist to develop the Project Management Plan for: ",
  },
];

export function buildCanvasPrompt({
  modeId,
  agentId,
}: {
  readonly modeId: CanvasModeId | null;
  readonly agentId: string | null;
}): string {
  const mode = modeId
    ? CANVAS_STARTER_MODES.find((item) => item.id === modeId) ?? null
    : null;
  const agent = agentId
    ? CANVAS_AGENTS.find((item) => item.id === agentId) ?? null
    : null;

  if (agent && mode) {
    return `${agent.promptPrefix}${mode.starterPrompt}`;
  }
  if (agent) {
    return agent.promptPrefix;
  }
  if (mode) {
    return mode.starterPrompt;
  }
  return "";
}

export function applyCanvasPrefill(
  currentDraft: string,
  lastPrefilledDraft: string,
  nextPrefill: string,
): string {
  if (currentDraft.trim() === "" || currentDraft === lastPrefilledDraft) {
    return nextPrefill;
  }

  if (nextPrefill.trim() === "") {
    return currentDraft;
  }

  const normalizedNext = nextPrefill.trim();
  if (currentDraft.includes(normalizedNext)) {
    return currentDraft;
  }

  return `${normalizedNext}\n\n${currentDraft}`;
}

export function appendCanvasZoneSnippet(
  currentDraft: string,
  zoneId: CanvasZoneId,
): string {
  const snippet = CANVAS_ZONE_SNIPPETS[zoneId];
  if (currentDraft.trim() === "") {
    return snippet;
  }

  const trimmedEnd = currentDraft.trimEnd();
  const lines = trimmedEnd.split("\n");
  const lastLine = lines[lines.length - 1] ?? "";
  if (lastLine.trim() === snippet.trim()) {
    return currentDraft;
  }

  return `${trimmedEnd}\n${snippet}`;
}

export function selectRecentWorkspaceMemory<
  T extends { readonly id: string; readonly updatedAt: string },
>(chats: readonly T[], limit = 5): T[] {
  const seen = new Set<string>();
  const unique: Array<{ item: T; time: number; index: number }> = [];

  for (let i = 0; i < chats.length; i += 1) {
    const item = chats[i];
    if (!item || seen.has(item.id)) {
      continue;
    }
    seen.add(item.id);
    const parsed = Date.parse(item.updatedAt);
    unique.push({
      item,
      time: Number.isFinite(parsed) ? parsed : 0,
      index: i,
    });
  }

  unique.sort((a, b) => {
    if (b.time !== a.time) {
      return b.time - a.time;
    }
    return a.index - b.index;
  });

  return unique.slice(0, Math.max(0, limit)).map((entry) => entry.item);
}

const SHORT_MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

export function formatRelativeMemoryTime(
  updatedAt: string,
  nowMs = Date.now(),
): string {
  const timestamp = Date.parse(updatedAt);
  if (!Number.isFinite(timestamp)) {
    return "";
  }

  const diffSeconds = Math.max(0, Math.floor((nowMs - timestamp) / 1000));
  if (diffSeconds < 60) {
    return "Just now";
  }

  const diffMinutes = Math.floor(diffSeconds / 60);
  if (diffMinutes < 60) {
    return `${diffMinutes}m`;
  }

  const diffHours = Math.floor(diffMinutes / 60);
  if (diffHours < 24) {
    return `${diffHours}h`;
  }

  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 7) {
    return `${diffDays}d`;
  }

  const date = new Date(timestamp);
  const month = SHORT_MONTHS[date.getMonth()] ?? "";
  return `${month} ${date.getDate()}`;
}
