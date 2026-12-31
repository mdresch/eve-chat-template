import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import type { ClientSessionState, SessionStreamEvent } from "eve/client";
import {
  WORKSPACE_ARTIFACT_KINDS,
  type WorkspaceArtifactAuthor,
  type WorkspaceArtifactContent,
  type WorkspaceArtifactKind,
} from "../canvas/types";
import type {
  ArtifactActorType,
  ArtifactLineageRelationType,
  ArtifactStaleReason,
} from "../canvas/lineage";
import type { ChunkProvenanceMetadata } from "../attachments/chunking";
import type { AttachmentParseStatus } from "../chat/attachments";
import type {
  EvalTopology,
} from "../evals/benchmark";
import type {
  FieldOwnershipPolicy,
  SyncExternalSystem,
} from "../sync/bidirectional";
import type {
  JobCheckpointStep,
  JobFailureClass,
  JobPendingApproval,
  JobRunContract,
  JobTokenUsageByModel,
  WorkspaceJobKind,
  WorkspaceJobStatus,
} from "../jobs/types";
import type {
  WorkspaceChatVisibility,
  WorkspaceMemoryKind,
  WorkspaceMemoryStore,
  WorkspaceModelPolicy,
  WorkspaceSandboxProfile,
  WorkspaceVisibility,
} from "../chat/workspace-context";
import type {
  ContainmentState,
  ExecutionPolicyVerdict,
  ExecutionRiskClass,
  IsolationClass,
} from "../execution/types";
import {
  TEMPLATE_VERSION_STATUS_VALUES,
  type TemplateHintsDefinition,
  type TemplateParameterDefinition,
  type TemplateToolCallDefinition,
  type TemplateVersionStatus,
} from "../templates/types";

export const user = pgTable("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").notNull().default(false),
  image: text("image"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const session = pgTable("session", {
  id: text("id").primaryKey(),
  expiresAt: timestamp("expires_at").notNull(),
  token: text("token").notNull().unique(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
  ipAddress: text("ip_address"),
  userAgent: text("user_agent"),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
});

export const account = pgTable("account", {
  id: text("id").primaryKey(),
  accountId: text("account_id").notNull(),
  providerId: text("provider_id").notNull(),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  accessToken: text("access_token"),
  refreshToken: text("refresh_token"),
  idToken: text("id_token"),
  accessTokenExpiresAt: timestamp("access_token_expires_at"),
  refreshTokenExpiresAt: timestamp("refresh_token_expires_at"),
  scope: text("scope"),
  password: text("password"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const verification = pgTable("verification", {
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: timestamp("expires_at").notNull(),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

export const workspace = pgTable(
  "workspace",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    slug: text("slug").notNull(),
    name: text("name").notNull(),
    description: text("description"),
    visibility: text("visibility")
      .$type<WorkspaceVisibility>()
      .notNull()
      .default("private"),
    chatVisibilityDefault: text("chat_visibility_default")
      .$type<WorkspaceChatVisibility>()
      .notNull()
      .default("private"),
    rootFolderPath: text("root_folder_path").notNull().default("/"),
    instructionsMd: text("instructions_md"),
    instructionsVersion: integer("instructions_version").notNull().default(1),
    excludeAccountMemory: boolean("exclude_account_memory")
      .notNull()
      .default(false),
    pinnedArtifactIds: jsonb("pinned_artifact_ids")
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    allowedConnections: jsonb("allowed_connections").$type<string[] | null>(),
    defaultModelPolicy: jsonb("default_model_policy").$type<WorkspaceModelPolicy | null>(),
    defaultSandboxProfile: jsonb("default_sandbox_profile").$type<WorkspaceSandboxProfile | null>(),
    archivedAt: timestamp("archived_at"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("idx_workspace_user_slug").on(table.userId, table.slug),
    index("idx_workspace_user_updated").on(table.userId, table.updatedAt),
  ],
);

export const chat = pgTable(
  "chat",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    workspaceId: text("workspace_id").references(() => workspace.id, {
      onDelete: "set null",
    }),
    title: text("title").notNull().default("New chat"),
    eveSession: jsonb("eve_session").$type<ClientSessionState | null>(),
    // Docker container backing this chat's sandbox, if any. Set by
    // agent/tools/bash.ts on each bash call — a stable, server-recorded
    // fallback for surfacing which container to attach VS Code to, since
    // reconstructing it client-side from message parts isn't always reliable.
    sandboxContainerName: text("sandbox_container_name"),
    pendingUserMessage: text("pending_user_message"),
    pendingUserMessageCreatedAt: timestamp("pending_user_message_created_at"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (table) => [
    index("idx_chat_user_updated").on(table.userId, table.updatedAt),
    index("idx_chat_user_created").on(table.userId, table.createdAt),
    index("idx_chat_workspace_updated").on(table.workspaceId, table.updatedAt),
  ],
);

export const chatEvent = pgTable(
  "chat_event",
  {
    id: text("id").primaryKey(),
    chatId: text("chat_id")
      .notNull()
      .references(() => chat.id, { onDelete: "cascade" }),
    eventIndex: integer("event_index").notNull(),
    event: jsonb("event").$type<SessionStreamEvent>().notNull().default(sql`'{}'::jsonb`),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (table) => [
    index("idx_chat_event_chat").on(table.chatId),
    uniqueIndex("idx_chat_event_chat_index").on(table.chatId, table.eventIndex),
  ],
);

export const AI_PROVIDER_VALUES = [
  "anthropic",
  "google",
  "mistral",
  "azure",
  "ollama",
  "foundry-local",
  "bifrost",
  "merge-gateway",
  "ai-gateway",
] as const;
export type AiProvider = (typeof AI_PROVIDER_VALUES)[number];

// Providers that need a Base URL field in the settings UI (self-hosted or
// pointed at a non-default endpoint). Distinct from "key optional" — see
// LOCAL_PROVIDERS in app/actions/settings.ts and the settings form.
export const BASE_URL_PROVIDERS: readonly AiProvider[] = [
  "ollama",
  "foundry-local",
  "bifrost",
  "merge-gateway",
  "ai-gateway",
];

export const userModelPreference = pgTable("user_model_preference", {
  userId: text("user_id")
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  activeProvider: text("active_provider", { enum: AI_PROVIDER_VALUES }),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const userProviderCredential = pgTable(
  "user_provider_credential",
  {
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    provider: text("provider", { enum: AI_PROVIDER_VALUES }).notNull(),
    // Nullable: Ollama/Foundry Local commonly run with no key at all.
    encryptedApiKey: text("encrypted_api_key"),
    model: text("model"), // selected model id; for azure, the deployment name
    azureResourceName: text("azure_resource_name"),
    azureApiVersion: text("azure_api_version"),
    // Ollama/Foundry Local only; e.g. http://localhost:11434/v1
    baseUrl: text("base_url"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.provider] })],
);

export const SANDBOX_PROVIDER_VALUES = [
  "docker",
  "vercel-sandbox",
  "mxc",
  "hyperv",
] as const;
export type SandboxProvider = (typeof SANDBOX_PROVIDER_VALUES)[number];

export const userSandboxPreference = pgTable("user_sandbox_preference", {
  userId: text("user_id")
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  activeSandbox: text("active_sandbox", { enum: SANDBOX_PROVIDER_VALUES }),
  mcpUrl: text("mcp_url"),
  remoteHost: text("remote_host"),
  repoRoot: text("repo_root"),
  defaultSandboxId: text("default_sandbox_id"),
  dockerImage: text("docker_image"),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export type Chat = typeof chat.$inferSelect;
export type ChatEvent = typeof chatEvent.$inferSelect;
export type User = typeof user.$inferSelect;
export type UserModelPreference = typeof userModelPreference.$inferSelect;
export type UserProviderCredential = typeof userProviderCredential.$inferSelect;
export type UserSandboxPreference = typeof userSandboxPreference.$inferSelect;

export const hrEmployee = pgTable("hr_employee", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  title: text("title").notNull(),
  department: text("department").notNull(),
  jobLevel: text("job_level").notNull(),
  location: text("location").notNull(),
  annualSalary: integer("annual_salary").notNull(),
  currency: text("currency").notNull().default("EUR"),
  standardWeeklyHours: integer("standard_weekly_hours").notNull().default(40),
  pensionContributionPct: integer("pension_contribution_pct").notNull().default(4),
  healthTier: text("health_tier").notNull().default("standard"),
  bonusTargetPct: integer("bonus_target_pct").notNull().default(10),
  hireDate: text("hire_date").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const hrPayBand = pgTable(
  "hr_pay_band",
  {
    id: text("id").primaryKey(),
    department: text("department").notNull(),
    jobLevel: text("job_level").notNull(),
    title: text("title").notNull(),
    location: text("location").notNull(),
    minSalary: integer("min_salary").notNull(),
    midSalary: integer("mid_salary").notNull(),
    maxSalary: integer("max_salary").notNull(),
    currency: text("currency").notNull().default("EUR"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (table) => [
    index("idx_pay_band_dept_level").on(table.department, table.jobLevel),
  ],
);

export const hrBenefitPlan = pgTable("hr_benefit_plan", {
  id: text("id").primaryKey(),
  location: text("location").notNull(),
  currency: text("currency").notNull().default("EUR"),
  tier1EmployeeCapPct: integer("tier1_employee_cap_pct").notNull().default(4),
  tier1EmployerMatchRatePct: integer("tier1_employer_match_rate_pct").notNull().default(100),
  tier2EmployeeCapPct: integer("tier2_employee_cap_pct").notNull().default(6),
  tier2EmployerMatchRatePct: integer("tier2_employer_match_rate_pct").notNull().default(50),
  maxEmployerPensionMatchPct: integer("max_employer_pension_match_pct").notNull().default(5),
  standardHealthAnnualValue: integer("standard_health_annual_value").notNull().default(3600),
  premiumHealthAnnualValue: integer("premium_health_annual_value").notNull().default(6000),
  wellnessAnnualStipend: integer("wellness_annual_stipend").notNull().default(1200),
  employerOnCostPct: integer("employer_on_cost_pct").notNull().default(21),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export type HrEmployee = typeof hrEmployee.$inferSelect;
export type HrPayBand = typeof hrPayBand.$inferSelect;
export type HrBenefitPlan = typeof hrBenefitPlan.$inferSelect;

export const chatTemplate = pgTable(
  "chat_template",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    slug: text("slug").notNull(),
    name: text("name").notNull(),
    description: text("description"),
    category: text("category"),
    activeVersionId: text("active_version_id"),
    experimentVersionId: text("experiment_version_id"),
    experimentTrafficPct: integer("experiment_traffic_pct").notNull().default(0),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("idx_chat_template_user_slug").on(table.userId, table.slug),
    index("idx_chat_template_user_updated").on(table.userId, table.updatedAt),
  ],
);

export const chatTemplateVersion = pgTable(
  "chat_template_version",
  {
    id: text("id").primaryKey(),
    templateId: text("template_id")
      .notNull()
      .references(() => chatTemplate.id, { onDelete: "cascade" }),
    versionNumber: integer("version_number").notNull(),
    status: text("status", { enum: TEMPLATE_VERSION_STATUS_VALUES })
      .notNull()
      .default("draft"),
    body: text("body").notNull(),
    parametersSchema: jsonb("parameters_schema")
      .$type<TemplateParameterDefinition[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    toolCalls: jsonb("tool_calls")
      .$type<TemplateToolCallDefinition[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    hints: jsonb("hints").$type<TemplateHintsDefinition | null>(),
    changelog: text("changelog"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("idx_chat_template_version_num").on(
      table.templateId,
      table.versionNumber,
    ),
    index("idx_chat_template_version_template").on(table.templateId),
  ],
);

export type ChatTemplate = typeof chatTemplate.$inferSelect;
export type ChatTemplateVersion = typeof chatTemplateVersion.$inferSelect;
export { TEMPLATE_VERSION_STATUS_VALUES, type TemplateVersionStatus };

export const workspaceFolder = pgTable(
  "workspace_folder",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    // Normalized absolute POSIX folder path without trailing slash (root is "/").
    path: text("path").notNull(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("idx_workspace_folder_user_path").on(table.userId, table.path),
    index("idx_workspace_folder_user").on(table.userId),
  ],
);

export const workspaceArtifact = pgTable(
  "workspace_artifact",
  {
    id: text("id").primaryKey(),
    // Nullable with SET NULL so Library artifacts survive chat deletion and can live standalone.
    chatId: text("chat_id").references(() => chat.id, { onDelete: "set null" }),
    workspaceId: text("workspace_id").references(() => workspace.id, {
      onDelete: "set null",
    }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    // Kept as text (validated in app/Zod layer) so future canvas kinds require no DB enum migration.
    kind: text("kind").$type<WorkspaceArtifactKind>().notNull(),
    title: text("title").notNull(),
    folderPath: text("folder_path").notNull().default("/"),
    fileName: text("file_name").notNull().default("untitled.md"),
    starred: boolean("starred").notNull().default(false),
    tags: jsonb("tags")
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    activeVersionId: text("active_version_id"),
    // Mutable staleness lives strictly on the artifact head; historical versions stay immutable.
    isStale: boolean("is_stale").notNull().default(false),
    staleReason: jsonb("stale_reason").$type<ArtifactStaleReason | null>(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (table) => [
    index("idx_workspace_artifact_chat_updated").on(table.chatId, table.updatedAt),
    index("idx_workspace_artifact_user_updated").on(table.userId, table.updatedAt),
    index("idx_workspace_artifact_workspace_updated").on(
      table.workspaceId,
      table.updatedAt,
    ),
    uniqueIndex("idx_workspace_artifact_user_path").on(
      table.userId,
      table.folderPath,
      table.fileName,
    ),
    index("idx_workspace_artifact_user_folder").on(
      table.userId,
      table.folderPath,
    ),
  ],
);

export const workspaceArtifactVersion = pgTable(
  "workspace_artifact_version",
  {
    id: text("id").primaryKey(),
    artifactId: text("artifact_id")
      .notNull()
      .references(() => workspaceArtifact.id, { onDelete: "cascade" }),
    versionNumber: integer("version_number").notNull(),
    author: text("author").$type<WorkspaceArtifactAuthor>().notNull().default("user"),
    content: jsonb("content").$type<WorkspaceArtifactContent>().notNull(),
    summary: text("summary"),
    // Immutable per-version provenance & content/inputs hashes.
    sourceChatId: text("source_chat_id").references(() => chat.id, {
      onDelete: "set null",
    }),
    sourceTurnId: text("source_turn_id"),
    sourceToolCallId: text("source_tool_call_id"),
    runId: text("run_id"),
    actorType: text("actor_type")
      .$type<ArtifactActorType>()
      .notNull()
      .default("human"),
    actorId: text("actor_id"),
    contentHash: text("content_hash"),
    inputsHash: text("inputs_hash"),
    schemaVersion: integer("schema_version").notNull().default(1),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("idx_workspace_artifact_version_num").on(
      table.artifactId,
      table.versionNumber,
    ),
    index("idx_workspace_artifact_version_artifact").on(table.artifactId),
  ],
);

export const workspaceMemoryItem = pgTable(
  "workspace_memory_item",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    store: text("store").$type<WorkspaceMemoryStore>().notNull(),
    kind: text("kind").$type<WorkspaceMemoryKind>().notNull(),
    key: text("key").notNull(),
    value: text("value").notNull(),
    sourceChatId: text("source_chat_id").references(() => chat.id, {
      onDelete: "set null",
    }),
    sourceTurnId: text("source_turn_id"),
    sourceArtifactId: text("source_artifact_id").references(
      () => workspaceArtifact.id,
      { onDelete: "set null" },
    ),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("idx_workspace_memory_unique").on(
      table.workspaceId,
      table.store,
      table.key,
    ),
    index("idx_workspace_memory_store_kind").on(
      table.workspaceId,
      table.store,
      table.kind,
    ),
  ],
);

export const artifactLineageEdge = pgTable(
  "artifact_lineage_edge",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    workspaceId: text("workspace_id").references(() => workspace.id, {
      onDelete: "set null",
    }),
    sourceArtifactId: text("source_artifact_id")
      .notNull()
      .references(() => workspaceArtifact.id, { onDelete: "cascade" }),
    sourceVersionId: text("source_version_id").references(
      () => workspaceArtifactVersion.id,
      { onDelete: "set null" },
    ),
    targetArtifactId: text("target_artifact_id").references(
      () => workspaceArtifact.id,
      { onDelete: "cascade" },
    ),
    targetVersionId: text("target_version_id").references(
      () => workspaceArtifactVersion.id,
      { onDelete: "set null" },
    ),
    relationType: text("relation_type")
      .$type<ArtifactLineageRelationType>()
      .notNull(),
    externalUrl: text("external_url"),
    externalSystem: text("external_system"),
    turnId: text("turn_id"),
    note: text("note"),
    validFrom: timestamp("valid_from"),
    validTo: timestamp("valid_to"),
    worldValidFrom: timestamp("world_valid_from"),
    worldValidTo: timestamp("world_valid_to"),
    createdBy: text("created_by")
      .$type<ArtifactActorType>()
      .notNull()
      .default("human"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (table) => [
    index("idx_lineage_user_source").on(table.userId, table.sourceArtifactId),
    index("idx_lineage_user_target").on(table.userId, table.targetArtifactId),
    index("idx_lineage_user_workspace").on(table.userId, table.workspaceId),
  ],
);

export const executionAuditLog = pgTable(
  "execution_audit_log",
  {
    eventId: text("event_id").primaryKey(),
    chainSeq: bigint("chain_seq", { mode: "number" }).notNull(),
    eventTime: timestamp("event_time", { withTimezone: true })
      .notNull()
      .default(sql`date_trunc('milliseconds', now())`),
    observedTime: timestamp("observed_time", { withTimezone: true })
      .notNull()
      .defaultNow(),
    runId: text("run_id"),
    traceId: text("trace_id"),
    spanId: text("span_id"),
    parentId: text("parent_id"),
    eventName: text("event_name").notNull(),
    schemaVersion: integer("schema_version").notNull().default(1),
    nonce: text("nonce").notNull(),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    workspaceId: text("workspace_id").references(() => workspace.id, {
      onDelete: "set null",
    }),
    actorType: text("actor_type").notNull(),
    actorId: text("actor_id").notNull(),
    agentId: text("agent_id"),
    agentVersion: text("agent_version"),
    activeRole: text("active_role"),
    credentialId: text("credential_id"),
    scopes: text("scopes")
      .array()
      .notNull()
      .default(sql`ARRAY[]::text[]`),
    policyId: text("policy_id").notNull(),
    policyVersion: text("policy_version").notNull(),
    verdict: text("verdict").$type<ExecutionPolicyVerdict>().notNull(),
    riskClass: text("risk_class").$type<ExecutionRiskClass>().notNull(),
    approvalId: text("approval_id"),
    approverId: text("approver_id"),
    approvalExpiry: timestamp("approval_expiry", { withTimezone: true }),
    actionDigest: text("action_digest").notNull(),
    provider: text("provider").notNull(),
    isolationClass: text("isolation_class").$type<IsolationClass>().notNull(),
    imageDigest: text("image_digest"),
    repoCommit: text("repo_commit"),
    networkPolicyVersion: text("network_policy_version"),
    requestPayloadHash: text("request_payload_hash"),
    retrievalDocIds: text("retrieval_doc_ids")
      .array()
      .notNull()
      .default(sql`ARRAY[]::text[]`),
    toolOrCmd: text("tool_or_cmd").notNull(),
    target: text("target"),
    sanitizedArgsRef: text("sanitized_args_ref"),
    exitCode: integer("exit_code"),
    durationMs: integer("duration_ms"),
    affectedResources: jsonb("affected_resources")
      .$type<unknown[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    beforeAfterDigests: jsonb("before_after_digests").$type<Record<
      string,
      unknown
    > | null>(),
    producedArtifactVersions: text("produced_artifact_versions")
      .array()
      .notNull()
      .default(sql`ARRAY[]::text[]`),
    errorClass: text("error_class"),
    status: text("status").notNull(),
    terminationReason: text("termination_reason"),
    credentialRevoked: text("credential_revoked")
      .$type<ContainmentState>()
      .notNull()
      .default("unknown"),
    sandboxDeleted: text("sandbox_deleted")
      .$type<ContainmentState>()
      .notNull()
      .default("unknown"),
    prevEventHash: text("prev_event_hash").notNull(),
    eventHash: text("event_hash").notNull(),
  },
  (table) => [
    uniqueIndex("idx_execution_audit_tenant_seq").on(
      table.tenantId,
      table.chainSeq,
    ),
    uniqueIndex("idx_execution_audit_tenant_nonce").on(
      table.tenantId,
      table.nonce,
    ),
    index("idx_execution_audit_tenant_time").on(
      table.tenantId,
      table.eventTime,
    ),
    index("idx_execution_audit_workspace_time").on(
      table.workspaceId,
      table.eventTime,
    ),
  ],
);

export const auditChainHead = pgTable("audit_chain_head", {
  tenantId: text("tenant_id")
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  headSeq: bigint("head_seq", { mode: "number" }).notNull().default(0),
  headEventId: text("head_event_id").notNull(),
  headEventHash: text("head_event_hash").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const auditChainAnchor = pgTable(
  "audit_chain_anchor",
  {
    id: text("id").primaryKey(),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    headSeq: bigint("head_seq", { mode: "number" }).notNull(),
    headEventHash: text("head_event_hash").notNull(),
    anchorTarget: text("anchor_target").notNull(),
    anchorReceipt: jsonb("anchor_receipt")
      .$type<Record<string, unknown>>()
      .notNull(),
    anchoredAt: timestamp("anchored_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("idx_audit_chain_anchor_tenant_seq").on(
      table.tenantId,
      table.headSeq,
    ),
  ],
);

export const workspaceAttachment = pgTable(
  "workspace_attachment",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    workspaceId: text("workspace_id").references(() => workspace.id, {
      onDelete: "set null",
    }),
    chatId: text("chat_id").references(() => chat.id, { onDelete: "set null" }),
    folderPath: text("folder_path").notNull().default("/attachments"),
    artifactId: text("artifact_id").references(() => workspaceArtifact.id, {
      onDelete: "set null",
    }),
    storageProvider: text("storage_provider").notNull().default("vercel-blob"),
    blobPathname: text("blob_pathname").notNull(),
    blobUrl: text("blob_url"),
    filename: text("filename").notNull(),
    mimeType: text("mime_type").notNull(),
    sizeBytes: bigint("size_bytes", { mode: "number" }).notNull(),
    sha256: text("sha256"),
    parseStatus: text("parse_status")
      .$type<AttachmentParseStatus>()
      .notNull()
      .default("pending"),
    pageOrRowCount: integer("page_or_row_count"),
    parserName: text("parser_name"),
    extractedPreview: text("extracted_preview"),
    errorSummary: text("error_summary"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("idx_workspace_attachment_user_created").on(
      table.userId,
      table.createdAt,
    ),
    index("idx_workspace_attachment_workspace_created").on(
      table.workspaceId,
      table.createdAt,
    ),
  ],
);

export const workspaceChunk = pgTable(
  "workspace_chunk",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    workspaceId: text("workspace_id").references(() => workspace.id, {
      onDelete: "set null",
    }),
    attachmentId: text("attachment_id").references(
      () => workspaceAttachment.id,
      { onDelete: "cascade" },
    ),
    artifactId: text("artifact_id").references(() => workspaceArtifact.id, {
      onDelete: "cascade",
    }),
    versionId: text("version_id").references(
      () => workspaceArtifactVersion.id,
      { onDelete: "set null" },
    ),
    ordinal: integer("ordinal").notNull(),
    content: text("content").notNull(),
    tokenCount: integer("token_count").notNull().default(0),
    structuredData: jsonb("structured_data").$type<Record<
      string,
      unknown
    > | null>(),
    metadata: jsonb("metadata")
      .$type<ChunkProvenanceMetadata>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    embedding: jsonb("embedding").$type<number[] | null>(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("idx_workspace_chunk_user_attachment_ordinal").on(
      table.userId,
      table.attachmentId,
      table.ordinal,
    ),
    index("idx_workspace_chunk_user_workspace").on(
      table.userId,
      table.workspaceId,
    ),
  ],
);

export const workspaceJob = pgTable(
  "workspace_job",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    workspaceId: text("workspace_id").references(() => workspace.id, {
      onDelete: "set null",
    }),
    chatId: text("chat_id").references(() => chat.id, { onDelete: "set null" }),
    eveSessionId: text("eve_session_id"),
    workflowRunId: text("workflow_run_id"),
    kind: text("kind").$type<WorkspaceJobKind>().notNull(),
    title: text("title").notNull(),
    status: text("status")
      .$type<WorkspaceJobStatus>()
      .notNull()
      .default("queued"),
    runContract: jsonb("run_contract").$type<JobRunContract>().notNull(),
    progressCurrent: integer("progress_current").notNull().default(0),
    progressTotal: integer("progress_total").notNull().default(0),
    failureClass: text("failure_class").$type<JobFailureClass | null>(),
    idempotencyKey: text("idempotency_key"),
    costUsdEstimated: numeric("cost_usd_estimated", {
      precision: 12,
      scale: 6,
    })
      .notNull()
      .default("0"),
    tokenUsage: jsonb("token_usage").$type<JobTokenUsageByModel | null>(),
    pendingApproval: jsonb("pending_approval").$type<JobPendingApproval | null>(),
    checkpoints: jsonb("checkpoints")
      .$type<JobCheckpointStep[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    outputArtifactIds: jsonb("output_artifact_ids")
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    credentialRevoked: text("credential_revoked").$type<ContainmentState | null>(),
    sandboxDeleted: text("sandbox_deleted").$type<ContainmentState | null>(),
    cronExpression: text("cron_expression"),
    nextRunAt: timestamp("next_run_at", { withTimezone: true }),
    lastRunAt: timestamp("last_run_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("idx_workspace_job_user_status_updated").on(
      table.userId,
      table.status,
      table.updatedAt,
    ),
    index("idx_workspace_job_workspace_updated").on(
      table.workspaceId,
      table.updatedAt,
    ),
  ],
);

export const workspaceExternalPublish = pgTable(
  "workspace_external_publish",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    workspaceId: text("workspace_id").references(() => workspace.id, {
      onDelete: "set null",
    }),
    artifactId: text("artifact_id")
      .notNull()
      .references(() => workspaceArtifact.id, { onDelete: "cascade" }),
    versionId: text("version_id").references(() => workspaceArtifactVersion.id, {
      onDelete: "set null",
    }),
    jobId: text("job_id").references(() => workspaceJob.id, {
      onDelete: "set null",
    }),
    targetSystem: text("target_system").notNull(),
    idempotencyKey: text("idempotency_key").notNull(),
    externalUrl: text("external_url"),
    externalId: text("external_id"),
    status: text("status")
      .$type<"pending" | "published" | "failed">()
      .notNull()
      .default("pending"),
    lineageEdgeId: text("lineage_edge_id").references(
      () => artifactLineageEdge.id,
      { onDelete: "set null" },
    ),
    openlineageEvent: jsonb("openlineage_event").$type<Record<
      string,
      unknown
    > | null>(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("idx_workspace_publish_user_idempotency").on(
      table.userId,
      table.idempotencyKey,
    ),
    index("idx_workspace_publish_artifact").on(
      table.artifactId,
      table.createdAt,
    ),
  ],
);

export const syncSubscription = pgTable(
  "sync_subscription",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    workspaceId: text("workspace_id").references(() => workspace.id, {
      onDelete: "set null",
    }),
    artifactId: text("artifact_id")
      .notNull()
      .references(() => workspaceArtifact.id, { onDelete: "cascade" }),
    externalSystem: text("external_system").$type<SyncExternalSystem>().notNull(),
    externalScope: text("external_scope").notNull(),
    fieldOwnership: jsonb("field_ownership")
      .$type<FieldOwnershipPolicy>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    enabled: boolean("enabled").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("idx_sync_subscription_user_artifact").on(
      table.userId,
      table.artifactId,
    ),
  ],
);

export const syncWatermark = pgTable("sync_watermark", {
  subscriptionId: text("subscription_id")
    .primaryKey()
    .references(() => syncSubscription.id, { onDelete: "cascade" }),
  cursorToken: text("cursor_token"),
  lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
  lastStatus: text("last_status").notNull().default("idle"),
  lastError: text("last_error"),
});

export const syncEventDedupe = pgTable(
  "sync_event_dedupe",
  {
    eventId: text("event_id").primaryKey(),
    subscriptionId: text("subscription_id")
      .notNull()
      .references(() => syncSubscription.id, { onDelete: "cascade" }),
    payloadHash: text("payload_hash").notNull(),
    correlationId: text("correlation_id"),
    origin: text("origin").$type<"local" | "external">().notNull(),
    processedAt: timestamp("processed_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("idx_sync_dedupe_sub_processed").on(
      table.subscriptionId,
      table.processedAt,
    ),
    index("idx_sync_dedupe_sub_corr").on(
      table.subscriptionId,
      table.correlationId,
    ),
  ],
);

export const agentEvalRun = pgTable(
  "agent_eval_run",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    workspaceId: text("workspace_id").references(() => workspace.id, {
      onDelete: "set null",
    }),
    suiteName: text("suite_name").notNull(),
    topology: text("topology").$type<EvalTopology>().notNull(),
    modelBreakdown: jsonb("model_breakdown")
      .$type<Record<string, unknown>>()
      .notNull(),
    qualityScore: numeric("quality_score", {
      precision: 6,
      scale: 4,
    }).notNull(),
    firstPassSuccessRate: numeric("first_pass_success_rate", {
      precision: 6,
      scale: 4,
    })
      .notNull()
      .default("0"),
    manualInterventionRate: numeric("manual_intervention_rate", {
      precision: 6,
      scale: 4,
    })
      .notNull()
      .default("0"),
    totalCostUsd: numeric("total_cost_usd", {
      precision: 12,
      scale: 6,
    }).notNull(),
    durationMs: integer("duration_ms").notNull(),
    graduated: boolean("graduated").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("idx_agent_eval_run_user_suite").on(
      table.userId,
      table.suiteName,
      table.createdAt,
    ),
  ],
);

export type SyncSubscription = typeof syncSubscription.$inferSelect;
export type SyncWatermark = typeof syncWatermark.$inferSelect;
export type SyncEventDedupe = typeof syncEventDedupe.$inferSelect;
export type AgentEvalRun = typeof agentEvalRun.$inferSelect;
export type WorkspaceJob = typeof workspaceJob.$inferSelect;
export type WorkspaceExternalPublish = typeof workspaceExternalPublish.$inferSelect;
export type WorkspaceAttachment = typeof workspaceAttachment.$inferSelect;
export type WorkspaceChunk = typeof workspaceChunk.$inferSelect;
export type ExecutionAuditLog = typeof executionAuditLog.$inferSelect;
export type AuditChainHead = typeof auditChainHead.$inferSelect;
export type AuditChainAnchor = typeof auditChainAnchor.$inferSelect;
export type Workspace = typeof workspace.$inferSelect;
export type WorkspaceMemoryItem = typeof workspaceMemoryItem.$inferSelect;
export type ArtifactLineageEdge = typeof artifactLineageEdge.$inferSelect;
export type WorkspaceFolder = typeof workspaceFolder.$inferSelect;
export type WorkspaceArtifact = typeof workspaceArtifact.$inferSelect;
export type WorkspaceArtifactVersion = typeof workspaceArtifactVersion.$inferSelect;
export { WORKSPACE_ARTIFACT_KINDS, type WorkspaceArtifactKind };
