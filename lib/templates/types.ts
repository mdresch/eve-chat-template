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

export type ChatTemplateVersionDto = {
  readonly id: string;
  readonly templateId: string;
  readonly versionNumber: number;
  readonly status: TemplateVersionStatus;
  readonly body: string;
  readonly parametersSchema: readonly TemplateParameterDefinition[];
  readonly toolCalls: readonly TemplateToolCallDefinition[];
  readonly hints: TemplateHintsDefinition | null;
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
