export type TemplateBlockDefinition = {
  readonly name: string;
  readonly description: string;
  readonly body: string;
};

const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export const BUILTIN_TEMPLATE_BLOCK_LIST: readonly TemplateBlockDefinition[] = [
  {
    name: "tool_usage_instructions",
    description: "Concise guidance on which tools and enabled connections to use.",
    body: [
      "### Tool Usage",
      '{{#if connections.enabled}}Use these enabled connections when relevant: {{connections.enabled | join:", "}}.{{else}}No external connections are enabled; rely on local tools and provided context.{{/if}}{{#if note}}\n{{note}}{{/if}}',
    ].join("\n"),
  },
  {
    name: "error_summary",
    description: "Structured error heading, message, and optional troubleshooting hint.",
    body: [
      '### {{heading | default:"Error Summary"}}',
      '{{#if message}}- **Details:** {{message}}{{else}}- **Details:** {{tool_result.summary | default:"No error details provided."}}{{/if}}{{#if hint}}\n- **Hint:** {{hint}}{{/if}}',
    ].join("\n"),
  },
  {
    name: "file_changes_list",
    description: "Markdown list iterating over { path, status } file change entries.",
    body: [
      '### {{heading | default:"File Changes"}}',
      '{{#each files}}{{#if @first}}{{else}}\n{{/if}}- `{{this.path}}` ({{this.status | default:"modified"}}){{else}}- No file changes reported.{{/each}}',
    ].join("\n"),
  },
  {
    name: "next_steps_hint",
    description: "Short contextual follow-up prompt section.",
    body: [
      '### {{heading | default:"Suggested Next Steps"}}',
      '{{#if step}}- {{step}}{{#if steps}}\n{{/if}}{{/if}}{{#each steps}}{{#if @first}}{{else}}\n{{/if}}- {{this}}{{else}}{{#unless step}}- Confirm whether to proceed with these changes or adjust the plan.{{/unless}}{{/each}}',
    ].join("\n"),
  },
] as const;

export const BUILTIN_TEMPLATE_BLOCKS: Readonly<Record<string, string>> =
  Object.fromEntries(
    BUILTIN_TEMPLATE_BLOCK_LIST.map((block) => [block.name, block.body]),
  );

export function mergeTemplatePartials(
  customPartials?: Readonly<Record<string, string>>,
): Record<string, string> {
  const merged: Record<string, string> = Object.create(null) as Record<string, string>;

  for (const [name, body] of Object.entries(BUILTIN_TEMPLATE_BLOCKS)) {
    if (!FORBIDDEN_KEYS.has(name)) {
      merged[name] = body;
    }
  }

  if (customPartials) {
    for (const key of Object.keys(customPartials)) {
      if (
        !FORBIDDEN_KEYS.has(key) &&
        Object.prototype.hasOwnProperty.call(customPartials, key)
      ) {
        const body = customPartials[key];
        if (typeof body === "string") {
          merged[key] = body;
        }
      }
    }
  }

  return merged;
}
