export const TEMPLATE_VERSION_STATUS_VALUES = [
  "draft",
  "published",
  "archived",
] as const;

export type TemplateVersionStatus = (typeof TEMPLATE_VERSION_STATUS_VALUES)[number];

export type TemplateParameterType = "string" | "number" | "boolean" | "enum";

export type TemplateParameterDefinition = {
  readonly name: string;
  readonly type: TemplateParameterType;
  readonly label?: string;
  readonly required?: boolean;
  readonly default?: string | number | boolean;
  readonly description?: string;
  readonly options?: readonly string[];
};

export type TemplateToolCallDefinition = {
  readonly toolName: string;
  readonly description?: string;
  readonly argsTemplate: Record<string, unknown>;
};

export type TemplateHintsDefinition = {
  readonly helpText?: string;
  readonly followUps?: readonly string[];
};

export const TEMPLATE_AGENT_MODES = ["prompt", "template_agent"] as const;
export type TemplateAgentMode = (typeof TEMPLATE_AGENT_MODES)[number];

export const TEMPLATE_TARGET_ARTIFACT_KINDS = [
  "document",
  "sheet",
  "slides",
  "board",
] as const;
export type TemplateTargetArtifactKind =
  (typeof TEMPLATE_TARGET_ARTIFACT_KINDS)[number];

export const TEMPLATE_AGENT_STOP_REASONS = [
  "passed",
  "max_loops_reached",
  "budget_cap_reached",
  "awaiting_human_input",
  "failed",
] as const;
export type TemplateAgentStopReason =
  (typeof TEMPLATE_AGENT_STOP_REASONS)[number];

export const CONTEXT_READINESS_STATUSES = [
  "ready",
  "gaps_detected",
  "blocked",
] as const;
export type ContextReadinessStatus =
  (typeof CONTEXT_READINESS_STATUSES)[number];

export type TemplateContextContract = {
  readonly requiredMemoryKeys?: readonly string[];
  readonly requiredFolderPaths?: readonly string[];
  readonly requiredAttachmentMimes?: readonly string[];
  readonly blockOnMissingRequired?: boolean;
};

export type TemplateAgentSpec = {
  readonly mode: TemplateAgentMode;
  readonly targetArtifactKind: TemplateTargetArtifactKind;
  readonly contextContract?: TemplateContextContract | null;
  readonly executionSpec?: Readonly<Record<string, unknown>> | null;
  readonly outputContract?: Readonly<Record<string, unknown>> | null;
  readonly applicableStandardIds: readonly string[];
  readonly targetMaturityLevel?: number | null;
  readonly maxRefinementLoops: number;
  readonly maxCostUsd?: number;
  readonly maxTokens?: number;
  readonly passPolicy?: "meets_criteria" | "conditional_allowed";
};

export type TemplateRubricSpec = {
  readonly rubricVersion: string;
  readonly criteria?: readonly string[];
  readonly qualityThreshold?: number;
  readonly evidenceThreshold?: number;
  readonly completenessThreshold?: number;
};

export type TemplateAssessmentConfig = {
  readonly requireIsolatedCritic: boolean;
  readonly criticModelTier?: "fast" | "balanced" | "rigorous";
  readonly blockOnMandatoryFailure: boolean;
  readonly autoRunOnGenerate: boolean;
};

export type TemplateContextReadiness = {
  readonly score: number;
  readonly status: ContextReadinessStatus;
  readonly missingInputs: readonly string[];
  readonly staleInputs: readonly string[];
  readonly contradictions: readonly string[];
};

export type TemplateAgentRunDto = {
  readonly id: string;
  readonly userId: string;
  readonly workspaceId: string | null;
  readonly templateId: string;
  readonly templateVersionId: string;
  readonly variant: "active" | "experiment";
  readonly jobId: string | null;
  readonly contextReadiness: TemplateContextReadiness;
  readonly artifactId: string | null;
  readonly initialVersionId: string | null;
  readonly finalVersionId: string | null;
  readonly initialAssessmentId: string | null;
  readonly finalAssessmentId: string | null;
  readonly refinementIterations: number;
  readonly stopReason: TemplateAgentStopReason | null;
  readonly totalCostUsd: number;
  readonly createdAt: string;
  readonly updatedAt: string;
};

export type ChatTemplateVersionDto = {
  readonly id: string;
  readonly templateId: string;
  readonly versionNumber: number;
  readonly status: TemplateVersionStatus;
  readonly body: string;
  readonly parametersSchema: readonly TemplateParameterDefinition[];
  readonly toolCalls: readonly TemplateToolCallDefinition[];
  readonly hints: TemplateHintsDefinition | null;
  readonly agentSpec?: TemplateAgentSpec | null;
  readonly rubric?: TemplateRubricSpec | null;
  readonly assessmentConfig?: TemplateAssessmentConfig | null;
  readonly changelog: string | null;
  readonly createdAt: string;
};

export type ChatTemplateWithVersionsDto = {
  readonly id: string;
  readonly userId: string;
  readonly slug: string;
  readonly name: string;
  readonly description: string | null;
  readonly category: string | null;
  readonly activeVersionId: string | null;
  readonly experimentVersionId: string | null;
  readonly experimentTrafficPct: number;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly versions: readonly ChatTemplateVersionDto[];
};

export function slugifyTemplateName(value: string): string {
  const slug = value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || "untitled-template";
}
