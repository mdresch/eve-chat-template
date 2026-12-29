import type {
  ChatTemplateWithVersionsDto,
  TemplateHintsDefinition,
  TemplateParameterDefinition,
  TemplateParameterType,
} from "./types.ts";

export type TemplateStarterPreset = {
  readonly id: string;
  readonly name: string;
  readonly slug: string;
  readonly category: string;
  readonly description: string;
  readonly body: string;
  readonly parametersSchema: readonly TemplateParameterDefinition[];
  readonly hints: TemplateHintsDefinition;
  readonly sampleValues: Readonly<Record<string, unknown>>;
};

export const STARTER_TEMPLATE_PRESETS: readonly TemplateStarterPreset[] = [
  {
    id: "ideation-document",
    name: "Ideation Document",
    slug: "ideation-document",
    category: "pmbok",
    description:
      "One-page PMBOK-aligned ideation artifact ready as input to a Business Case.",
    body: [
      "Use the ideation specialist to draft a tight, one-page Ideation Document for **{{project_name}}**.",
      "{{#if destination}}Publish the result to **{{destination}}** when ready.{{/if}}",
      "",
      "## Raw Idea",
      "{{raw_idea}}",
      "",
      "{{#if target_users}}",
      "## Target Users / Audience",
      "{{target_users}}",
      "{{/if}}",
      "",
      "{{#if constraints}}",
      "## Known Constraints & Assumptions",
      "{{constraints}}",
      "{{/if}}",
      "",
      "## Required Structure",
      "Please produce a concise Ideation Document (roughly one page, ready as input to a Business Case) with these sections:",
      "1. **Problem / opportunity statement** — what is broken or missing, and for whom",
      "2. **Proposed idea** — what is being proposed in plain terms",
      "3. **Objectives** — measurable outcomes (not tasks)",
      "4. **Target users / audience** — primary users and stakeholders",
      "5. **Rough scope** — what is clearly in and clearly out",
      "6. **Assumptions** — what is taken as given that would change the idea if wrong",
      "7. **Open questions** — what must be answered before writing a Business Case",
      "",
      "{{#if user.name}}",
      "Prepared for {{user.name}}.",
      "{{/if}}",
    ].join("\n"),
    parametersSchema: [
      {
        name: "project_name",
        label: "Project / Initiative Name",
        type: "string",
        required: true,
        description: "Short working title for the idea",
      },
      {
        name: "raw_idea",
        label: "Raw Idea",
        type: "string",
        required: true,
        description: "Describe the problem or opportunity in your own words",
      },
      {
        name: "target_users",
        label: "Target Users",
        type: "string",
        required: false,
        description: "Who benefits or is affected",
      },
      {
        name: "constraints",
        label: "Constraints / Assumptions",
        type: "string",
        required: false,
        description: "Budget, timeline, compliance, or technical limits",
      },
      {
        name: "destination",
        label: "Publish Destination",
        type: "enum",
        required: false,
        default: "Notion",
        options: ["Notion", "Linear", "Shortcut"],
        description: "Where pmbok-specialist should publish deliverables",
      },
    ],
    hints: {
      helpText:
        "Provide a rough idea in plain language. eve will structure it into a one-page Ideation Document ready for the Business Case stage.",
      followUps: [
        "Turn this Ideation Document into a Business Case",
        "Identify the top 3 riskiest assumptions to validate first",
        "Run the full PMBOK pipeline and publish to Notion",
      ],
    },
    sampleValues: {
      project_name: "Customer Onboarding Portal",
      raw_idea:
        "Self-service onboarding hub where new enterprise customers track setup tasks, share credentials securely, and monitor go-live milestones without long email threads.",
      target_users:
        "Implementation managers, enterprise customer admins, and solutions engineers.",
      constraints:
        "Must launch MVP within 8 weeks using existing auth and avoid storing raw secrets in ticket systems.",
      destination: "Notion",
    },
  },
  {
    id: "spark-document",
    name: "Spark Document",
    slug: "spark-document",
    category: "ideation",
    description:
      "Half-page pre-ideation capture to decide whether an early spark should be explored, spiked, or parked.",
    body: [
      "Draft a crisp half-page **Spark Document** for **{{spark_title}}** so we can decide whether to promote it into a full Ideation Document.",
      "",
      "## The Spark",
      "{{spark_summary}}",
      "",
      "{{#if trigger_signal}}",
      "## Why Now (Signal / Trigger)",
      "{{trigger_signal}}",
      "{{/if}}",
      "",
      "## Required Structure",
      "Keep every section to 2-4 bullets maximum:",
      "1. **The Spark** — one-sentence pitch of the idea",
      '2. **Signal / Evidence** — what observation, customer pain, or trend triggered this ({{evidence_source | default:"internal observation"}})',
      "3. **Who Cares** — primary user or business beneficiary",
      "4. **Why Now** — what changed that makes this timely",
      "5. **Fastest Proof** — smallest experiment or check to test desirability/feasibility",
      "6. **Kill Criteria** — what would immediately invalidate this spark",
      "7. **Recommendation** — **Promote to Ideation**, **Run a 48h spike**, or **Park** (with rationale)",
    ].join("\n"),
    parametersSchema: [
      {
        name: "spark_title",
        label: "Spark Title",
        type: "string",
        required: true,
        description: "Short catchy title for the early-stage idea",
      },
      {
        name: "spark_summary",
        label: "What is the spark?",
        type: "string",
        required: true,
        description: "A rough sentence or two capturing the thought",
      },
      {
        name: "trigger_signal",
        label: "Trigger / Signal",
        type: "string",
        required: false,
        description: "Customer feedback, metric shift, incident, or market event",
      },
      {
        name: "evidence_source",
        label: "Evidence Source",
        type: "string",
        required: false,
        default: "internal observation",
        description: "Where the signal came from",
      },
    ],
    hints: {
      helpText:
        "Use this for early ideas before investing in a full Ideation Document or Business Case.",
      followUps: [
        "Promote this spark into a full Ideation Document",
        "Design a 48-hour validation experiment",
        "List the biggest blind spots and kill criteria",
      ],
    },
    sampleValues: {
      spark_title: "Automated Status Digest",
      spark_summary:
        "Weekly Slack digest generated from completed Linear/Shortcut stories and open blockers so stakeholders skip status meetings.",
      trigger_signal:
        "Three project leads reported spending 2+ hours every Friday manually summarizing sprint updates.",
      evidence_source: "Q4 internal retrospective notes",
    },
  },
];

const PARAMETER_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_-]*$/;
const FORBIDDEN_PARAMETER_NAMES = new Set([
  "__proto__",
  "constructor",
  "prototype",
]);
const VALID_PARAMETER_TYPES = new Set<TemplateParameterType>([
  "string",
  "number",
  "boolean",
  "enum",
]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parseParametersSchemaJson(rawJson: string):
  | { readonly ok: true; readonly parameters: TemplateParameterDefinition[] }
  | { readonly ok: false; readonly error: string } {
  const trimmed = rawJson.trim();
  if (!trimmed) {
    return { ok: false, error: "Paste a JSON array of parameter definitions." };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Invalid JSON.";
    return { ok: false, error: `Invalid JSON: ${message}` };
  }

  let list: unknown;
  if (Array.isArray(parsed)) {
    list = parsed;
  } else if (isPlainObject(parsed)) {
    if (Array.isArray(parsed.parameters)) {
      list = parsed.parameters;
    } else if (Array.isArray(parsed.parametersSchema)) {
      list = parsed.parametersSchema;
    } else {
      return {
        ok: false,
        error:
          'Expected a JSON array `[...]` or an object with a "parameters" or "parametersSchema" array.',
      };
    }
  } else {
    return {
      ok: false,
      error: "Parameters JSON must be an array of parameter objects.",
    };
  }

  const seenNames = new Set<string>();
  const parameters: TemplateParameterDefinition[] = [];

  for (let i = 0; i < (list as unknown[]).length; i += 1) {
    const entry = (list as unknown[])[i];
    const prefix = `Parameter #${i + 1}`;

    if (!isPlainObject(entry)) {
      return { ok: false, error: `${prefix} must be a JSON object.` };
    }

    const rawName = entry.name;
    if (typeof rawName !== "string" || rawName.trim().length === 0) {
      return { ok: false, error: `${prefix} is missing a non-empty "name" string.` };
    }
    const name = rawName.trim();
    if (FORBIDDEN_PARAMETER_NAMES.has(name)) {
      return { ok: false, error: `${prefix} uses forbidden name "${name}".` };
    }
    if (!PARAMETER_NAME_PATTERN.test(name)) {
      return {
        ok: false,
        error: `${prefix} name "${name}" must start with a letter or underscore and contain only letters, numbers, hyphens, or underscores.`,
      };
    }
    if (seenNames.has(name)) {
      return { ok: false, error: `Duplicate parameter name "${name}".` };
    }
    seenNames.add(name);

    const rawType = entry.type === undefined ? "string" : entry.type;
    if (
      typeof rawType !== "string" ||
      !VALID_PARAMETER_TYPES.has(rawType as TemplateParameterType)
    ) {
      return {
        ok: false,
        error: `${prefix} ("${name}") has invalid type "${String(rawType)}". Allowed: string, number, boolean, enum.`,
      };
    }
    const type = rawType as TemplateParameterType;

    let label: string | undefined;
    if (entry.label !== undefined) {
      if (typeof entry.label !== "string") {
        return { ok: false, error: `${prefix} ("${name}") "label" must be a string.` };
      }
      const trimmedLabel = entry.label.trim();
      label = trimmedLabel.length > 0 ? trimmedLabel : undefined;
    }

    let required = false;
    if (entry.required !== undefined) {
      if (typeof entry.required !== "boolean") {
        return {
          ok: false,
          error: `${prefix} ("${name}") "required" must be a boolean.`,
        };
      }
      required = entry.required;
    }

    let description: string | undefined;
    if (entry.description !== undefined) {
      if (typeof entry.description !== "string") {
        return {
          ok: false,
          error: `${prefix} ("${name}") "description" must be a string.`,
        };
      }
      const trimmedDesc = entry.description.trim();
      description = trimmedDesc.length > 0 ? trimmedDesc : undefined;
    }

    let options: string[] | undefined;
    if (entry.options !== undefined) {
      if (!Array.isArray(entry.options)) {
        return {
          ok: false,
          error: `${prefix} ("${name}") "options" must be an array of strings.`,
        };
      }
      const deduped = new Set<string>();
      for (const opt of entry.options) {
        if (typeof opt !== "string" || opt.trim().length === 0) {
          return {
            ok: false,
            error: `${prefix} ("${name}") "options" entries must be non-empty strings.`,
          };
        }
        deduped.add(opt.trim());
      }
      options = Array.from(deduped);
    }

    if (type === "enum" && (!options || options.length === 0)) {
      return {
        ok: false,
        error: `${prefix} ("${name}") has type "enum" and requires at least one entry in "options".`,
      };
    }

    let defaultValue: string | number | boolean | undefined;
    if (entry.default !== undefined && entry.default !== null) {
      if (type === "number") {
        const coerced =
          typeof entry.default === "number"
            ? entry.default
            : typeof entry.default === "string" && entry.default.trim() !== ""
              ? Number(entry.default)
              : Number.NaN;
        if (!Number.isFinite(coerced)) {
          return {
            ok: false,
            error: `${prefix} ("${name}") "default" must be a finite number.`,
          };
        }
        defaultValue = coerced;
      } else if (type === "boolean") {
        if (typeof entry.default === "boolean") {
          defaultValue = entry.default;
        } else if (entry.default === "true" || entry.default === "false") {
          defaultValue = entry.default === "true";
        } else {
          return {
            ok: false,
            error: `${prefix} ("${name}") "default" must be a boolean.`,
          };
        }
      } else {
        defaultValue = String(entry.default);
      }
    }

    parameters.push({
      name,
      type,
      ...(label ? { label } : {}),
      required,
      ...(defaultValue !== undefined ? { default: defaultValue } : {}),
      ...(description ? { description } : {}),
      ...(options && options.length > 0 ? { options } : {}),
    });
  }

  return { ok: true, parameters };
}

export function serializeParametersSchemaJson(
  parameters: readonly TemplateParameterDefinition[],
): string {
  return JSON.stringify(parameters, null, 2);
}

const STARTER_CREATED_AT = "2026-01-01T00:00:00.000Z";

export function presetToTemplateDto(
  preset: TemplateStarterPreset,
): ChatTemplateWithVersionsDto {
  const templateId = `starter:${preset.id}`;
  const versionId = `${templateId}:v1`;
  return {
    id: templateId,
    userId: "starter",
    slug: preset.slug,
    name: preset.name,
    description: preset.description,
    category: preset.category,
    activeVersionId: versionId,
    experimentVersionId: null,
    experimentTrafficPct: 0,
    createdAt: STARTER_CREATED_AT,
    updatedAt: STARTER_CREATED_AT,
    versions: [
      {
        id: versionId,
        templateId,
        versionNumber: 1,
        status: "published",
        body: preset.body,
        parametersSchema: preset.parametersSchema,
        toolCalls: [],
        hints: preset.hints,
        changelog: "Built-in starter template",
        createdAt: STARTER_CREATED_AT,
      },
    ],
  };
}

export function mergePublishedAndStarterTemplates(
  published: readonly ChatTemplateWithVersionsDto[],
  presets: readonly TemplateStarterPreset[] = STARTER_TEMPLATE_PRESETS,
): {
  readonly published: readonly ChatTemplateWithVersionsDto[];
  readonly starters: readonly ChatTemplateWithVersionsDto[];
} {
  const publishedSlugs = new Set(
    published.map((template) => template.slug.trim().toLowerCase()),
  );
  const starters = presets
    .filter((preset) => !publishedSlugs.has(preset.slug.trim().toLowerCase()))
    .map(presetToTemplateDto);

  return { published, starters };
}

export function matchesTemplateQuery(
  query: string,
  fields: readonly (string | null | undefined)[],
): boolean {
  const tokens = query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  if (tokens.length === 0) {
    return true;
  }
  const haystack = fields
    .filter((field): field is string => typeof field === "string" && field.length > 0)
    .join(" ")
    .toLowerCase();
  return tokens.every((token) => haystack.includes(token));
}
