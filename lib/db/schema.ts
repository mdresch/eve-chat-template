import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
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
  HumanSignalType,
  ProposalStatus,
  ProposalTargetKind,
} from "../assessment/improvement-engine";
import type {
  AssessmentAttestation,
  AssessmentBundleManifestEntry,
  AssessmentDimension,
  AssessmentDimensionSummary,
  AssessmentStaleReason,
  AutomatedEvaluatorTier,
  ConfidenceLabel,
  ConformanceMode,
  ContentOrigin,
  ControlMappingRelationship,
  ControlSeverity,
  ControlVerdict,
  DeterministicRuleSpec,
  EvidenceRef,
  FailureBucket,
  OverallVerdict,
  PackageReviewStatus,
  PackageStatus,
  RetentionPolicy,
  SubjectKind,
} from "../assessment/types";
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
  type TemplateAgentSpec,
  type TemplateAgentStopReason,
  type TemplateAssessmentConfig,
  type TemplateContextReadiness,
  type TemplateHintsDefinition,
  type TemplateParameterDefinition,
  type TemplateRubricSpec,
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
    agentSpec: jsonb("agent_spec").$type<TemplateAgentSpec | null>(),
    rubric: jsonb("rubric").$type<TemplateRubricSpec | null>(),
    assessmentConfig: jsonb("assessment_config").$type<TemplateAssessmentConfig | null>(),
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

export const standardPackage = pgTable(
  "standard_package",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").references(() => user.id, { onDelete: "cascade" }),
    isSystem: boolean("is_system").notNull().default(false),
    slug: text("slug").notNull(),
    name: text("name").notNull(),
    edition: text("edition").notNull(),
    issuingAuthority: text("issuing_authority").notNull(),
    conformanceMode: text("conformance_mode").$type<ConformanceMode>().notNull(),
    sourceEditionRef: text("source_edition_ref").notNull(),
    contentOrigin: text("content_origin").$type<ContentOrigin>().notNull(),
    licenseNotice: text("license_notice"),
    reviewStatus: text("review_status")
      .$type<PackageReviewStatus>()
      .notNull()
      .default("draft"),
    reviewedBy: text("reviewed_by"),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    applicabilityCriteria: jsonb("applicability_criteria")
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    scoringMethodology: jsonb("scoring_methodology")
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    effectiveDate: timestamp("effective_date", { withTimezone: true }),
    supersededById: text("superseded_by_id").references(
      (): AnyPgColumn => standardPackage.id,
      { onDelete: "set null" },
    ),
    status: text("status").$type<PackageStatus>().notNull().default("active"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("idx_standard_package_owner_slug_edition").on(
      sql`COALESCE(${table.userId}, '__system__')`,
      table.slug,
      table.edition,
    ),
    index("idx_standard_package_status_mode").on(
      table.status,
      table.conformanceMode,
    ),
  ],
);

export const standardControl = pgTable(
  "standard_control",
  {
    id: text("id").primaryKey(),
    packageId: text("package_id")
      .notNull()
      .references(() => standardPackage.id, { onDelete: "cascade" }),
    controlCode: text("control_code").notNull(),
    dimension: text("dimension").$type<AssessmentDimension>().notNull(),
    category: text("category"),
    title: text("title").notNull(),
    authoritativeRef: text("authoritative_ref").notNull(),
    authoritativeText: text("authoritative_text"),
    interpretationSummary: text("interpretation_summary").notNull(),
    assessmentQuestions: jsonb("assessment_questions")
      .$type<string[]>()
      .notNull()
      .default([]),
    evidenceRequirements: jsonb("evidence_requirements")
      .$type<string[]>()
      .notNull()
      .default([]),
    deterministicRules: jsonb("deterministic_rules")
      .$type<DeterministicRuleSpec[]>()
      .notNull()
      .default([]),
    mandatory: boolean("mandatory").notNull().default(false),
    severity: text("severity")
      .$type<ControlSeverity>()
      .notNull()
      .default("medium"),
    weight: numeric("weight", { precision: 6, scale: 4 })
      .notNull()
      .default("1.0000"),
  },
  (table) => [
    uniqueIndex("idx_standard_control_package_code").on(
      table.packageId,
      table.controlCode,
    ),
    index("idx_standard_control_package_dim_mand").on(
      table.packageId,
      table.dimension,
      table.mandatory,
    ),
  ],
);

export const standardControlMapping = pgTable(
  "standard_control_mapping",
  {
    id: text("id").primaryKey(),
    sourceControlId: text("source_control_id")
      .notNull()
      .references(() => standardControl.id, { onDelete: "cascade" }),
    targetControlId: text("target_control_id")
      .notNull()
      .references(() => standardControl.id, { onDelete: "cascade" }),
    relationship: text("relationship")
      .$type<ControlMappingRelationship>()
      .notNull(),
    rationale: text("rationale"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("idx_standard_control_mapping_pair").on(
      table.sourceControlId,
      table.targetControlId,
    ),
  ],
);

export const assessmentSubject = pgTable(
  "assessment_subject",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    workspaceId: text("workspace_id").references(() => workspace.id, {
      onDelete: "set null",
    }),
    subjectKind: text("subject_kind").$type<SubjectKind>().notNull(),
    sourceSystem: text("source_system").notNull(),
    internalArtifactId: text("internal_artifact_id").references(
      () => workspaceArtifact.id,
      { onDelete: "set null" },
    ),
    internalVersionId: text("internal_version_id").references(
      () => workspaceArtifactVersion.id,
      { onDelete: "set null" },
    ),
    attachmentId: text("attachment_id").references(() => workspaceAttachment.id, {
      onDelete: "set null",
    }),
    externalId: text("external_id"),
    externalUrl: text("external_url"),
    externalVersion: text("external_version"),
    title: text("title").notNull(),
    contentHash: text("content_hash").notNull(),
    bundleManifest: jsonb("bundle_manifest").$type<
      AssessmentBundleManifestEntry[] | null
    >(),
    retentionPolicy: text("retention_policy")
      .$type<RetentionPolicy>()
      .notNull()
      .default("standard"),
    capturedAt: timestamp("captured_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("idx_assessment_subject_user_source_ext").on(
      table.userId,
      table.sourceSystem,
      table.externalId,
    ),
    index("idx_assessment_subject_user_hash").on(
      table.userId,
      table.contentHash,
    ),
  ],
);

export const assessmentRun = pgTable(
  "assessment_run",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    workspaceId: text("workspace_id").references(() => workspace.id, {
      onDelete: "set null",
    }),
    subjectId: text("subject_id")
      .notNull()
      .references(() => assessmentSubject.id, { onDelete: "cascade" }),
    jobId: text("job_id").references(() => workspaceJob.id, {
      onDelete: "set null",
    }),
    previousRunId: text("previous_run_id").references(
      (): AnyPgColumn => assessmentRun.id,
      { onDelete: "set null" },
    ),
    packageIds: jsonb("package_ids").$type<string[]>().notNull(),
    evidenceHashes: jsonb("evidence_hashes")
      .$type<string[]>()
      .notNull()
      .default([]),
    rubricVersion: text("rubric_version").notNull().default("1.0"),
    overallVerdict: text("overall_verdict").$type<OverallVerdict>().notNull(),
    dimensionScores: jsonb("dimension_scores")
      .$type<AssessmentDimensionSummary[]>()
      .notNull(),
    confidenceScore: numeric("confidence_score", {
      precision: 5,
      scale: 4,
    }).notNull(),
    confidenceLabel: text("confidence_label").$type<ConfidenceLabel>().notNull(),
    maturityLevel: integer("maturity_level"),
    costUsdEstimated: numeric("cost_usd_estimated", {
      precision: 12,
      scale: 6,
    })
      .notNull()
      .default("0"),
    modelBreakdown: jsonb("model_breakdown").$type<Record<
      string,
      unknown
    > | null>(),
    idempotencyKey: text("idempotency_key"),
    attestation: jsonb("attestation").$type<AssessmentAttestation>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("idx_assessment_run_user_subject_created").on(
      table.userId,
      table.subjectId,
      table.createdAt,
    ),
    index("idx_assessment_run_user_verdict_created").on(
      table.userId,
      table.overallVerdict,
      table.createdAt,
    ),
    uniqueIndex("idx_assessment_run_user_idempotency")
      .on(table.userId, table.idempotencyKey)
      .where(sql`${table.idempotencyKey} IS NOT NULL`),
  ],
);

export const assessmentRunStatus = pgTable(
  "assessment_run_status",
  {
    runId: text("run_id")
      .primaryKey()
      .references(() => assessmentRun.id, { onDelete: "cascade" }),
    isStale: boolean("is_stale").notNull().default(false),
    staleReason: jsonb("stale_reason").$type<AssessmentStaleReason | null>(),
    supersededByRunId: text("superseded_by_run_id").references(
      (): AnyPgColumn => assessmentRun.id,
      { onDelete: "set null" },
    ),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("idx_assessment_run_status_stale").on(
      table.isStale,
      table.updatedAt,
    ),
  ],
);

export const assessmentFinding = pgTable(
  "assessment_finding",
  {
    id: text("id").primaryKey(),
    runId: text("run_id")
      .notNull()
      .references(() => assessmentRun.id, { onDelete: "cascade" }),
    packageId: text("package_id")
      .notNull()
      .references(() => standardPackage.id),
    controlId: text("control_id")
      .notNull()
      .references(() => standardControl.id),
    verdict: text("verdict").$type<ControlVerdict>().notNull(),
    evaluatorTier: text("evaluator_tier")
      .$type<AutomatedEvaluatorTier>()
      .notNull(),
    score: numeric("score", { precision: 5, scale: 4 }),
    maturityLevel: integer("maturity_level"),
    applicabilityRationale: text("applicability_rationale"),
    evidenceRefs: jsonb("evidence_refs")
      .$type<EvidenceRef[]>()
      .notNull()
      .default([]),
    gapDiagnosis: text("gap_diagnosis"),
    remediation: text("remediation"),
    failureBucket: text("failure_bucket").$type<FailureBucket | null>(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("idx_assessment_finding_run_control").on(
      table.runId,
      table.controlId,
    ),
    index("idx_assessment_finding_run_verdict_pkg").on(
      table.runId,
      table.verdict,
      table.packageId,
    ),
  ],
);

export const assessmentFindingOverride = pgTable(
  "assessment_finding_override",
  {
    id: text("id").primaryKey(),
    findingId: text("finding_id")
      .notNull()
      .references(() => assessmentFinding.id, { onDelete: "cascade" }),
    overrideVerdict: text("override_verdict").$type<ControlVerdict>().notNull(),
    applicabilityRationale: text("applicability_rationale").notNull(),
    overriddenBy: text("overridden_by").notNull(),
    auditEventId: text("audit_event_id"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("idx_assessment_finding_override_finding_created").on(
      table.findingId,
      table.createdAt,
    ),
  ],
);

export const templateAgentRun = pgTable(
  "template_agent_run",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    workspaceId: text("workspace_id").references(() => workspace.id, {
      onDelete: "set null",
    }),
    templateId: text("template_id")
      .notNull()
      .references(() => chatTemplate.id, { onDelete: "cascade" }),
    templateVersionId: text("template_version_id")
      .notNull()
      .references(() => chatTemplateVersion.id, { onDelete: "cascade" }),
    variant: text("variant").$type<"active" | "experiment">().notNull(),
    jobId: text("job_id").references(() => workspaceJob.id, {
      onDelete: "set null",
    }),
    contextReadiness: jsonb("context_readiness")
      .$type<TemplateContextReadiness>()
      .notNull(),
    artifactId: text("artifact_id").references(() => workspaceArtifact.id, {
      onDelete: "set null",
    }),
    initialVersionId: text("initial_version_id"),
    finalVersionId: text("final_version_id"),
    initialAssessmentId: text("initial_assessment_id").references(
      () => assessmentRun.id,
      { onDelete: "set null" },
    ),
    finalAssessmentId: text("final_assessment_id").references(
      () => assessmentRun.id,
      { onDelete: "set null" },
    ),
    refinementIterations: integer("refinement_iterations").notNull().default(0),
    stopReason: text("stop_reason").$type<TemplateAgentStopReason | null>(),
    totalCostUsd: numeric("total_cost_usd", { precision: 12, scale: 6 })
      .notNull()
      .default("0"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("idx_template_agent_run_user_tpl_created").on(
      table.userId,
      table.templateId,
      table.createdAt,
    ),
    index("idx_template_agent_run_version_variant").on(
      table.templateVersionId,
      table.variant,
    ),
  ],
);

export const assessmentHumanSignal = pgTable(
  "assessment_human_signal",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    assessmentRunId: text("assessment_run_id")
      .notNull()
      .references(() => assessmentRun.id, { onDelete: "cascade" }),
    templateAgentRunId: text("template_agent_run_id").references(
      () => templateAgentRun.id,
      { onDelete: "set null" },
    ),
    signalType: text("signal_type").$type<HumanSignalType>().notNull(),
    editDistanceRatio: numeric("edit_distance_ratio", {
      precision: 5,
      scale: 4,
    }),
    overrideCount: integer("override_count").notNull().default(0),
    citationIssueCount: integer("citation_issue_count").notNull().default(0),
    details: jsonb("details")
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("idx_assessment_human_signal_user_run").on(
      table.userId,
      table.assessmentRunId,
    ),
    index("idx_assessment_human_signal_tar_type").on(
      table.templateAgentRunId,
      table.signalType,
    ),
  ],
);

export const improvementProposal = pgTable(
  "improvement_proposal",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    workspaceId: text("workspace_id").references(() => workspace.id, {
      onDelete: "set null",
    }),
    templateId: text("template_id").references(() => chatTemplate.id, {
      onDelete: "set null",
    }),
    packageId: text("package_id").references(() => standardPackage.id, {
      onDelete: "set null",
    }),
    targetKind: text("target_kind").$type<ProposalTargetKind>().notNull(),
    failureBucket: text("failure_bucket").$type<FailureBucket>().notNull(),
    title: text("title").notNull(),
    rationale: text("rationale").notNull(),
    evidenceRunIds: jsonb("evidence_run_ids").$type<string[]>().notNull(),
    proposedPayload: jsonb("proposed_payload")
      .$type<Record<string, unknown>>()
      .notNull(),
    status: text("status")
      .$type<ProposalStatus>()
      .notNull()
      .default("pending"),
    decidedBy: text("decided_by"),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("idx_improvement_proposal_user_status_kind").on(
      table.userId,
      table.status,
      table.targetKind,
      table.createdAt,
    ),
    index("idx_improvement_proposal_template_status").on(
      table.templateId,
      table.status,
    ),
  ],
);

export type AssessmentHumanSignal = typeof assessmentHumanSignal.$inferSelect;
export type ImprovementProposal = typeof improvementProposal.$inferSelect;
export type TemplateAgentRun = typeof templateAgentRun.$inferSelect;
export type StandardPackage = typeof standardPackage.$inferSelect;
export type StandardControl = typeof standardControl.$inferSelect;
export type StandardControlMapping = typeof standardControlMapping.$inferSelect;
export type AssessmentSubject = typeof assessmentSubject.$inferSelect;
export type AssessmentRun = typeof assessmentRun.$inferSelect;
export type AssessmentRunStatus = typeof assessmentRunStatus.$inferSelect;
export type AssessmentFinding = typeof assessmentFinding.$inferSelect;
export type AssessmentFindingOverride =
  typeof assessmentFindingOverride.$inferSelect;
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
