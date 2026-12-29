"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import {
  createTemplate,
  createTemplateVersion,
  deleteTemplate,
  publishTemplateVersion,
  rollbackTemplateVersion,
  updateTemplateExperiment,
  updateTemplateMetadata,
} from "@/lib/db/templates";
import { getServerViewer } from "@/lib/session";

const parameterSchema = z.object({
  name: z.string().trim().min(1).max(80),
  type: z.enum(["string", "number", "boolean", "enum"]),
  label: z.string().trim().max(120).optional(),
  required: z.boolean().optional(),
  default: z.union([z.string(), z.number(), z.boolean()]).optional(),
  description: z.string().trim().max(400).optional(),
  options: z.array(z.string().trim().min(1)).readonly().optional(),
});

const toolCallSchema = z.object({
  toolName: z.string().trim().min(1).max(100),
  description: z.string().trim().max(400).optional(),
  argsTemplate: z.record(z.string(), z.unknown()),
});

const hintsSchema = z
  .object({
    helpText: z.string().trim().max(600).optional(),
    followUps: z.array(z.string().trim().min(1).max(200)).optional(),
  })
  .nullable()
  .optional();

const createTemplateInputSchema = z.object({
  name: z.string().trim().min(1).max(120),
  slug: z.string().trim().max(120).optional(),
  description: z.string().trim().max(500).nullable().optional(),
  category: z.string().trim().max(80).nullable().optional(),
  body: z.string().min(1).max(20_000),
  parametersSchema: z.array(parameterSchema).optional(),
  toolCalls: z.array(toolCallSchema).optional(),
  hints: hintsSchema,
  changelog: z.string().trim().max(300).nullable().optional(),
});

const updateMetadataInputSchema = z.object({
  templateId: z.string().min(1),
  name: z.string().trim().min(1).max(120),
  slug: z.string().trim().max(120).optional(),
  description: z.string().trim().max(500).nullable().optional(),
  category: z.string().trim().max(80).nullable().optional(),
});

const createVersionInputSchema = z.object({
  templateId: z.string().min(1),
  body: z.string().min(1).max(20_000),
  parametersSchema: z.array(parameterSchema).optional(),
  toolCalls: z.array(toolCallSchema).optional(),
  hints: hintsSchema,
  changelog: z.string().trim().max(300).nullable().optional(),
});

const versionTargetSchema = z.object({
  templateId: z.string().min(1),
  versionId: z.string().min(1),
});

const experimentInputSchema = z.object({
  templateId: z.string().min(1),
  experimentVersionId: z.string().min(1).nullable(),
  experimentTrafficPct: z.number().min(0).max(100),
});

async function requireViewer() {
  const viewer = await getServerViewer();
  if (!viewer) {
    throw new Error("Sign in to manage templates.");
  }
  return viewer;
}

export async function createTemplateAction(
  input: z.infer<typeof createTemplateInputSchema>,
) {
  const viewer = await requireViewer();
  const parsed = createTemplateInputSchema.parse(input);
  const created = await createTemplate(viewer.id, parsed);
  revalidatePath("/templates");
  return created;
}

export async function updateTemplateMetadataAction(
  input: z.infer<typeof updateMetadataInputSchema>,
) {
  const viewer = await requireViewer();
  const parsed = updateMetadataInputSchema.parse(input);
  const updated = await updateTemplateMetadata(viewer.id, parsed.templateId, parsed);
  revalidatePath("/templates");
  return updated;
}

export async function createTemplateVersionAction(
  input: z.infer<typeof createVersionInputSchema>,
) {
  const viewer = await requireViewer();
  const parsed = createVersionInputSchema.parse(input);
  const updated = await createTemplateVersion(viewer.id, parsed.templateId, parsed);
  revalidatePath("/templates");
  return updated;
}

export async function publishTemplateVersionAction(
  input: z.infer<typeof versionTargetSchema>,
) {
  const viewer = await requireViewer();
  const parsed = versionTargetSchema.parse(input);
  const updated = await publishTemplateVersion(
    viewer.id,
    parsed.templateId,
    parsed.versionId,
  );
  revalidatePath("/templates");
  return updated;
}

export async function rollbackTemplateVersionAction(
  input: z.infer<typeof versionTargetSchema>,
) {
  const viewer = await requireViewer();
  const parsed = versionTargetSchema.parse(input);
  const updated = await rollbackTemplateVersion(
    viewer.id,
    parsed.templateId,
    parsed.versionId,
  );
  revalidatePath("/templates");
  return updated;
}

export async function updateTemplateExperimentAction(
  input: z.infer<typeof experimentInputSchema>,
) {
  const viewer = await requireViewer();
  const parsed = experimentInputSchema.parse(input);
  const updated = await updateTemplateExperiment(viewer.id, parsed.templateId, {
    experimentVersionId: parsed.experimentVersionId,
    experimentTrafficPct: parsed.experimentTrafficPct,
  });
  revalidatePath("/templates");
  return updated;
}

export async function deleteTemplateAction(templateId: string) {
  const viewer = await requireViewer();
  const id = z.string().min(1).parse(templateId);
  await deleteTemplate(viewer.id, id);
  revalidatePath("/templates");
  return { ok: true as const };
}
