import { defineTool } from "eve/tools";
import { z } from "zod";
import { getPublishedTemplateBySlug } from "@/lib/db/templates";
import { evaluateContextReadiness } from "@/lib/templates/agent-loop";
import { BUILTIN_TEMPLATE_BLOCKS } from "@/lib/templates/blocks";
import { buildTemplateContext } from "@/lib/templates/context";
import { renderTemplate } from "@/lib/templates/engine";
import {
  resolveTemplateToolCalls,
  selectTemplateVersionForRun,
} from "@/lib/templates/execution";

export default defineTool({
  description:
    "Load and strictly render one of the signed-in user's published eve chat templates by slug, returning rendered text, diagnostics, and resolved tool call definitions.",
  inputSchema: z.object({
    slug: z.string().min(1).describe("Published template slug."),
    params: z
      .record(z.string(), z.unknown())
      .optional()
      .describe("Optional parameter values keyed by template variable name."),
  }),
  async execute({ slug, params }, ctx) {
    const userId = ctx.session.auth.current?.principalId;
    if (!userId || userId === "anonymous" || userId === "local-dev") {
      throw new Error("A signed-in user is required to load saved templates.");
    }

    const template = await getPublishedTemplateBySlug(userId, slug);
    if (!template) {
      throw new Error(`Published template "${slug}" was not found.`);
    }

    const selected = selectTemplateVersionForRun(template);
    if (!selected) {
      throw new Error(`Template "${slug}" has no published version.`);
    }

    const baseContext = buildTemplateContext({ params });
    const evalContext: Record<string, unknown> = {
      ...baseContext,
      ...baseContext.params,
    };

    const rendered = renderTemplate(selected.version.body, evalContext, {
      mode: "strict",
      partials: BUILTIN_TEMPLATE_BLOCKS,
    });

    const toolCallsResult = resolveTemplateToolCalls(
      selected.version.toolCalls,
      evalContext,
      BUILTIN_TEMPLATE_BLOCKS,
    );

    const diagnostics = [
      ...rendered.diagnostics,
      ...(toolCallsResult.ok ? [] : toolCallsResult.diagnostics),
    ];

    const agentSpec = selected.version.agentSpec ?? null;
    const contextReadiness = agentSpec?.contextContract
      ? evaluateContextReadiness({
          contextContract: agentSpec.contextContract,
        })
      : null;

    return {
      slug: template.slug,
      name: template.name,
      versionNumber: selected.version.versionNumber,
      variant: selected.variant,
      rendered: rendered.output,
      diagnostics,
      toolCalls: toolCallsResult.resolved,
      hints: selected.version.hints,
      agentSpec,
      rubric: selected.version.rubric ?? null,
      assessmentConfig: selected.version.assessmentConfig ?? null,
      applicableStandardIds: agentSpec?.applicableStandardIds ?? [],
      contextReadiness,
    };
  },
});
