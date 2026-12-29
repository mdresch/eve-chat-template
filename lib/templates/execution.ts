import { BUILTIN_TEMPLATE_BLOCKS } from "./blocks.ts";
import { renderTemplate, type TemplateDiagnostic } from "./engine.ts";
import type {
  ChatTemplateVersionDto,
  ChatTemplateWithVersionsDto,
  TemplateToolCallDefinition,
} from "./types.ts";

export type ResolvedTemplateToolCall = {
  readonly toolName: string;
  readonly description?: string;
  readonly args: Record<string, unknown>;
};

export type PlannedTaskStep = {
  readonly id: string;
  readonly title: string;
  readonly toolName?: string;
};

export type TemplateExecutionMetadata = {
  readonly templateSlug: string;
  readonly templateName: string;
  readonly versionNumber: number;
  readonly variant: "active" | "experiment";
  readonly toolCalls: readonly ResolvedTemplateToolCall[];
  readonly followUps: readonly string[];
  readonly plannedSteps: readonly PlannedTaskStep[];
};

const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export function selectTemplateVersionForRun(
  template: ChatTemplateWithVersionsDto,
  randomValue?: number,
): {
  readonly version: ChatTemplateVersionDto;
  readonly variant: "active" | "experiment";
} | null {
  const activeVersion =
    template.versions.find(
      (ver) => ver.id === template.activeVersionId && ver.status === "published",
    ) ?? template.versions.find((ver) => ver.status === "published");

  if (!activeVersion) {
    return null;
  }

  if (template.experimentVersionId && template.experimentTrafficPct > 0) {
    const expVersion = template.versions.find(
      (ver) =>
        ver.id === template.experimentVersionId && ver.status === "published",
    );
    if (expVersion) {
      const roll = randomValue ?? Math.random();
      if (roll * 100 < template.experimentTrafficPct) {
        return { version: expVersion, variant: "experiment" };
      }
    }
  }

  return { version: activeVersion, variant: "active" };
}

function resolveValueRecursively(
  value: unknown,
  context: Record<string, unknown>,
  partials: Readonly<Record<string, string>>,
  diagnostics: TemplateDiagnostic[],
): unknown {
  if (typeof value === "string") {
    const rendered = renderTemplate(value, context, {
      mode: "strict",
      partials,
    });
    for (const diag of rendered.diagnostics) {
      diagnostics.push(diag);
    }
    return rendered.output;
  }

  if (Array.isArray(value)) {
    return value.map((item) =>
      resolveValueRecursively(item, context, partials, diagnostics),
    );
  }

  if (typeof value === "object" && value !== null) {
    const source = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(source)) {
      if (
        !FORBIDDEN_KEYS.has(key) &&
        Object.prototype.hasOwnProperty.call(source, key)
      ) {
        out[key] = resolveValueRecursively(
          source[key],
          context,
          partials,
          diagnostics,
        );
      }
    }
    return out;
  }

  return value;
}

export function resolveTemplateToolCalls(
  toolCalls: readonly TemplateToolCallDefinition[],
  context: Record<string, unknown>,
  partials: Readonly<Record<string, string>> = BUILTIN_TEMPLATE_BLOCKS,
):
  | { readonly ok: true; readonly resolved: readonly ResolvedTemplateToolCall[] }
  | {
      readonly ok: false;
      readonly diagnostics: readonly TemplateDiagnostic[];
      readonly resolved: readonly ResolvedTemplateToolCall[];
    } {
  const diagnostics: TemplateDiagnostic[] = [];
  const resolved: ResolvedTemplateToolCall[] = [];

  for (const call of toolCalls) {
    const resolvedArgs = resolveValueRecursively(
      call.argsTemplate,
      context,
      partials,
      diagnostics,
    );
    const argsRecord =
      typeof resolvedArgs === "object" &&
      resolvedArgs !== null &&
      !Array.isArray(resolvedArgs)
        ? (resolvedArgs as Record<string, unknown>)
        : {};
    resolved.push({
      toolName: call.toolName,
      description: call.description,
      args: argsRecord,
    });
  }

  const hasErrors = diagnostics.some((diag) => diag.severity === "error");
  if (hasErrors) {
    return { ok: false, diagnostics, resolved };
  }

  return { ok: true, resolved };
}

function formatReadableToolLabel(toolName: string): string {
  const clean = toolName
    .replace(/[_-]+/g, " ")
    .replace(/\b\w/g, (char) => char.toUpperCase());
  return `Run ${clean}`;
}

export function derivePlannedStepsFromTemplate(
  toolCalls: readonly ResolvedTemplateToolCall[],
): readonly PlannedTaskStep[] {
  return toolCalls.map((call, index) => ({
    id: `planned:${index}:${call.toolName}`,
    title: call.description?.trim() || formatReadableToolLabel(call.toolName),
    toolName: call.toolName,
  }));
}

export function buildTemplateClientContext(
  meta: TemplateExecutionMetadata,
): string {
  const lines: string[] = [
    `This turn was triggered from eve chat template "${meta.templateName}" (slug: ${meta.templateSlug}, version: v${meta.versionNumber}, variant: ${meta.variant}).`,
  ];

  if (meta.toolCalls.length > 0) {
    lines.push(
      "The template declared these parameterized tool steps (respect enabled connections, sandbox rules, and HITL approval gates before executing):",
    );
    for (const call of meta.toolCalls) {
      const desc = call.description ? ` — ${call.description}` : "";
      let argsText = "{}";
      try {
        argsText = JSON.stringify(call.args);
      } catch {
        argsText = "{}";
      }
      lines.push(`- ${call.toolName}${desc}: ${argsText}`);
    }
  }

  return lines.join("\n");
}
