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
  {
    id: "prd-document",
    name: "Product Requirements Doc (PRD)",
    slug: "prd-document",
    category: "document",
    description:
      "Draft a structured Product Requirements Document in a document canvas artifact.",
    body: [
      "Create a structured **Product Requirements Document (PRD)** for **{{feature_name}}** inside a `document` canvas artifact using `canvas_create_artifact`.",
      "{{#if save_path}}Also save or copy the finished document to **{{save_path}}** in the workspace library.{{/if}}",
      "",
      "## Problem Statement",
      "{{problem_statement}}",
      "",
      "{{#if target_users}}",
      "## Target Users",
      "{{target_users}}",
      "{{/if}}",
      "",
      "{{#if success_metrics}}",
      "## Success Metrics",
      "{{success_metrics}}",
      "{{/if}}",
      "",
      "## Required Sections",
      "1. **Overview & Context** — summary of the feature and why it matters now",
      "2. **User Stories & Key Flows** — primary journeys and edge cases",
      "3. **Functional Requirements** — numbered P0 / P1 / P2 table with acceptance criteria",
      "4. **Non-Functional Requirements** — security, performance, reliability, and accessibility",
      "5. **Out of Scope** — explicit exclusions for v1",
      "6. **Rollout Plan & Open Questions** — milestones, metrics instrumentation, and unknowns",
    ].join("\n"),
    parametersSchema: [
      {
        name: "feature_name",
        label: "Feature Name",
        type: "string",
        required: true,
        description: "Short name of the feature or capability",
      },
      {
        name: "problem_statement",
        label: "Problem Statement",
        type: "string",
        required: true,
        description: "What user or business problem this solves",
      },
      {
        name: "target_users",
        label: "Target Users",
        type: "string",
        required: false,
        description: "Primary personas affected by this feature",
      },
      {
        name: "success_metrics",
        label: "Success Metrics",
        type: "string",
        required: false,
        description: "Target KPIs or measurable outcomes",
      },
      {
        name: "save_path",
        label: "Library Save Path",
        type: "string",
        required: false,
        description: "Optional POSIX path in the workspace library (e.g. /prds/feature.md)",
      },
    ],
    hints: {
      helpText:
        "eve will create a formatted PRD inside a document canvas so you can edit, review versions, or export to Word/Markdown.",
      followUps: [
        "Convert the P0 requirements into a delivery board",
        "Draft a Technical Design Spec (RFC) based on this PRD",
        "Generate an executive pitch slide deck from this PRD",
      ],
    },
    sampleValues: {
      feature_name: "Saved Workspace Templates",
      problem_statement:
        "Teams repeatedly recreate the same project briefs, budgets, and pitch decks from scratch across chats.",
      target_users: "Project managers, product leads, and operations analysts.",
      success_metrics:
        "40% reduction in setup time per new project and 60% weekly template reuse rate.",
      save_path: "/prds/saved-workspace-templates.md",
    },
  },
  {
    id: "executive-memo",
    name: "Executive Decision Memo",
    slug: "executive-memo",
    category: "document",
    description:
      "Write a crisp leadership decision memo comparing options with a clear recommendation.",
    body: [
      "Create a concise **Executive Decision Memo** on **{{decision_topic}}** inside a `document` canvas artifact.",
      "{{#if audience}}Tailor the tone and detail level for **{{audience}}**.{{/if}}",
      "",
      "## Context",
      "{{context}}",
      "",
      "## Options to Evaluate",
      "{{options}}",
      "",
      "{{#if recommendation}}",
      "## Proposed Recommendation",
      "{{recommendation}}",
      "{{/if}}",
      "",
      "## Required Sections",
      "Keep the entire memo readable in under 3 minutes:",
      "1. **Decision Requested** — single clear sentence plus target decision date",
      "2. **Context & Why Now** — concise background and cost of inaction",
      "3. **Options Comparison Table** — columns for Option, Impact, Effort, Risk, and Cost",
      "4. **Recommendation & Trade-offs** — chosen option and what we are explicitly giving up",
      "5. **Next Steps & Owners** — concrete actions if approved",
    ].join("\n"),
    parametersSchema: [
      {
        name: "decision_topic",
        label: "Decision Topic",
        type: "string",
        required: true,
        description: "The decision leadership needs to make",
      },
      {
        name: "context",
        label: "Context & Background",
        type: "string",
        required: true,
        description: "Brief summary of the situation and constraints",
      },
      {
        name: "options",
        label: "Options",
        type: "string",
        required: true,
        description: "List the competing options to compare",
      },
      {
        name: "recommendation",
        label: "Recommendation",
        type: "string",
        required: false,
        description: "Your preferred option and reasoning, if already leaning",
      },
      {
        name: "audience",
        label: "Audience",
        type: "string",
        required: false,
        default: "Executive Leadership",
        description: "Who will read and approve the memo",
      },
    ],
    hints: {
      helpText:
        "Use this when you need a tight, evidence-backed decision memo ready for executive review.",
      followUps: [
        "Tighten this memo to a single page",
        "Add a sensitivity analysis sheet comparing the options",
        "Turn this memo into a 5-slide executive deck",
      ],
    },
    sampleValues: {
      decision_topic: "Build vs. Buy Customer Analytics Dashboard",
      context:
        "Enterprise customers are requesting usage dashboards before Q3 renewals, and engineering has limited bandwidth.",
      options:
        "Option A: Build in-house with custom charts. Option B: Embed third-party BI tool. Option C: Hybrid MVP using existing warehouse queries.",
      recommendation:
        "Option C to hit Q3 renewal commitments while preserving long-term flexibility.",
      audience: "Executive Leadership",
    },
  },
  {
    id: "budget-forecast-sheet",
    name: "Budget & Forecast Sheet",
    slug: "budget-forecast-sheet",
    category: "sheet",
    description:
      "Generate a multi-tab spreadsheet with planned vs. actual spend, variance, and summary formulas.",
    body: [
      "Create a formula-driven **Budget & Forecast** workbook for **{{project_name}}** inside a `sheet` canvas artifact using `canvas_create_artifact`.",
      "Use **{{currency | default:\"EUR\"}}** as the reporting currency across **{{time_horizon}}**.",
      "",
      "## Cost Categories",
      "{{cost_categories}}",
      "",
      "{{#if assumptions}}",
      "## Planning Assumptions",
      "{{assumptions}}",
      "{{/if}}",
      "",
      "## Workbook Requirements",
      "- Create two tabs: `Budget` (line items, Planned, Actual, Variance `=C-D`, % Used `=IFERROR(D/C,0)`, and `SUM` totals row) and `Summary` (totals and `IF` status check).",
      "- Use only supported Excel formulas (`SUM`, `AVERAGE`, `IF`, `IFERROR`, `ROUND`, `COUNTIF`, `SUMIF`, basic arithmetic, and cross-sheet references). Avoid `SUMPRODUCT`.",
      "- Format currency and percent columns cleanly and bold header/total rows.",
    ].join("\n"),
    parametersSchema: [
      {
        name: "project_name",
        label: "Project / Team Name",
        type: "string",
        required: true,
        description: "Name of the project or budget owner",
      },
      {
        name: "currency",
        label: "Currency",
        type: "enum",
        required: false,
        default: "EUR",
        options: ["EUR", "USD", "GBP"],
        description: "Reporting currency for monetary columns",
      },
      {
        name: "time_horizon",
        label: "Time Horizon",
        type: "string",
        required: true,
        default: "FY 2027 (Q1–Q4)",
        description: "Budget window or fiscal period",
      },
      {
        name: "cost_categories",
        label: "Cost Categories",
        type: "string",
        required: true,
        description: "Comma-separated or bulleted line items to include",
      },
      {
        name: "assumptions",
        label: "Assumptions",
        type: "string",
        required: false,
        description: "Headcount, contingency, inflation, or cap assumptions",
      },
    ],
    hints: {
      helpText:
        "eve will build a live spreadsheet canvas with working formulas you can edit or export to .xlsx and .csv.",
      followUps: [
        "Add a conservative, base, and upside scenario tab",
        "Summarize the biggest budget variance risks in a memo",
        "Create a slide summarizing this budget forecast",
      ],
    },
    sampleValues: {
      project_name: "Platform Modernization 2027",
      currency: "EUR",
      time_horizon: "FY 2027 (Q1–Q4)",
      cost_categories:
        "Engineering, Cloud Infrastructure, Security Audits, Design & Research, Contingency Reserve",
      assumptions:
        "10% contingency reserve, steady headcount through Q2, annual reserved cloud pricing.",
    },
  },
  {
    id: "kpi-scorecard-sheet",
    name: "KPI & Metrics Scorecard Sheet",
    slug: "kpi-scorecard-sheet",
    category: "sheet",
    description:
      "Build a formula-driven KPI scorecard sheet with targets, attainment %, and automatic status flags.",
    body: [
      "Create a **KPI & Metrics Scorecard** workbook for **{{team_or_product}}** covering **{{reporting_period}}** inside a `sheet` canvas artifact.",
      "",
      "## Primary Goals",
      "{{primary_goals}}",
      "",
      "{{#if baseline_data}}",
      "## Baseline Data",
      "{{baseline_data}}",
      "{{/if}}",
      "",
      "## Workbook Requirements",
      "- Include columns for Metric, Owner, periodic actuals, Average (`=AVERAGE(...)`), Target, Attainment (`=IFERROR(actual/target,0)`), and Status (`=IF(attainment>=1,\"On Track\",\"Needs Focus\")`).",
      "- Add a summary row showing average attainment and `=COUNTIF(...)` count of metrics on track.",
      "- Keep all formulas compatible with the built-in sheet engine (`SUM`, `AVERAGE`, `IF`, `IFERROR`, `COUNTIF`, `SUMIF`).",
    ].join("\n"),
    parametersSchema: [
      {
        name: "team_or_product",
        label: "Team / Product",
        type: "string",
        required: true,
        description: "Team, business unit, or product being measured",
      },
      {
        name: "reporting_period",
        label: "Reporting Period",
        type: "string",
        required: true,
        default: "Q1–Q4 2027",
        description: "Time range for KPI columns",
      },
      {
        name: "primary_goals",
        label: "Primary Goals / KPIs",
        type: "string",
        required: true,
        description: "Key metrics and outcomes you want tracked",
      },
      {
        name: "baseline_data",
        label: "Baseline Data",
        type: "string",
        required: false,
        description: "Optional starting numbers or targets to populate",
      },
    ],
    hints: {
      helpText:
        "Ideal for quarterly planning, OKR check-ins, and executive reporting with live status formulas.",
      followUps: [
        "Turn this scorecard into a Quarterly Business Review slide deck",
        "Highlight which KPIs need immediate mitigation actions",
        "Export this scorecard summary into a Markdown status report",
      ],
    },
    sampleValues: {
      team_or_product: "Growth & Self-Serve Product",
      reporting_period: "Q1–Q4 2027",
      primary_goals:
        "Monthly Active Users, Activation Rate, Net Revenue Retention, Pilot Conversions, Weekly Releases",
      baseline_data:
        "MAU 12,000 (target 15,000), Activation 42% (target 50%), NRR 108% (target 110%).",
    },
  },
  {
    id: "executive-pitch-deck",
    name: "Executive Pitch Slide Deck",
    slug: "executive-pitch-deck",
    category: "slides",
    description:
      "Create a structured 5–7 slide executive pitch deck with metrics, tables, and speaker notes.",
    body: [
      "Create an **Executive Pitch Deck** for **{{initiative_name}}** inside a `slides` canvas artifact using the **{{theme | default:\"executive-dark\"}}** theme.",
      "Target audience: **{{audience}}**.",
      "",
      "## Core Message",
      "{{core_message}}",
      "",
      "{{#if key_metrics}}",
      "## Key Metrics / Proof Points",
      "{{key_metrics}}",
      "{{/if}}",
      "",
      "## Deck Structure",
      "Include speaker notes on every slide:",
      "1. **Title** — compelling headline, subtitle, and presenter/date",
      "2. **Problem & Opportunity** — sharp framing of the pain point and why now",
      "3. **Solution & Value Proposition** — clear before/after contrast (`two-column` layout)",
      "4. **Impact & Metrics** — headline KPIs (`metrics` layout)",
      "5. **Roadmap & Investment Ask** — phased plan and requested decision (`table` layout)",
    ].join("\n"),
    parametersSchema: [
      {
        name: "initiative_name",
        label: "Initiative Name",
        type: "string",
        required: true,
        description: "Title of the pitch or proposal",
      },
      {
        name: "audience",
        label: "Audience",
        type: "string",
        required: true,
        default: "Executive Committee",
        description: "Stakeholders reviewing the deck",
      },
      {
        name: "core_message",
        label: "Core Message / Ask",
        type: "string",
        required: true,
        description: "Main thesis and decision requested",
      },
      {
        name: "key_metrics",
        label: "Key Metrics",
        type: "string",
        required: false,
        description: "ROI, savings, growth targets, or proof points",
      },
      {
        name: "theme",
        label: "Slide Theme",
        type: "enum",
        required: false,
        default: "executive-dark",
        options: ["executive-dark", "clean-light", "accent-blue"],
        description: "Visual theme for the slides canvas",
      },
    ],
    hints: {
      helpText:
        "eve will create an editable slide deck you can present full-screen or export directly to PowerPoint (.pptx).",
      followUps: [
        "Tighten the bullet points on every slide to under 10 words",
        "Add a Risks & Mitigations slide before the Ask",
        "Draft an executive memo companion document",
      ],
    },
    sampleValues: {
      initiative_name: "Enterprise Self-Serve Onboarding",
      audience: "Executive Committee",
      core_message:
        "Invest EUR 100k over 12 weeks to cut enterprise onboarding time by 40% and accelerate Q4 renewals.",
      key_metrics:
        "Cycle time -40%, activation 58% (+16 pts), payback period 7 months.",
      theme: "executive-dark",
    },
  },
  {
    id: "quarterly-review-deck",
    name: "Quarterly Business Review (QBR) Deck",
    slug: "quarterly-review-deck",
    category: "slides",
    description:
      "Generate a QBR presentation summarizing highlights, wins, blockers, and next-quarter priorities.",
    body: [
      "Create a **Quarterly Business Review (QBR)** slide deck for **{{team_name}}** covering **{{quarter}}** inside a `slides` canvas artifact.",
      "",
      "## Quarter Highlights & Wins",
      "{{highlights}}",
      "",
      "{{#if challenges}}",
      "## Challenges & Blockers",
      "{{challenges}}",
      "{{/if}}",
      "",
      "## Next Quarter Focus",
      "{{next_quarter_focus}}",
      "",
      "## Deck Structure",
      "Use the `clean-light` theme and add concise speaker notes for each slide:",
      "1. **Title** — QBR heading, team, and quarter",
      "2. **Quarter Highlights** — key metrics (`metrics` layout)",
      "3. **Wins & Blockers** — balanced view (`two-column` layout)",
      "4. **Delivery & Budget Table** — plan vs. actual status (`table` layout)",
      "5. **Next Quarter Priorities** — top 3 commitments with owners and milestones",
    ].join("\n"),
    parametersSchema: [
      {
        name: "quarter",
        label: "Quarter",
        type: "string",
        required: true,
        default: "Q4 2026",
        description: "Reporting quarter (e.g. Q4 2026)",
      },
      {
        name: "team_name",
        label: "Team / Unit Name",
        type: "string",
        required: true,
        description: "Team or department presenting the review",
      },
      {
        name: "highlights",
        label: "Highlights & Wins",
        type: "string",
        required: true,
        description: "Major achievements, metrics, and milestones hit",
      },
      {
        name: "challenges",
        label: "Challenges / Blockers",
        type: "string",
        required: false,
        description: "Missed targets, risks, or help needed from leadership",
      },
      {
        name: "next_quarter_focus",
        label: "Next Quarter Focus",
        type: "string",
        required: true,
        description: "Top priorities and goals for the upcoming quarter",
      },
    ],
    hints: {
      helpText:
        "Pair this with your KPI Scorecard sheet for an executive-ready QBR presentation.",
      followUps: [
        "Add a customer spotlight slide",
        "Summarize the action items into a Meeting Notes document",
        "Create a companion KPI scorecard sheet",
      ],
    },
    sampleValues: {
      quarter: "Q4 2026",
      team_name: "Product & Platform",
      highlights:
        "ARR grew 24%, net retention hit 114%, and 14 enterprise pilot accounts onboarded.",
      challenges:
        "External API changes delayed integration testing by 2 weeks; analytics backlog remains high.",
      next_quarter_focus:
        "Convert pilot accounts, automate onboarding setup under 2 hours, and harden SLA monitoring.",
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
