export const WORKSPACE_VISIBILITY_VALUES = ["private", "team"] as const;
export type WorkspaceVisibility = (typeof WORKSPACE_VISIBILITY_VALUES)[number];

export const WORKSPACE_CHAT_VISIBILITY_VALUES = [
  "private",
  "workspace",
] as const;
export type WorkspaceChatVisibility =
  (typeof WORKSPACE_CHAT_VISIBILITY_VALUES)[number];

export const WORKSPACE_MEMORY_STORE_VALUES = ["episodic", "semantic"] as const;
export type WorkspaceMemoryStore =
  (typeof WORKSPACE_MEMORY_STORE_VALUES)[number];

export const WORKSPACE_MEMORY_KIND_VALUES = [
  "fact",
  "decision",
  "constraint",
  "glossary",
  "preference",
  "event",
] as const;
export type WorkspaceMemoryKind = (typeof WORKSPACE_MEMORY_KIND_VALUES)[number];

export const WORKSPACE_ISOLATION_CLASSES = [
  "trusted_internal",
  "untrusted_linux",
  "untrusted_windows",
  "stateful_devbox",
] as const;
export type WorkspaceIsolationClass =
  (typeof WORKSPACE_ISOLATION_CLASSES)[number];

export type WorkspaceSandboxProfile = {
  readonly isolationClass: WorkspaceIsolationClass;
  readonly networkPolicyId?: string;
  readonly secretBrokerProfile?: string;
};

export type WorkspaceModelPolicy = {
  readonly defaultModel?: string;
  readonly fastModel?: string;
  readonly maxTokensPerTurn?: number;
};

export type WorkspaceMemoryItemDto = {
  readonly id: string;
  readonly workspaceId: string;
  readonly userId: string;
  readonly store: WorkspaceMemoryStore;
  readonly kind: WorkspaceMemoryKind;
  readonly key: string;
  readonly value: string;
  readonly sourceChatId: string | null;
  readonly sourceTurnId: string | null;
  readonly sourceArtifactId: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
};

export type WorkspaceDto = {
  readonly id: string;
  readonly userId: string;
  readonly slug: string;
  readonly name: string;
  readonly description: string | null;
  readonly visibility: WorkspaceVisibility;
  readonly chatVisibilityDefault: WorkspaceChatVisibility;
  readonly rootFolderPath: string;
  readonly instructionsMd: string | null;
  readonly instructionsVersion: number;
  readonly excludeAccountMemory: boolean;
  readonly pinnedArtifactIds: readonly string[];
  readonly allowedConnections: readonly string[] | null;
  readonly defaultModelPolicy: WorkspaceModelPolicy | null;
  readonly defaultSandboxProfile: WorkspaceSandboxProfile | null;
  readonly archivedAt: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
};

export type WorkspacePinnedArtifactRef = {
  readonly id: string;
  readonly kind: string;
  readonly title: string;
  readonly fullPath: string;
};

export type WorkspaceContextInput = {
  readonly workspace: Pick<
    WorkspaceDto,
    | "id"
    | "slug"
    | "name"
    | "rootFolderPath"
    | "instructionsMd"
    | "instructionsVersion"
    | "excludeAccountMemory"
  >;
  readonly pinnedArtifacts?: readonly WorkspacePinnedArtifactRef[];
  readonly memory?: readonly Pick<
    WorkspaceMemoryItemDto,
    "id" | "store" | "kind" | "key" | "value" | "updatedAt"
  >[];
};

export const WORKSPACE_CONTEXT_HEADER = "[workspace_context]";
export const MAX_WORKSPACE_INSTRUCTIONS_CHARS = 4_000;
export const MAX_WORKSPACE_MEMORY_VALUE_CHARS = 2_000;
export const MAX_WORKSPACE_MEMORY_BUDGET_CHARS = 4_000;
export const MAX_WORKSPACE_PINNED_ARTIFACTS = 20;

const MEMORY_KIND_PRIORITY: Readonly<Record<WorkspaceMemoryKind, number>> = {
  constraint: 0,
  decision: 1,
  fact: 2,
  glossary: 3,
  preference: 4,
  event: 5,
};

export function slugifyWorkspaceName(name: string): string {
  const normalized = name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64)
    .replace(/-+$/g, "");
  return normalized || "workspace";
}

export function normalizeMemoryKey(key: string): string {
  const normalized = key
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "_")
    .replace(/^[_.-]+|[_.-]+$/g, "")
    .slice(0, 120);
  return normalized || "item";
}

export function isWorkspaceMemoryStore(
  value: unknown,
): value is WorkspaceMemoryStore {
  return (
    typeof value === "string" &&
    (WORKSPACE_MEMORY_STORE_VALUES as readonly string[]).includes(value)
  );
}

export function isWorkspaceMemoryKind(
  value: unknown,
): value is WorkspaceMemoryKind {
  return (
    typeof value === "string" &&
    (WORKSPACE_MEMORY_KIND_VALUES as readonly string[]).includes(value)
  );
}

export function selectMemoryItemsForBudget<
  T extends Pick<
    WorkspaceMemoryItemDto,
    "id" | "store" | "kind" | "key" | "value" | "updatedAt"
  >,
>(
  items: readonly T[],
  maxChars: number = MAX_WORKSPACE_MEMORY_BUDGET_CHARS,
): T[] {
  if (maxChars <= 0 || items.length === 0) {
    return [];
  }

  const sorted = [...items].sort((a, b) => {
    const priorityDiff =
      MEMORY_KIND_PRIORITY[a.kind] - MEMORY_KIND_PRIORITY[b.kind];
    if (priorityDiff !== 0) {
      return priorityDiff;
    }
    const timeA = Date.parse(a.updatedAt) || 0;
    const timeB = Date.parse(b.updatedAt) || 0;
    if (timeB !== timeA) {
      return timeB - timeA;
    }
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });

  const selected: T[] = [];
  let used = 0;

  for (const item of sorted) {
    const boundedValue = item.value.slice(0, MAX_WORKSPACE_MEMORY_VALUE_CHARS);
    const serialized = JSON.stringify({
      store: item.store,
      kind: item.kind,
      key: item.key,
      value: boundedValue,
    });
    if (used + serialized.length > maxChars) {
      continue;
    }
    selected.push(
      boundedValue.length === item.value.length
        ? item
        : { ...item, value: boundedValue },
    );
    used += serialized.length;
  }

  return selected;
}

export function buildWorkspaceClientContext(
  input: WorkspaceContextInput | null | undefined,
): string | null {
  if (!input?.workspace) {
    return null;
  }

  const { workspace } = input;
  const instructions = workspace.instructionsMd?.trim()
    ? workspace.instructionsMd.trim().slice(0, MAX_WORKSPACE_INSTRUCTIONS_CHARS)
    : undefined;

  const pinnedArtifacts = (input.pinnedArtifacts ?? []).slice(
    0,
    MAX_WORKSPACE_PINNED_ARTIFACTS,
  );

  const memory = selectMemoryItemsForBudget(
    input.memory ?? [],
    MAX_WORKSPACE_MEMORY_BUDGET_CHARS,
  ).map((item) => ({
    store: item.store,
    kind: item.kind,
    key: item.key,
    value: item.value,
  }));

  const payload = {
    workspaceId: workspace.id,
    slug: workspace.slug,
    name: workspace.name,
    rootFolderPath: workspace.rootFolderPath,
    excludeAccountMemory: workspace.excludeAccountMemory,
    ...(instructions
      ? {
          instructionsVersion: workspace.instructionsVersion,
          instructionsMd: instructions,
        }
      : {}),
    ...(pinnedArtifacts.length > 0 ? { pinnedArtifacts } : {}),
    ...(memory.length > 0 ? { memory } : {}),
  };

  return `${WORKSPACE_CONTEXT_HEADER}\n${JSON.stringify(payload)}`;
}
