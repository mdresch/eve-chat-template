import { BUILTIN_TEMPLATE_BLOCKS } from "./blocks.ts";
import { parseTemplate, renderTemplate } from "./engine.ts";
import type {
  TemplateParameterDefinition,
  TemplateToolCallDefinition,
} from "./types.ts";

const BUILTIN_CONTEXT_ROOTS = new Set([
  "user",
  "chat",
  "turn",
  "tool_result",
  "connections",
]);

export type TemplateDocEntry = {
  readonly name: string;
  readonly slug: string;
  readonly category?: string | null;
  readonly description?: string | null;
  readonly versionNumber: number;
  readonly body: string;
  readonly parametersSchema: readonly TemplateParameterDefinition[];
  readonly toolCalls?: readonly TemplateToolCallDefinition[];
};

export type TemplateDocSummary = {
  readonly name: string;
  readonly slug: string;
  readonly category: string | null;
  readonly versionNumber: number;
  readonly referencedVariables: readonly string[];
  readonly undocumentedVariables: readonly string[];
  readonly referencedPartials: readonly string[];
  readonly toolCallNames: readonly string[];
  readonly markdown: string;
};

export type DiffLine = {
  readonly kind: "same" | "added" | "removed";
  readonly text: string;
};

function escapeMarkdownCell(value: string): string {
  return value.replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
}

function getVariableRoot(variable: string): string {
  const dotIndex = variable.indexOf(".");
  return dotIndex === -1 ? variable : variable.slice(0, dotIndex);
}

function setNestedValue(
  target: Record<string, unknown>,
  path: string,
  value: unknown,
): void {
  const parts = path.split(".");
  if (parts.length === 0) {
    return;
  }
  let current: Record<string, unknown> = target;
  for (let i = 0; i < parts.length - 1; i += 1) {
    const segment = parts[i]!;
    if (
      segment === "__proto__" ||
      segment === "constructor" ||
      segment === "prototype"
    ) {
      return;
    }
    const existing = current[segment];
    if (typeof existing === "object" && existing !== null && !Array.isArray(existing)) {
      current = existing as Record<string, unknown>;
    } else {
      const next: Record<string, unknown> = {};
      current[segment] = next;
      current = next;
    }
  }
  const leaf = parts[parts.length - 1]!;
  if (leaf === "__proto__" || leaf === "constructor" || leaf === "prototype") {
    return;
  }
  current[leaf] = value;
}

function buildSampleContextForDoc(
  parametersSchema: readonly TemplateParameterDefinition[],
): Record<string, unknown> {
  const params: Record<string, unknown> = {};
  const sample: Record<string, unknown> = {
    user: { name: "Alex", email: "alex@example.com" },
    chat: { id: "chat_example", title: "Example chat" },
    turn: { lastAssistantText: "Previous reply summary.", messageCount: 2 },
    tool_result: {
      summary: "Operation completed cleanly.",
      lastToolName: "bash",
      status: "completed",
    },
    connections: { enabled: ["linear", "notion"] },
    params,
  };

  for (const param of parametersSchema) {
    const sampleValue =
      param.default !== undefined
        ? param.default
        : param.type === "number"
          ? 0
          : param.type === "boolean"
            ? true
            : param.type === "enum"
              ? (param.options?.[0] ?? "option")
              : `<${param.name}>`;
    params[param.name] = sampleValue;
    setNestedValue(sample, param.name, sampleValue);
  }

  return sample;
}

export function generateTemplateDocEntry(
  entry: TemplateDocEntry,
): TemplateDocSummary {
  const parsed = parseTemplate(entry.body);
  const documentedNames = new Set(entry.parametersSchema.map((param) => param.name));

  const undocumentedVariables = parsed.referencedVariables.filter((variable) => {
    const root = getVariableRoot(variable);
    if (BUILTIN_CONTEXT_ROOTS.has(root)) {
      return false;
    }
    if (documentedNames.has(variable) || documentedNames.has(root)) {
      return false;
    }
    if (root === "params") {
      const paramName = variable.slice("params.".length).split(".")[0] ?? "";
      if (paramName && documentedNames.has(paramName)) {
        return false;
      }
    }
    return true;
  });

  const sampleContext = buildSampleContextForDoc(entry.parametersSchema);
  const rendered = renderTemplate(entry.body, sampleContext, {
    mode: "lenient",
    partials: BUILTIN_TEMPLATE_BLOCKS,
  });

  const toolCalls = entry.toolCalls ?? [];
  const lines: string[] = [
    `## ${entry.name} (\`${entry.slug}\`)`,
    "",
    `- **Slug:** \`${entry.slug}\``,
    `- **Version:** \`v${entry.versionNumber}\``,
  ];

  if (entry.category) {
    lines.push(`- **Category:** ${entry.category}`);
  }
  if (entry.description) {
    lines.push("", entry.description);
  }

  lines.push("", "### Parameters", "");
  if (entry.parametersSchema.length === 0) {
    lines.push("No explicit parameters declared.");
  } else {
    lines.push(
      "| Name | Type | Required | Default | Description |",
      "| --- | --- | --- | --- | --- |",
    );
    for (const param of entry.parametersSchema) {
      const defaultValue =
        param.default !== undefined ? `\`${escapeMarkdownCell(String(param.default))}\`` : "—";
      const description = param.description
        ? escapeMarkdownCell(param.description)
        : param.options?.length
          ? `Options: ${param.options.map((opt) => `\`${escapeMarkdownCell(opt)}\``).join(", ")}`
          : "—";
      lines.push(
        `| \`${escapeMarkdownCell(param.name)}\` | \`${param.type}\` | ${param.required ? "yes" : "no"} | ${defaultValue} | ${description} |`,
      );
    }
  }

  if (undocumentedVariables.length > 0) {
    lines.push(
      "",
      `> **Undocumented variables detected:** ${undocumentedVariables.map((v) => `\`${v}\``).join(", ")}`,
    );
  }

  if (parsed.referencedPartials.length > 0) {
    lines.push(
      "",
      "### Partials Referenced",
      "",
      ...parsed.referencedPartials.map((name) => `- \`${name}\``),
    );
  }

  if (toolCalls.length > 0) {
    lines.push("", "### Declared Tool Calls", "");
    for (const toolCall of toolCalls) {
      const argKeys = Object.keys(toolCall.argsTemplate);
      const argsSummary =
        argKeys.length > 0
          ? ` (args: ${argKeys.map((key) => `\`${key}\``).join(", ")})`
          : "";
      const desc = toolCall.description ? ` — ${toolCall.description}` : "";
      lines.push(`- \`${toolCall.toolName}\`${argsSummary}${desc}`);
    }
  }

  if (rendered.output.trim().length > 0) {
    lines.push(
      "",
      "### Example Rendered Output",
      "",
      "```markdown",
      rendered.output.trim(),
      "```",
    );
  }

  return {
    name: entry.name,
    slug: entry.slug,
    category: entry.category ?? null,
    versionNumber: entry.versionNumber,
    referencedVariables: parsed.referencedVariables,
    undocumentedVariables,
    referencedPartials: parsed.referencedPartials,
    toolCallNames: toolCalls.map((call) => call.toolName),
    markdown: lines.join("\n"),
  };
}

export function generateTemplatesDocumentation(
  entries: readonly TemplateDocEntry[],
): {
  readonly markdown: string;
  readonly summaries: readonly TemplateDocSummary[];
} {
  if (entries.length === 0) {
    return {
      markdown: [
        "# eve chat templates reference",
        "",
        "No published templates yet. Publish a template in `/templates` to generate documentation.",
      ].join("\n"),
      summaries: [],
    };
  }

  const summaries = entries.map((entry) => generateTemplateDocEntry(entry));
  const markdown = [
    "# eve chat templates reference",
    "",
    `Generated documentation for ${summaries.length} published template${summaries.length === 1 ? "" : "s"}.`,
    "",
    ...summaries.map((summary) => summary.markdown),
  ].join("\n\n");

  return { markdown, summaries };
}

/**
 * Computes a simple LCS-based line diff between two template version bodies
 * for the version history dialog.
 */
export function computeLineDiff(
  previousText: string,
  nextText: string,
): readonly DiffLine[] {
  const prev = previousText.replace(/\r\n/g, "\n").split("\n");
  const next = nextText.replace(/\r\n/g, "\n").split("\n");

  if (previousText === nextText) {
    return prev.map((text) => ({ kind: "same", text }));
  }

  const m = prev.length;
  const n = next.length;
  const dp: number[][] = Array.from({ length: m + 1 }, () =>
    Array<number>(n + 1).fill(0),
  );

  for (let i = m - 1; i >= 0; i -= 1) {
    for (let j = n - 1; j >= 0; j -= 1) {
      if (prev[i] === next[j]) {
        dp[i]![j] = dp[i + 1]![j + 1]! + 1;
      } else {
        dp[i]![j] = Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
      }
    }
  }

  const result: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (prev[i] === next[j]) {
      result.push({ kind: "same", text: prev[i]! });
      i += 1;
      j += 1;
    } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) {
      result.push({ kind: "removed", text: prev[i]! });
      i += 1;
    } else {
      result.push({ kind: "added", text: next[j]! });
      j += 1;
    }
  }

  while (i < m) {
    result.push({ kind: "removed", text: prev[i]! });
    i += 1;
  }
  while (j < n) {
    result.push({ kind: "added", text: next[j]! });
    j += 1;
  }

  return result;
}
