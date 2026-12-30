import type {
  DocumentCanvasContent,
  SheetCanvasContent,
  SheetCellData,
  SlidesCanvasContent,
} from "./types.ts";

export type CanvasTemplateKind = "document" | "sheet" | "slides";

export type CanvasTemplateContentMap = {
  readonly document: DocumentCanvasContent;
  readonly sheet: SheetCanvasContent;
  readonly slides: SlidesCanvasContent;
};

export type CanvasStarterTemplate<
  K extends CanvasTemplateKind = CanvasTemplateKind,
> = {
  readonly id: string;
  readonly kind: K;
  readonly label: string;
  readonly description: string;
  readonly defaultTitle: string;
  readonly createContent: () => CanvasTemplateContentMap[K];
};

function cell(
  raw: string,
  options?: {
    readonly formula?: string;
    readonly bold?: boolean;
    readonly align?: "left" | "center" | "right";
  },
): SheetCellData {
  const style =
    options?.bold !== undefined || options?.align !== undefined
      ? {
          ...(options?.bold !== undefined ? { bold: options.bold } : {}),
          ...(options?.align !== undefined ? { align: options.align } : {}),
        }
      : undefined;

  return {
    raw,
    ...(options?.formula ? { formula: options.formula } : {}),
    ...(style ? { style } : {}),
  };
}

function formulaCell(
  formula: string,
  options?: {
    readonly bold?: boolean;
    readonly align?: "left" | "center" | "right";
  },
): SheetCellData {
  return cell(formula, { formula, ...options });
}

export const CANVAS_STARTER_TEMPLATES: readonly CanvasStarterTemplate[] = [
  // ---------------------------------------------------------------------------
  // Documents (3)
  // ---------------------------------------------------------------------------
  {
    id: "doc-project-brief",
    kind: "document",
    label: "Project Brief & Charter",
    description:
      "Structured initiative brief with objectives, scope, risks, and launch checklist.",
    defaultTitle: "Project Brief",
    createContent: (): DocumentCanvasContent => ({
      kind: "document",
      markdown: [
        "# Project Brief: [Initiative Name]",
        "",
        "**Owner:** [Name] | **Sponsor:** [Name] | **Status:** Draft | **Target Date:** [YYYY-MM-DD]",
        "",
        "## Executive Summary",
        "Summarize the initiative, expected business impact, and why now in 2–3 concise sentences.",
        "",
        "## Problem Statement",
        "Describe the specific customer or operational problem, who experiences it, and the cost of doing nothing.",
        "",
        "## Objectives & Success Metrics",
        "| Objective | Metric | Baseline | Target | Owner |",
        "| --- | --- | --- | --- | --- |",
        "| Improve activation | Day-7 activation rate | 42% | 55% | Product |",
        "| Reduce manual effort | Hours saved / week | 0 hrs | 12 hrs | Ops |",
        "| Protect reliability | P95 latency | 620 ms | < 350 ms | Engineering |",
        "",
        "## Scope",
        "### In Scope",
        "- Core workflow MVP and permissions",
        "- Telemetry, audit logging, and rollout guardrails",
        "- User documentation and onboarding guide",
        "",
        "### Out of Scope",
        "- Legacy data migration beyond the last 12 months",
        "- Custom enterprise billing integrations",
        "",
        "## Key Risks & Mitigations",
        "| Risk | Severity | Mitigation Plan | Owner |",
        "| --- | --- | --- | --- |",
        "| Scope creep before launch | High | Enforce change-request gate with sponsor | PM |",
        "| External API rate limits | Medium | Add retry backoff and response caching | Eng Lead |",
        "| Low adoption at rollout | Medium | Pilot with 2 champion teams first | CS |",
        "",
        "## Launch Checklist",
        "- [ ] Confirm stakeholder sign-off on scope and target date",
        "- [ ] Complete security and privacy review",
        "- [ ] Run pilot rollout and review feedback metrics",
        "- [ ] Publish release notes and enable production flag",
      ].join("\n"),
    }),
  },
  {
    id: "doc-meeting-notes",
    kind: "document",
    label: "Meeting Notes & Decisions",
    description:
      "Clean meeting record with attendees, agenda, decisions log, and action items.",
    defaultTitle: "Meeting Notes",
    createContent: (): DocumentCanvasContent => ({
      kind: "document",
      markdown: [
        "# Meeting Notes: [Meeting Title]",
        "",
        "- **Date:** [YYYY-MM-DD]",
        "- **Facilitator:** [Name]",
        "- **Attendees:** [Name 1, Name 2, Name 3]",
        "- **Goal:** Align on key decisions and confirm next steps",
        "",
        "## Agenda",
        "1. Review status and metrics since last check-in (5 min)",
        "2. Discuss open blockers and trade-offs (15 min)",
        "3. Confirm decisions and assign owners (10 min)",
        "",
        "## Discussion Notes",
        "### 1. Status & Metrics",
        "- Highlight progress completed this cycle.",
        "- Call out variance against milestones or targets.",
        "",
        "### 2. Blockers & Trade-offs",
        "- Capture open technical, product, or resourcing constraints.",
        "- Summarize alternatives considered and pros/cons.",
        "",
        "## Decisions Log",
        "| Decision | Rationale | Decided By | Effective Date |",
        "| --- | --- | --- | --- |",
        "| Defer secondary export option to Phase 2 | Protects MVP launch date | Sponsor | [YYYY-MM-DD] |",
        "| Adopt weekly checkpoint cadence | Keeps dependencies visible | Team | [YYYY-MM-DD] |",
        "",
        "## Action Items",
        "- [ ] **[Owner]** Follow up on open dependency and share update by [Date]",
        "- [ ] **[Owner]** Update project plan and share summary link in chat",
        "- [ ] **[Owner]** Schedule next review session",
      ].join("\n"),
    }),
  },
  {
    id: "doc-technical-spec",
    kind: "document",
    label: "Technical Design Spec (RFC)",
    description:
      "Engineering RFC with goals, architecture, API contracts, rollout plan, and open questions.",
    defaultTitle: "Technical Design Spec",
    createContent: (): DocumentCanvasContent => ({
      kind: "document",
      markdown: [
        "# RFC: [Feature / System Name]",
        "",
        "**Author:** [Name] | **Reviewers:** [Names] | **Status:** Proposed | **Last Updated:** [YYYY-MM-DD]",
        "",
        "## Context & Goals",
        "Explain the current limitation and the desired behavior.",
        "",
        "### Goals",
        "- Support reliable, observable execution with clear failure messages",
        "- Keep changes minimal, reversible, and backward-compatible",
        "- Maintain strong authorization and input validation boundaries",
        "",
        "### Non-Goals",
        "- Re-architecting unrelated subsystems",
        "- Introducing new third-party dependencies unless strictly required",
        "",
        "## Architecture & Data Flow",
        "1. Client submits validated request to the API route or server action.",
        "2. Server verifies session ownership and sanitizes inputs.",
        "3. Service layer persists state and emits structured telemetry.",
        "4. UI reconciles updated state and surfaces actionable error feedback.",
        "",
        "## API & Schema Contracts",
        "```ts",
        "type CreateItemRequest = {",
        "  title: string;",
        "  category: \"core\" | \"extension\";",
        "  tags?: string[];",
        "};",
        "",
        "type CreateItemResponse = {",
        "  id: string;",
        "  createdAt: string;",
        "};",
        "```",
        "",
        "## Security & Rollout Plan",
        "- **Auth & Isolation:** Scope every query and mutation to the authenticated user ID.",
        "- **Validation:** Enforce strict schema parsing and size bounds at every boundary.",
        "- **Observability:** Track latency, error rates, and key business events.",
        "- **Rollout:** Ship behind a feature flag; validate on staging before progressive release.",
        "- **Rollback:** Disable feature flag or revert migration safely with zero data loss.",
        "",
        "## Open Questions",
        "- [ ] Confirm retention window and archival policy",
        "- [ ] Validate peak concurrency assumptions against current limits",
        "- [ ] Align on documentation and runbook ownership",
      ].join("\n"),
    }),
  },

  // ---------------------------------------------------------------------------
  // Sheets (3)
  // ---------------------------------------------------------------------------
  {
    id: "sheet-project-budget",
    kind: "sheet",
    label: "Project Budget & Forecast",
    description:
      "Two-tab budget tracker with planned vs. actual spend, variance formulas, and executive summary.",
    defaultTitle: "Project Budget",
    createContent: (): SheetCanvasContent => ({
      kind: "sheet",
      sheets: [
        {
          id: "budget",
          name: "Budget",
          columns: [
            { key: "A", width: 200, format: "text" },
            { key: "B", width: 150, format: "text" },
            { key: "C", width: 120, format: "currency" },
            { key: "D", width: 120, format: "currency" },
            { key: "E", width: 120, format: "currency" },
            { key: "F", width: 100, format: "percent" },
          ],
          cells: {
            A1: cell("Category", { bold: true }),
            B1: cell("Owner", { bold: true }),
            C1: cell("Planned", { bold: true, align: "right" }),
            D1: cell("Actual", { bold: true, align: "right" }),
            E1: cell("Variance", { bold: true, align: "right" }),
            F1: cell("% Used", { bold: true, align: "right" }),

            A2: cell("Engineering"),
            B2: cell("Platform Team"),
            C2: cell("45000"),
            D2: cell("41200"),
            E2: formulaCell("=C2-D2"),
            F2: formulaCell("=IFERROR(D2/C2,0)"),

            A3: cell("Cloud Infrastructure"),
            B3: cell("SRE"),
            C3: cell("18000"),
            D3: cell("19500"),
            E3: formulaCell("=C3-D3"),
            F3: formulaCell("=IFERROR(D3/C3,0)"),

            A4: cell("Design & Research"),
            B4: cell("Product Design"),
            C4: cell("12000"),
            D4: cell("9800"),
            E4: formulaCell("=C4-D4"),
            F4: formulaCell("=IFERROR(D4/C4,0)"),

            A5: cell("Marketing & Launch"),
            B5: cell("Growth"),
            C5: cell("15000"),
            D5: cell("11000"),
            E5: formulaCell("=C5-D5"),
            F5: formulaCell("=IFERROR(D5/C5,0)"),

            A6: cell("Contingency Reserve"),
            B6: cell("PM Lead"),
            C6: cell("10000"),
            D6: cell("2500"),
            E6: formulaCell("=C6-D6"),
            F6: formulaCell("=IFERROR(D6/C6,0)"),

            A7: cell("Total", { bold: true }),
            B7: cell("", { bold: true }),
            C7: formulaCell("=SUM(C2:C6)", { bold: true }),
            D7: formulaCell("=SUM(D2:D6)", { bold: true }),
            E7: formulaCell("=C7-D7", { bold: true }),
            F7: formulaCell("=IFERROR(D7/C7,0)", { bold: true }),
          },
        },
        {
          id: "summary",
          name: "Summary",
          columns: [
            { key: "A", width: 200, format: "text" },
            { key: "B", width: 150, format: "text" },
            { key: "C", width: 260, format: "text" },
          ],
          cells: {
            A1: cell("Metric", { bold: true }),
            B1: cell("Value", { bold: true, align: "right" }),
            C1: cell("Notes", { bold: true }),

            A2: cell("Total Planned"),
            B2: formulaCell("=Budget!C7", { align: "right" }),
            C2: cell("Approved baseline budget"),

            A3: cell("Total Actual"),
            B3: formulaCell("=Budget!D7", { align: "right" }),
            C3: cell("Recorded spend to date"),

            A4: cell("Remaining Variance"),
            B4: formulaCell("=Budget!E7", { align: "right" }),
            C4: cell("Positive indicates under budget"),

            A5: cell("Utilization %"),
            B5: formulaCell("=Budget!F7", { align: "right" }),
            C5: cell("Actual spend divided by planned"),

            A6: cell("Budget Status", { bold: true }),
            B6: formulaCell('=IF(Budget!D7<=Budget!C7,"On Track","Over Budget")', {
              bold: true,
              align: "right",
            }),
            C6: cell("Automatic threshold status check"),
          },
        },
      ],
    }),
  },
  {
    id: "sheet-kpi-scorecard",
    kind: "sheet",
    label: "Quarterly KPI Scorecard",
    description:
      "Track quarterly performance against targets with automatic averages, attainment %, and status counts.",
    defaultTitle: "Quarterly KPI Scorecard",
    createContent: (): SheetCanvasContent => ({
      kind: "sheet",
      sheets: [
        {
          id: "kpis",
          name: "KPIs",
          columns: [
            { key: "A", width: 200, format: "text" },
            { key: "B", width: 140, format: "text" },
            { key: "C", width: 85, format: "number" },
            { key: "D", width: 85, format: "number" },
            { key: "E", width: 85, format: "number" },
            { key: "F", width: 85, format: "number" },
            { key: "G", width: 100, format: "number" },
            { key: "H", width: 100, format: "number" },
            { key: "I", width: 110, format: "percent" },
            { key: "J", width: 120, format: "text" },
          ],
          cells: {
            A1: cell("Metric", { bold: true }),
            B1: cell("Owner", { bold: true }),
            C1: cell("Q1", { bold: true, align: "right" }),
            D1: cell("Q2", { bold: true, align: "right" }),
            E1: cell("Q3", { bold: true, align: "right" }),
            F1: cell("Q4", { bold: true, align: "right" }),
            G1: cell("Average", { bold: true, align: "right" }),
            H1: cell("Target", { bold: true, align: "right" }),
            I1: cell("Attainment", { bold: true, align: "right" }),
            J1: cell("Status", { bold: true, align: "center" }),

            A2: cell("Monthly Active Users"),
            B2: cell("Product"),
            C2: cell("12000"),
            D2: cell("14500"),
            E2: cell("16800"),
            F2: cell("19200"),
            G2: formulaCell("=AVERAGE(C2:F2)"),
            H2: cell("15000"),
            I2: formulaCell("=IFERROR(G2/H2,0)"),
            J2: formulaCell('=IF(I2>=1,"On Track","Needs Focus")', { align: "center" }),

            A3: cell("Activation Rate (%)"),
            B3: cell("Growth"),
            C3: cell("42"),
            D3: cell("46"),
            E3: cell("49"),
            F3: cell("53"),
            G3: formulaCell("=AVERAGE(C3:F3)"),
            H3: cell("50"),
            I3: formulaCell("=IFERROR(G3/H3,0)"),
            J3: formulaCell('=IF(I3>=1,"On Track","Needs Focus")', { align: "center" }),

            A4: cell("Net Retention (%)"),
            B4: cell("Customer Success"),
            C4: cell("108"),
            D4: cell("110"),
            E4: cell("112"),
            F4: cell("115"),
            G4: formulaCell("=AVERAGE(C4:F4)"),
            H4: cell("110"),
            I4: formulaCell("=IFERROR(G4/H4,0)"),
            J4: formulaCell('=IF(I4>=1,"On Track","Needs Focus")', { align: "center" }),

            A5: cell("Enterprise Pilots"),
            B5: cell("Sales"),
            C5: cell("6"),
            D5: cell("8"),
            E5: cell("11"),
            F5: cell("14"),
            G5: formulaCell("=AVERAGE(C5:F5)"),
            H5: cell("10"),
            I5: formulaCell("=IFERROR(G5/H5,0)"),
            J5: formulaCell('=IF(I5>=1,"On Track","Needs Focus")', { align: "center" }),

            A6: cell("Weekly Releases"),
            B6: cell("Engineering"),
            C6: cell("4"),
            D6: cell("5"),
            E6: cell("6"),
            F6: cell("6"),
            G6: formulaCell("=AVERAGE(C6:F6)"),
            H6: cell("5"),
            I6: formulaCell("=IFERROR(G6/H6,0)"),
            J6: formulaCell('=IF(I6>=1,"On Track","Needs Focus")', { align: "center" }),

            A7: cell("Scorecard Summary", { bold: true }),
            H7: cell("Avg / On Track", { bold: true, align: "right" }),
            I7: formulaCell("=AVERAGE(I2:I6)", { bold: true }),
            J7: formulaCell('=COUNTIF(J2:J6,"On Track")', {
              bold: true,
              align: "center",
            }),
          },
        },
      ],
    }),
  },
  {
    id: "sheet-vendor-comparison",
    kind: "sheet",
    label: "Vendor & Pricing Comparison",
    description:
      "Weighted vendor evaluation matrix with explicit scoring formulas and 3-year TCO totals.",
    defaultTitle: "Vendor Comparison",
    createContent: (): SheetCanvasContent => ({
      kind: "sheet",
      sheets: [
        {
          id: "matrix",
          name: "Matrix",
          columns: [
            { key: "A", width: 210, format: "text" },
            { key: "B", width: 110, format: "percent" },
            { key: "C", width: 120, format: "number" },
            { key: "D", width: 120, format: "number" },
            { key: "E", width: 120, format: "number" },
          ],
          cells: {
            A1: cell("Criteria", { bold: true }),
            B1: cell("Weight (%)", { bold: true, align: "right" }),
            C1: cell("Vendor A", { bold: true, align: "right" }),
            D1: cell("Vendor B", { bold: true, align: "right" }),
            E1: cell("Vendor C", { bold: true, align: "right" }),

            A2: cell("Security & Compliance"),
            B2: cell("0.3"),
            C2: cell("5"),
            D2: cell("4"),
            E2: cell("3"),

            A3: cell("Feature Fit"),
            B3: cell("0.25"),
            C3: cell("4"),
            D3: cell("5"),
            E3: cell("3"),

            A4: cell("Integration Effort"),
            B4: cell("0.15"),
            C4: cell("3"),
            D4: cell("4"),
            E4: cell("5"),

            A5: cell("Support & SLA"),
            B5: cell("0.15"),
            C5: cell("4"),
            D5: cell("4"),
            E5: cell("3"),

            A6: cell("Pricing & Terms"),
            B6: cell("0.15"),
            C6: cell("3"),
            D6: cell("3"),
            E6: cell("5"),

            A7: cell("Weighted Total (1-5)", { bold: true }),
            B7: formulaCell("=SUM(B2:B6)", { bold: true }),
            C7: formulaCell("=B2*C2+B3*C3+B4*C4+B5*C5+B6*C6", { bold: true }),
            D7: formulaCell("=B2*D2+B3*D3+B4*D4+B5*D5+B6*D6", { bold: true }),
            E7: formulaCell("=B2*E2+B3*E3+B4*E4+B5*E5+B6*E6", { bold: true }),

            A9: cell("Annual Cost", { bold: true }),
            C9: cell("48000"),
            D9: cell("54000"),
            E9: cell("32000"),

            A10: cell("3-Year TCO", { bold: true }),
            C10: formulaCell("=C9*3", { bold: true }),
            D10: formulaCell("=D9*3", { bold: true }),
            E10: formulaCell("=E9*3", { bold: true }),
          },
        },
      ],
    }),
  },

  // ---------------------------------------------------------------------------
  // Slides (3)
  // ---------------------------------------------------------------------------
  {
    id: "slides-executive-pitch",
    kind: "slides",
    label: "Executive Pitch Deck",
    description:
      "Five-slide dark executive narrative covering problem, solution, metrics, roadmap, and ask.",
    defaultTitle: "Executive Pitch Deck",
    createContent: (): SlidesCanvasContent => ({
      kind: "slides",
      theme: { id: "executive-dark" },
      slides: [
        {
          id: "pitch-1",
          layout: "title",
          title: "[Initiative Name]",
          subtitle: "Executive Pitch · [Team / Sponsor] · [Quarter YYYY]",
          blocks: [],
          speakerNotes:
            "Open with the headline outcome and state clearly what decision is requested today.",
        },
        {
          id: "pitch-2",
          layout: "content",
          title: "Problem & Opportunity",
          subtitle: "Why acting now creates outsized impact",
          blocks: [
            {
              id: "pitch-2-b1",
              type: "bullets",
              items: [
                "Current manual process slows delivery and creates avoidable rework",
                "Customer expectations require faster turnaround and self-service visibility",
                "Addressing the bottleneck unlocks measurable capacity across teams",
              ],
            },
          ],
          speakerNotes:
            "Anchor on one concrete customer story or internal bottleneck metric.",
        },
        {
          id: "pitch-3",
          layout: "two-column",
          title: "Solution & Value Proposition",
          subtitle: "What changes for users and the business",
          blocks: [
            {
              id: "pitch-3-b1",
              type: "text",
              markdown:
                "**Proposed Approach**\n\nDeliver a focused MVP centered on the highest-friction workflow, integrated with existing authentication and reporting.",
            },
            {
              id: "pitch-3-b2",
              type: "bullets",
              items: [
                "Faster time to value for end users",
                "Lower operational overhead and fewer handoffs",
                "Auditable, versioned outputs ready for leadership review",
              ],
            },
          ],
          speakerNotes:
            "Contrast before vs. after without diving into low-level implementation details.",
        },
        {
          id: "pitch-4",
          layout: "metrics",
          title: "Traction & Target Metrics",
          subtitle: "Expected 12-month impact",
          blocks: [
            {
              id: "pitch-4-b1",
              type: "metrics",
              items: [
                { label: "Cycle Time", value: "-40%", delta: "vs. baseline" },
                { label: "Activation", value: "58%", delta: "+16 pts" },
                { label: "Payback", value: "7 mo", delta: "conservative" },
              ],
            },
          ],
          speakerNotes:
            "Highlight assumptions behind the forecast and link to the supporting budget sheet.",
        },
        {
          id: "pitch-5",
          layout: "table",
          title: "Roadmap & Investment Ask",
          subtitle: "Phased delivery with explicit checkpoints",
          blocks: [
            {
              id: "pitch-5-b1",
              type: "table",
              headers: ["Phase", "Timeline", "Deliverable", "Investment"],
              rows: [
                ["Discovery & Pilot", "Weeks 1–3", "Validated prototype & pilot group", "EUR 20k"],
                ["MVP Build", "Weeks 4–8", "Production rollout & monitoring", "EUR 55k"],
                ["Scale & Optimize", "Weeks 9–12", "Automation & full team enablement", "EUR 25k"],
              ],
            },
          ],
          speakerNotes:
            "Close by asking for approval to fund Phase 1 and confirm the sponsor checkpoint date.",
        },
      ],
    }),
  },
  {
    id: "slides-qbr",
    kind: "slides",
    label: "Quarterly Business Review",
    description:
      "Clean light QBR deck with KPI highlights, wins vs. blockers, financial table, and next-quarter priorities.",
    defaultTitle: "Quarterly Business Review",
    createContent: (): SlidesCanvasContent => ({
      kind: "slides",
      theme: { id: "clean-light" },
      slides: [
        {
          id: "qbr-1",
          layout: "title",
          title: "Quarterly Business Review",
          subtitle: "[Team / Business Unit] · [Q# YYYY]",
          blocks: [],
          speakerNotes:
            "Set context for the quarter's themes and preview the decisions needed from leadership.",
        },
        {
          id: "qbr-2",
          layout: "metrics",
          title: "Quarter Highlights",
          subtitle: "Headline KPI performance",
          blocks: [
            {
              id: "qbr-2-b1",
              type: "metrics",
              items: [
                { label: "ARR Growth", value: "+24%", delta: "vs. +20% plan" },
                { label: "Net Retention", value: "114%", delta: "+4 pts YoY" },
                { label: "Delivery SLA", value: "98.4%", delta: "+1.2 pts QoQ" },
              ],
            },
          ],
          speakerNotes:
            "Call out the single strongest driver and any metric trending off target.",
        },
        {
          id: "qbr-3",
          layout: "two-column",
          title: "Key Wins & Blockers",
          subtitle: "What accelerated progress vs. what slowed us down",
          blocks: [
            {
              id: "qbr-3-b1",
              type: "bullets",
              items: [
                "Win: Shipped core workflow ahead of schedule",
                "Win: Onboarded 14 enterprise pilot accounts",
                "Win: Reduced support ticket response time by 28%",
              ],
            },
            {
              id: "qbr-3-b2",
              type: "bullets",
              items: [
                "Blocker: Integration testing delayed by external API changes",
                "Blocker: Analytics backlog limited self-serve insights",
                "Action: Reallocate sprint capacity to stabilize pipeline",
              ],
            },
          ],
          speakerNotes:
            "Invite feedback on whether leadership can help remove the top blocker.",
        },
        {
          id: "qbr-4",
          layout: "table",
          title: "Financial & Delivery Summary",
          subtitle: "Planned vs. actual across core tracks",
          blocks: [
            {
              id: "qbr-4-b1",
              type: "table",
              headers: ["Track", "Plan", "Actual", "Status"],
              rows: [
                ["Product Delivery", "12 milestones", "11 milestones", "On Track"],
                ["Budget Utilization", "EUR 100k", "EUR 84k", "Under Budget"],
                ["Customer Pilots", "10 accounts", "14 accounts", "Exceeded"],
              ],
            },
          ],
          speakerNotes:
            "Walk through variance explanations briefly and keep detailed numbers in appendix.",
        },
        {
          id: "qbr-5",
          layout: "content",
          title: "Next Quarter Priorities",
          subtitle: "Top 3 focus areas and expected outcomes",
          blocks: [
            {
              id: "qbr-5-b1",
              type: "bullets",
              items: [
                "Convert pilot accounts into annual commitments",
                "Automate onboarding and cut setup time below 2 hours",
                "Resolve integration reliability risks and publish updated SLA",
              ],
            },
          ],
          speakerNotes:
            "Confirm ownership and review dates for each priority before wrapping up.",
        },
      ],
    }),
  },
  {
    id: "slides-project-kickoff",
    kind: "slides",
    label: "Project Kickoff Deck",
    description:
      "Accent-blue kickoff deck aligning stakeholders on goals, roles, milestones, risks, and immediate next steps.",
    defaultTitle: "Project Kickoff",
    createContent: (): SlidesCanvasContent => ({
      kind: "slides",
      theme: { id: "accent-blue" },
      slides: [
        {
          id: "kickoff-1",
          layout: "title",
          title: "[Project Name] Kickoff",
          subtitle: "Goals, Scope, Roles & Delivery Plan · [Start Date]",
          blocks: [],
          speakerNotes:
            "Welcome contributors and make sure everyone leaves aligned on goals and Week 1 actions.",
        },
        {
          id: "kickoff-2",
          layout: "content",
          title: "Goals & Success Criteria",
          subtitle: "How we will measure success at launch",
          blocks: [
            {
              id: "kickoff-2-b1",
              type: "bullets",
              items: [
                "Deliver core MVP workflow on schedule with zero critical defects",
                "Achieve target user adoption during the initial pilot cohort",
                "Maintain clear documentation and handoff readiness for operations",
              ],
            },
          ],
          speakerNotes:
            "Ask each stakeholder if any critical success criterion is missing.",
        },
        {
          id: "kickoff-3",
          layout: "table",
          title: "Scope & Roles",
          subtitle: "Clear ownership across workstreams",
          blocks: [
            {
              id: "kickoff-3-b1",
              type: "table",
              headers: ["Role", "Owner", "Primary Responsibility"],
              rows: [
                ["Sponsor", "[Name]", "Approves scope, budget, and launch gate"],
                ["Project Lead", "[Name]", "Coordinates schedule, risks, and updates"],
                ["Tech Lead", "[Name]", "Owns architecture, quality, and rollout"],
                ["Design / Research", "[Name]", "Validates UX flows and pilot feedback"],
              ],
            },
          ],
          speakerNotes:
            "Clarify escalation paths and decision-making authority early.",
        },
        {
          id: "kickoff-4",
          layout: "two-column",
          title: "Milestones & Key Risks",
          subtitle: "Checkpoints and early mitigation",
          blocks: [
            {
              id: "kickoff-4-b1",
              type: "bullets",
              items: [
                "Week 2: Technical spec and UX review complete",
                "Week 5: Internal alpha ready for testing",
                "Week 7: Pilot cohort rollout",
                "Week 9: Launch readiness review & GA",
              ],
            },
            {
              id: "kickoff-4-b2",
              type: "bullets",
              items: [
                "Risk: Competing sprint priorities across teams",
                "Risk: Delayed access to external test environments",
                "Mitigation: Weekly sync + shared blocker tracker",
              ],
            },
          ],
          speakerNotes:
            "Highlight any external dependencies that need action in the first week.",
        },
        {
          id: "kickoff-5",
          layout: "content",
          title: "Immediate Next Steps",
          subtitle: "Actions for Week 1",
          blocks: [
            {
              id: "kickoff-5-b1",
              type: "bullets",
              items: [
                "Share finalized Project Brief and RFC in the workspace library",
                "Confirm recurring check-in cadence and status reporting channel",
                "Kick off discovery interviews and draft sprint 1 backlog",
              ],
            },
          ],
          speakerNotes:
            "Verify every action item has a named owner and target date.",
        },
      ],
    }),
  },
];

export function getCanvasStarterTemplatesByKind(
  kind: CanvasTemplateKind,
): readonly CanvasStarterTemplate[] {
  return CANVAS_STARTER_TEMPLATES.filter((template) => template.kind === kind);
}

export function getCanvasStarterTemplateById(
  id: string,
): CanvasStarterTemplate | null {
  return (
    CANVAS_STARTER_TEMPLATES.find((template) => template.id === id) ?? null
  );
}
