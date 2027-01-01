import { randomUUID } from "node:crypto";
import { and, desc, eq, ne } from "drizzle-orm";
import { db } from "@/lib/db/client";
import {
  chatTemplate,
  chatTemplateVersion,
  type ChatTemplate,
  type ChatTemplateVersion,
} from "@/lib/db/schema";
import { BUILTIN_TEMPLATE_BLOCKS } from "@/lib/templates/blocks";
import { parseTemplate, renderTemplate } from "@/lib/templates/engine";
import {
  slugifyTemplateName,
  type ChatTemplateVersionDto,
  type ChatTemplateWithVersionsDto,
  type TemplateAgentSpec,
  type TemplateAssessmentConfig,
  type TemplateHintsDefinition,
  type TemplateParameterDefinition,
  type TemplateRubricSpec,
  type TemplateToolCallDefinition,
} from "@/lib/templates/types";
import type { TemplateDocEntry } from "@/lib/templates/docs";

const BLOCKING_PUBLISH_CODES = new Set([
  "SYNTAX_ERROR",
  "UNCLOSED_BLOCK",
  "FORBIDDEN_PATH",
  "PARTIAL_CYCLE_DETECTED",
]);

export function isTemplateSchemaMissingError(error: unknown): boolean {
  if (!error || typeof error !== "object") {
    return false;
  }
  const err = error as { code?: unknown; message?: unknown; cause?: unknown };
  if (err.code === "42P01" || err.code === "42703") {
    return true;
  }
  const message = typeof err.message === "string" ? err.message : "";
  if (
    /relation "(?:chat_template|chat_template_version)" does not exist/i.test(message) ||
    /column "(?:agent_spec|rubric|assessment_config)" does not exist/i.test(message)
  ) {
    return true;
  }
  if (err.cause && err.cause !== error) {
    return isTemplateSchemaMissingError(err.cause);
  }
  return false;
}

function toVersionDto(row: ChatTemplateVersion): ChatTemplateVersionDto {
  return {
    id: row.id,
    templateId: row.templateId,
    versionNumber: row.versionNumber,
    status: row.status,
    body: row.body,
    parametersSchema: row.parametersSchema ?? [],
    toolCalls: row.toolCalls ?? [],
    hints: row.hints ?? null,
    agentSpec: row.agentSpec ?? null,
    rubric: row.rubric ?? null,
    assessmentConfig: row.assessmentConfig ?? null,
    changelog: row.changelog ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

function toTemplateDto(
  row: ChatTemplate,
  versions: readonly ChatTemplateVersion[],
): ChatTemplateWithVersionsDto {
  return {
    id: row.id,
    userId: row.userId,
    slug: row.slug,
    name: row.name,
    description: row.description ?? null,
    category: row.category ?? null,
    activeVersionId: row.activeVersionId ?? null,
    experimentVersionId: row.experimentVersionId ?? null,
    experimentTrafficPct: row.experimentTrafficPct,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    versions: versions.map(toVersionDto),
  };
}

function assertTemplatePublishable(body: string): void {
  const parsed = parseTemplate(body);
  const rendered = renderTemplate(body, {}, {
    mode: "strict",
    partials: BUILTIN_TEMPLATE_BLOCKS,
  });

  const blocking = [...parsed.diagnostics, ...rendered.diagnostics].filter((diag) =>
    BLOCKING_PUBLISH_CODES.has(diag.code),
  );

  if (blocking.length > 0) {
    const first = blocking[0]!;
    throw new Error(
      `Cannot publish template: ${first.code} at line ${first.line}, column ${first.column} — ${first.message}`,
    );
  }
}

export async function listTemplatesByUser(
  userId: string,
): Promise<ChatTemplateWithVersionsDto[]> {
  const templates = await db
    .select()
    .from(chatTemplate)
    .where(eq(chatTemplate.userId, userId))
    .orderBy(desc(chatTemplate.updatedAt), desc(chatTemplate.id));

  if (templates.length === 0) {
    return [];
  }

  const results: ChatTemplateWithVersionsDto[] = [];
  for (const template of templates) {
    const versions = await db
      .select()
      .from(chatTemplateVersion)
      .where(eq(chatTemplateVersion.templateId, template.id))
      .orderBy(desc(chatTemplateVersion.versionNumber));
    results.push(toTemplateDto(template, versions));
  }

  return results;
}

export async function getTemplateWithVersions(
  templateId: string,
  userId: string,
): Promise<ChatTemplateWithVersionsDto | null> {
  const [template] = await db
    .select()
    .from(chatTemplate)
    .where(and(eq(chatTemplate.id, templateId), eq(chatTemplate.userId, userId)))
    .limit(1);

  if (!template) {
    return null;
  }

  const versions = await db
    .select()
    .from(chatTemplateVersion)
    .where(eq(chatTemplateVersion.templateId, template.id))
    .orderBy(desc(chatTemplateVersion.versionNumber));

  return toTemplateDto(template, versions);
}

export async function listPublishedTemplatesByUser(
  userId: string,
): Promise<TemplateDocEntry[]> {
  const templates = await listTemplatesByUser(userId);
  const entries: TemplateDocEntry[] = [];

  for (const template of templates) {
    const activeVersion =
      template.versions.find((v) => v.id === template.activeVersionId) ??
      template.versions.find((v) => v.status === "published");
    if (!activeVersion) {
      continue;
    }
    entries.push({
      name: template.name,
      slug: template.slug,
      category: template.category,
      description: template.description,
      versionNumber: activeVersion.versionNumber,
      body: activeVersion.body,
      parametersSchema: activeVersion.parametersSchema,
      toolCalls: activeVersion.toolCalls,
    });
  }

  return entries;
}

export async function listPublishedTemplatesWithVersionsByUser(
  userId: string,
): Promise<ChatTemplateWithVersionsDto[]> {
  const templates = await listTemplatesByUser(userId);
  return templates.filter((template) =>
    template.versions.some((version) => version.status === "published"),
  );
}

export async function getPublishedTemplateBySlug(
  userId: string,
  slug: string,
): Promise<ChatTemplateWithVersionsDto | null> {
  const [template] = await db
    .select()
    .from(chatTemplate)
    .where(and(eq(chatTemplate.userId, userId), eq(chatTemplate.slug, slug)))
    .limit(1);

  if (!template) {
    return null;
  }

  const versions = await db
    .select()
    .from(chatTemplateVersion)
    .where(eq(chatTemplateVersion.templateId, template.id))
    .orderBy(desc(chatTemplateVersion.versionNumber));

  const dto = toTemplateDto(template, versions);
  if (!dto.versions.some((version) => version.status === "published")) {
    return null;
  }

  return dto;
}

export async function createTemplate(
  userId: string,
  input: {
    readonly name: string;
    readonly slug?: string;
    readonly description?: string | null;
    readonly category?: string | null;
    readonly body: string;
    readonly parametersSchema?: readonly TemplateParameterDefinition[];
    readonly toolCalls?: readonly TemplateToolCallDefinition[];
    readonly hints?: TemplateHintsDefinition | null;
    readonly agentSpec?: TemplateAgentSpec | null;
    readonly rubric?: TemplateRubricSpec | null;
    readonly assessmentConfig?: TemplateAssessmentConfig | null;
    readonly changelog?: string | null;
  },
): Promise<ChatTemplateWithVersionsDto> {
  const templateId = randomUUID();
  const versionId = randomUUID();
  const slug = slugifyTemplateName(input.slug?.trim() || input.name);

  const [existingSlug] = await db
    .select({ id: chatTemplate.id })
    .from(chatTemplate)
    .where(and(eq(chatTemplate.userId, userId), eq(chatTemplate.slug, slug)))
    .limit(1);

  if (existingSlug) {
    throw new Error(`A template with slug "${slug}" already exists.`);
  }

  const [createdTemplate] = await db
    .insert(chatTemplate)
    .values({
      id: templateId,
      userId,
      slug,
      name: input.name.trim(),
      description: input.description?.trim() || null,
      category: input.category?.trim() || null,
    })
    .returning();

  if (!createdTemplate) {
    throw new Error("Failed to create template.");
  }

  const [createdVersion] = await db
    .insert(chatTemplateVersion)
    .values({
      id: versionId,
      templateId,
      versionNumber: 1,
      status: "draft",
      body: input.body,
      parametersSchema: [...(input.parametersSchema ?? [])],
      toolCalls: [...(input.toolCalls ?? [])],
      hints: input.hints ?? null,
      agentSpec: input.agentSpec ?? null,
      rubric: input.rubric ?? null,
      assessmentConfig: input.assessmentConfig ?? null,
      changelog: input.changelog?.trim() || "Initial draft",
    })
    .returning();

  if (!createdVersion) {
    throw new Error("Failed to create initial template version.");
  }

  return toTemplateDto(createdTemplate, [createdVersion]);
}

export async function updateTemplateMetadata(
  userId: string,
  templateId: string,
  input: {
    readonly name: string;
    readonly slug?: string;
    readonly description?: string | null;
    readonly category?: string | null;
  },
): Promise<ChatTemplateWithVersionsDto> {
  const slug = slugifyTemplateName(input.slug?.trim() || input.name);

  const [conflict] = await db
    .select({ id: chatTemplate.id })
    .from(chatTemplate)
    .where(
      and(
        eq(chatTemplate.userId, userId),
        eq(chatTemplate.slug, slug),
        ne(chatTemplate.id, templateId),
      ),
    )
    .limit(1);

  if (conflict) {
    throw new Error(`Another template already uses slug "${slug}".`);
  }

  const [updated] = await db
    .update(chatTemplate)
    .set({
      name: input.name.trim(),
      slug,
      description: input.description?.trim() || null,
      category: input.category?.trim() || null,
      updatedAt: new Date(),
    })
    .where(and(eq(chatTemplate.id, templateId), eq(chatTemplate.userId, userId)))
    .returning();

  if (!updated) {
    throw new Error("Template not found.");
  }

  const versions = await db
    .select()
    .from(chatTemplateVersion)
    .where(eq(chatTemplateVersion.templateId, templateId))
    .orderBy(desc(chatTemplateVersion.versionNumber));

  return toTemplateDto(updated, versions);
}

export async function createTemplateVersion(
  userId: string,
  templateId: string,
  input: {
    readonly body: string;
    readonly parametersSchema?: readonly TemplateParameterDefinition[];
    readonly toolCalls?: readonly TemplateToolCallDefinition[];
    readonly hints?: TemplateHintsDefinition | null;
    readonly agentSpec?: TemplateAgentSpec | null;
    readonly rubric?: TemplateRubricSpec | null;
    readonly assessmentConfig?: TemplateAssessmentConfig | null;
    readonly changelog?: string | null;
  },
): Promise<ChatTemplateWithVersionsDto> {
  const [template] = await db
    .select()
    .from(chatTemplate)
    .where(and(eq(chatTemplate.id, templateId), eq(chatTemplate.userId, userId)))
    .limit(1);

  if (!template) {
    throw new Error("Template not found.");
  }

  const [latest] = await db
    .select({ versionNumber: chatTemplateVersion.versionNumber })
    .from(chatTemplateVersion)
    .where(eq(chatTemplateVersion.templateId, templateId))
    .orderBy(desc(chatTemplateVersion.versionNumber))
    .limit(1);

  const nextVersionNumber = (latest?.versionNumber ?? 0) + 1;

  await db.insert(chatTemplateVersion).values({
    id: randomUUID(),
    templateId,
    versionNumber: nextVersionNumber,
    status: "draft",
    body: input.body,
    parametersSchema: [...(input.parametersSchema ?? [])],
    toolCalls: [...(input.toolCalls ?? [])],
    hints: input.hints ?? null,
    agentSpec: input.agentSpec ?? null,
    rubric: input.rubric ?? null,
    assessmentConfig: input.assessmentConfig ?? null,
    changelog: input.changelog?.trim() || null,
  });

  const [updatedTemplate] = await db
    .update(chatTemplate)
    .set({ updatedAt: new Date() })
    .where(and(eq(chatTemplate.id, templateId), eq(chatTemplate.userId, userId)))
    .returning();

  const versions = await db
    .select()
    .from(chatTemplateVersion)
    .where(eq(chatTemplateVersion.templateId, templateId))
    .orderBy(desc(chatTemplateVersion.versionNumber));

  return toTemplateDto(updatedTemplate ?? template, versions);
}

export async function publishTemplateVersion(
  userId: string,
  templateId: string,
  versionId: string,
): Promise<ChatTemplateWithVersionsDto> {
  const [template] = await db
    .select()
    .from(chatTemplate)
    .where(and(eq(chatTemplate.id, templateId), eq(chatTemplate.userId, userId)))
    .limit(1);

  if (!template) {
    throw new Error("Template not found.");
  }

  const [version] = await db
    .select()
    .from(chatTemplateVersion)
    .where(
      and(
        eq(chatTemplateVersion.id, versionId),
        eq(chatTemplateVersion.templateId, templateId),
      ),
    )
    .limit(1);

  if (!version) {
    throw new Error("Template version not found.");
  }

  assertTemplatePublishable(version.body);

  await db
    .update(chatTemplateVersion)
    .set({ status: "published" })
    .where(
      and(
        eq(chatTemplateVersion.id, versionId),
        eq(chatTemplateVersion.templateId, templateId),
      ),
    );

  const [updatedTemplate] = await db
    .update(chatTemplate)
    .set({
      activeVersionId: versionId,
      updatedAt: new Date(),
    })
    .where(and(eq(chatTemplate.id, templateId), eq(chatTemplate.userId, userId)))
    .returning();

  const versions = await db
    .select()
    .from(chatTemplateVersion)
    .where(eq(chatTemplateVersion.templateId, templateId))
    .orderBy(desc(chatTemplateVersion.versionNumber));

  return toTemplateDto(updatedTemplate ?? template, versions);
}

export async function rollbackTemplateVersion(
  userId: string,
  templateId: string,
  versionId: string,
): Promise<ChatTemplateWithVersionsDto> {
  const [template] = await db
    .select()
    .from(chatTemplate)
    .where(and(eq(chatTemplate.id, templateId), eq(chatTemplate.userId, userId)))
    .limit(1);

  if (!template) {
    throw new Error("Template not found.");
  }

  const [version] = await db
    .select()
    .from(chatTemplateVersion)
    .where(
      and(
        eq(chatTemplateVersion.id, versionId),
        eq(chatTemplateVersion.templateId, templateId),
      ),
    )
    .limit(1);

  if (!version) {
    throw new Error("Template version not found.");
  }

  if (version.status !== "published") {
    throw new Error("Only published versions can be activated via rollback.");
  }

  const [updatedTemplate] = await db
    .update(chatTemplate)
    .set({
      activeVersionId: versionId,
      updatedAt: new Date(),
    })
    .where(and(eq(chatTemplate.id, templateId), eq(chatTemplate.userId, userId)))
    .returning();

  const versions = await db
    .select()
    .from(chatTemplateVersion)
    .where(eq(chatTemplateVersion.templateId, templateId))
    .orderBy(desc(chatTemplateVersion.versionNumber));

  return toTemplateDto(updatedTemplate ?? template, versions);
}

export async function updateTemplateExperiment(
  userId: string,
  templateId: string,
  input: {
    readonly experimentVersionId: string | null;
    readonly experimentTrafficPct: number;
  },
): Promise<ChatTemplateWithVersionsDto> {
  const [template] = await db
    .select()
    .from(chatTemplate)
    .where(and(eq(chatTemplate.id, templateId), eq(chatTemplate.userId, userId)))
    .limit(1);

  if (!template) {
    throw new Error("Template not found.");
  }

  if (input.experimentVersionId) {
    const [version] = await db
      .select()
      .from(chatTemplateVersion)
      .where(
        and(
          eq(chatTemplateVersion.id, input.experimentVersionId),
          eq(chatTemplateVersion.templateId, templateId),
        ),
      )
      .limit(1);

    if (!version || version.status !== "published") {
      throw new Error("Experiment version must be a published version of this template.");
    }
  }

  const clampedTraffic = input.experimentVersionId
    ? Math.max(0, Math.min(100, Math.round(input.experimentTrafficPct)))
    : 0;

  const [updatedTemplate] = await db
    .update(chatTemplate)
    .set({
      experimentVersionId: input.experimentVersionId,
      experimentTrafficPct: clampedTraffic,
      updatedAt: new Date(),
    })
    .where(and(eq(chatTemplate.id, templateId), eq(chatTemplate.userId, userId)))
    .returning();

  const versions = await db
    .select()
    .from(chatTemplateVersion)
    .where(eq(chatTemplateVersion.templateId, templateId))
    .orderBy(desc(chatTemplateVersion.versionNumber));

  return toTemplateDto(updatedTemplate ?? template, versions);
}

export async function deleteTemplate(
  userId: string,
  templateId: string,
): Promise<void> {
  await db
    .delete(chatTemplate)
    .where(and(eq(chatTemplate.id, templateId), eq(chatTemplate.userId, userId)));
}
