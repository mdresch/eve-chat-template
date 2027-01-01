# Multidimensional assessment & standards compliance framework (v1.1)

Contract-hardened blueprint for extending `eve`'s prompt templates and Universal Workspace (v2.2, Phases 0a–3) into a **shared, input-agnostic continuous assurance platform** — evaluating internal `eve` artifacts, human-created documents, external enterprise records (ADPA, RPAS, SharePoint/OneDrive, GitHub, Notion, Confluence), processes, and projects against multiple standards simultaneously.

> **Core distinction:** Quality, compliance, maturity, completeness, and evidence sufficiency are **separate assessment dimensions**. A deliverable can achieve high deliverable quality while failing a mandatory compliance requirement — aggregate averages must never mask a critical failure.

> **Disclaimer / legal boundary:** Percentages and ratings produced by this framework represent explicitly defined internal coverage and alignment metrics — **not** official scores or certifications issued by ISO, NIST, or any regulator. Formal certification and legal compliance determinations remain exclusively with competent authorities and accredited assessment procedures.

---

## Strategic shift

```text
AI-generated deliverables
  → AI-generated (and external) deliverables that are
      • independently assessed across multiple standards,
      • evidence-traceable to exact SHA-256 snapshots,
      • gated by deterministic hard compliance rules, and
      • continuously improvable via governed feedback loops.
```

---

## Three strictly decoupled components

Separating generation, assessment, and improvement prevents an agent from grading its own homework or optimizing outputs solely to satisfy its own evaluator. It also lets the exact same assessment engine grade documents created completely outside `eve`.

```mermaid
flowchart LR
  subgraph Subjects["Assessment Subjects (Internal & External)"]
    A1["workspace_artifact\n(document, sheet, slides, board)"]
    A2["workspace_attachment\n(Blob PDF, DOCX, XLSX, PPTX)"]
    A3["external_document / bundle\n(ADPA, RPAS, SharePoint, GitHub, Notion)"]
  end

  subgraph Engine["1. Standards & Assessment Engine (Shared Service)"]
    R["Standards Registry\n(versioned packages & mappings)"]
    D["Tier A: Deterministic Validators\n($0, rule & citation checks)"]
    C["Tier B: Isolated Critic\n(verification-auditor subagent)"]
    L["Hard-Gate Verdict Lattice\n& Confidence Calculator"]
    R --> D --> C --> L
  end

  subgraph Gen["2. Template Agents"]
    T["chat_template_version\n(agent_spec + output contract)"]
  end

  subgraph Imp["3. Improvement Engine"]
    I["Root-Cause Attribution\n(context / template / evidence / rubric)"]
    P["Governed Proposals\n(memory, draft v+1, A/B experiment)"]
    I --> P
  end

  T --> A1
  A1 --> D
  A2 --> D
  A3 --> D
  L --> I
  P -.->|"human-approved\ndraft / memory"| T
```

| Component | Owns | Must NOT do |
| --- | --- | --- |
| **1. Standards & Assessment Engine** | Versioned standard packages, cross-standard mappings, `AssessmentSubject` ingestion, Tier A/B evaluation, hard-gate verdicts, finding drift diffs, OpenLineage & audit receipts | Generate or silently overwrite deliverables; auto-inherit compliance across mapped standards |
| **2. Template Agents** | `contextContract`, `executionSpec`, `outputContract`, `applicableStandardIds`, target maturity level, bounded draft generation (`vN → vN+1`) | Grade its own final output in the same writer context; overwrite historical artifact versions |
| **3. Improvement Engine** | Failure attribution (`context_gap`, `template_gap`, `evidence_conflict`, `execution_gap`, `rubric_drift`), human edit-distance calibration, improvement proposals, A/B experiment graduation | Silently mutate `activeVersionId`, workspace memory, or standard thresholds without human approval |

---

## Universal multidimensional assessment model (15 dimensions)

All example measurements below are illustrative, not actual compliance determinations.

| Assessment dimension | What `eve` evaluates | Example measurement | Primary evaluator tier |
| --- | --- | --- | --- |
| **Requirements compliance** | Functional, nonfunctional, and contractual requirements satisfied | `94% requirements satisfied` | Deterministic + critic |
| **ISO standards alignment** | Conformance with applicable ISO requirements/controls | ISO 9001, ISO/IEC 27001, ISO/IEC 42001 | Package rules + critic |
| **NIST framework alignment** | Coverage of applicable NIST functions, categories, controls, outcomes | NIST CSF 2.0, AI RMF, SP 800-53 | Package rules + critic |
| **Regulatory compliance** | Satisfaction of applicable legal and regulatory obligations | GDPR, EU AI Act readiness | Package rules + critic |
| **Industry standards** | Alignment with sector-specific standards and practices | PMBOK, BABOK, COBIT 2019, ITIL | Package rules + critic |
| **Organizational policies** | Compliance with internal governance, architecture, and ops policies | Internal policy conformance | Deterministic + critic |
| **Maturity** | Institutionalization, repeatability, measurement, and improvement | `Level 1–5` (anchored descriptors) | Isolated critic |
| **Evidence quality** | Reliability, relevance, provenance, and freshness of evidence | `88% evidence sufficiency` | Deterministic + critic |
| **Completeness** | Coverage of required sections, deliverables, and fields | `96% complete` | Deterministic |
| **Consistency** | Contradictions across requirements, sources, and artifacts | `3 unresolved contradictions` | Cross-chunk + `disputes` edges |
| **Traceability** | Links connecting outputs to requirements, evidence, decisions, versions | `91% traceability` | Deterministic (`artifact_lineage_edge`) |
| **Risk exposure** | Residual risks, control weaknesses, and unresolved findings | `2 critical risks` | Gate rules + critic |
| **Operational effectiveness** | Whether the deliverable or process achieves intended outcomes | Outcome KPI achievement | Structured KPI check |
| **Deliverable quality** | Clarity, accuracy, usability, maintainability, fitness for purpose | `4.4 / 5` | Isolated critic |
| **Assessment confidence** | Reliability of the assessment given evidence and evaluation methods | `Moderate confidence` | Deterministic formula |

---

## Six locked engineering invariants

1. **Five-state control verdicts (never binary pass/fail)**
   - Every control or requirement resolves to `satisfied | partial | failed | not_applicable | unassessable` with an explicit `applicability_rationale`.
   - Missing evidence (`unassessable`) is strictly distinguished from demonstrated non-conformance (`failed`).
   - **Assessment confidence** (`0..1` + `low | moderate | high`) is computed deterministically from assessed coverage ratio, evidence freshness (`!is_stale`), deterministic-vs-critic check ratio, and unresolved `disputes` count.

2. **Deterministic hard-gate verdict lattice (mandatory-first, zero vacuous passes)**
   - Overall status is never an average of compliance, maturity, quality, and evidence. It evaluates strictly in precedence order:
     1. `blocked_mandatory_failure` — any applicable `mandatory` control is `failed`, or any `critical` residual risk is open.
     2. `unassessable_evidence_gap` — zero mandatory failures, but any applicable `mandatory` control is `unassessable`, or zero controls were applicable/assessable (prevents vacuous passes; insufficient evidence must never be interpreted as demonstrated compliance or masked by optional `partial` findings).
     3. `conditional_remediation_required` — all applicable `mandatory` controls are evaluated with zero failures/unassessables, but any control is `partial`, any non-mandatory control is `failed`, the non-mandatory `unassessable` ratio exceeds `maxUnassessableRatio`, unresolved `disputes` exist, or target maturity/completeness/evidence thresholds are unmet.
     4. `meets_criteria` — every applicable `mandatory` control is `satisfied`, at least one applicable control was assessed, zero open critical risks, zero unresolved blocking `disputes`, and all configured thresholds are met.

3. **Schema-enforced `conformance_mode`, provenance/licensing & non-certification attestation**
   - Every `standard_package` declares `conformance_mode`:
     - `requirement_conformance` — e.g., ISO 9001, ISO/IEC 27001, ISO/IEC 42001
     - `regulatory_readiness` — e.g., GDPR, EU AI Act
     - `guidance_alignment` — e.g., ISO 31000, ISO 21502, NIST AI RMF, NIST CSF 2.0, PMBOK, COBIT 2019
   - Every `standard_package` carries `source_edition_ref`, `content_origin` (`public_authoritative | licensed_text | internal_interpretation`), `license_notice`, and `review_status` (`draft | reviewed | approved` with `reviewed_by` and `reviewed_at`).
   - Every `standard_control` separates `authoritative_ref` (and optional verbatim `authoritative_text` strictly when `content_origin` allows — e.g., public NIST/EU texts or tenant-imported licensed copies) from paraphrased `interpretation_summary` and `assessment_questions` (explicitly marked as internal interpretation).
   - UI and exports label results according to mode (*conformance / readiness / alignment*) and **never** emit *"certified compliant"*. Every exported report includes a mandatory non-certification attestation block.

4. **Cross-standard observation reuse without compliance inheritance**
   - `standard_control_mapping` declares explicit relationship types (`equivalent_intent | partial_overlap | supports | stricter_than`).
   - Assessing one subject against ISO/IEC 42001, NIST AI RMF, ISO/IEC 27001, and EU AI Act reuses parsed chunks and cached deterministic evidence observations — **never** auto-marking a mapped control `satisfied`. Every target control retains its own applicability decision and independent verdict.

5. **Strict assessment immutability & separate lifecycle/override metadata**
   - Every `assessment_run` binds immutably to `(subject_content_hash, standard_package_version_ids[], evidence_hashes, rubric_version)`.
   - `assessment_run` and `assessment_finding` are strictly append-only/immutable (enforced via Postgres `BEFORE UPDATE` immutability triggers matching Phase 0a `0009`).
   - Mutable staleness and supersession lifecycle metadata lives in the companion table `assessment_run_status` (`is_stale`, `stale_reason`, `superseded_by_run_id`, `updated_at`), updated when an upstream evidence artifact changes or a `standard_package` edition is superseded.
   - Human verdict/applicability overrides live in the append-only table `assessment_finding_override`, preserving the original Tier A/B `assessment_finding` row completely intact.

6. **Generator/evaluator separation & tamper-evident receipts**
   - Tier A deterministic checks run first (`$0`, zero hallucination).
   - Tier B qualitative/maturity checks execute inside an isolated `verification-auditor` context containing only the control rubric, evidence chunks, and target subject — never the drafting agent's chain-of-thought.
   - Every assessment verdict, applicability override, dispute resolution, and improvement proposal approval appends a redacted receipt to `execution_audit_log`.

---

## Reusing existing `eve-chat-template` foundations (Phases 0a–3)

No duplicate infrastructure is introduced. Every component builds directly on shipped modules:

| Existing capability (live on `main`) | How the assessment framework reuses it |
| --- | --- |
| `workspace_artifact` & `workspace_artifact_version` (`0006`–`0009`) | Immutable version binding, `content_hash`, `inputs_hash`, head-level `is_stale` |
| `artifact_lineage_edge` & `resolveArtifactDispute` (`lib/db/lineage.ts`) | `cited_by` traceability, `disputes` edges for Consistency, OpenLineage export |
| Private Vercel Blob & `workspace_chunk` (`0011`, `lib/attachments/`) | Direct >4.5 MB external PDF/DOCX/XLSX uploads, structure-aware chunking, hybrid BM25+vector retrieval |
| `execution_audit_log` & RFC 3161 receipts (`0010`, `lib/telemetry/`) | Tamper-evident verdicts, applicability overrides, and proposal approvals |
| `workspace_job`, HITL approvals, `idempotency_key` (`0012`, `lib/db/jobs.ts`) | Async large-bundle assessments, webhook callbacks, scheduled continuous reassessment |
| OAuth 2.1 / RFC 9728 MCP gateway (`lib/mcp/gateway.ts`) | Read-only pulls from SharePoint/OneDrive, GitHub, Notion, Confluence |
| `verification-auditor` subagent (`agent/subagents/verification-auditor/`) | Isolated Tier B qualitative & maturity evaluator |
| `computeDocumentSemanticDiff` & `computeSheetSemanticDiff` (`lib/canvas/semantic-diff.ts`) | Post-generation human edit-distance signal for rubric drift calibration |
| `chat_template` A/B experiments & `agent_eval_run` (`0005`, `0013`) | Governed promotion of improved template versions net of per-model cost |
| `SystemActivityState` (`lib/chat/activity-state.ts`) & `CanvasHost` | Consistent status indicators, Level-1 Scorecard pill, Level-2 Scorecard drawer |

---

## Phased implementation roadmap

| Phase | Document | Migration | Primary deliverables | Depends on | Exit gate | Status |
| --- | --- | --- | --- | --- | --- | --- |
| **Phase 4A** | [phase-4a-standards-registry-and-assessment-engine.md](./phase-4a-standards-registry-and-assessment-engine.md) | `0014_standards_and_assessments.sql` | Standards & Compliance Registry (versioned packages, controls, cross-standard mappings, starter seed catalog); input-agnostic `AssessmentSubject` (internal artifacts, direct uploads, MCP pulls, headless ADPA/RPAS/CI pushes, ephemeral zero-retention mode); Tier A/B engine + hard-gate verdict lattice + confidence math; shared REST/OpenLineage APIs; `/assessments` console & `CanvasHost` Scorecard pill/drawer | Phases 0a–3 | Unit tests (`assessment-engine`, `standards-mapping`), live Neon SQL gate, external PDF/bundle grading via API & UI, v1→v2 finding drift diff, zero compliance auto-inheritance verified, `pnpm build` & `eve build` pass | Completed |
| **Phase 4B** | [phase-4b-template-agents-and-closed-loop-validation.md](./phase-4b-template-agents-and-closed-loop-validation.md) | `0015_template_agents_and_runs.sql` | Extend `chat_template_version` with `agent_spec` (`contextContract`, `executionSpec`, `outputContract`, `applicableStandardIds`, `targetMaturityLevel`) & `rubric`; 10-step closed-loop pipeline (context readiness → generation → independent assessment → bounded `vN → vN+1` refinement → reassessment); `run_template.ts` + `workspace_job` budget integration; `/templates` Studio Agent Spec editor | Phase 4A | Unit tests (`template-agent-loop`), pre-flight readiness catches missing context, budget cap halts extra refinement loops, `v1` immutable after `v2` remediation, score delta independently verified | Completed |
| **Phase 4C** | [phase-4c-improvement-engine-and-continuous-assurance.md](./phase-4c-improvement-engine-and-continuous-assurance.md) | `0016_improvement_proposals_and_assurance.sql` | Decoupled Improvement Engine (`improvement_proposal`, `assessment_human_signal`); 5-bucket root-cause attribution (`context_gap`, `template_gap`, `evidence_conflict`, `execution_gap`, `rubric_drift`); human edit-distance capture via `semantic-diff.ts` + citation feedback calibration; governed A/B graduation via `experimentVersionId` & `agent_eval_run`; continuous reassessment schedules on evidence/standard staleness & portfolio dashboard | Phase 4B | Unit tests (`improvement-engine`), rubric drift detection verified against synthetic human rewrites, zero unapproved auto-mutations, stale-assessment propagation on superseded standard edition verified | Completed |

### Phase 4A incremental slices

- **Slice 1**: Pure contracts, verdict lattice, confidence math, cross-standard mapping resolver, deterministic validators, drift diff, and unit tests (`lib/assessment/*`, `lib/__tests__/{assessment-engine,standards-mapping}.test.ts`).
- **Slice 2**: Migration `0014_standards_and_assessments.sql` (including immutability triggers and companion status/override tables), Drizzle schema, and provenance-tagged starter seed catalog.
- **Slice 3**: Shared Standards & Assessment Engine DB/orchestration, external ingestion/ephemeral mode, and REST/OpenLineage APIs.
- **Slice 4**: `/assessments` console and `CanvasHost` / `/library` Level-1 Scorecard pill & Level-2 drawer.

---

## Related plans in this repository

- [docs/universal-workspace/README.md](../universal-workspace/README.md) — Universal Workspace architecture v2.2 (completed Phases 0a–3).
- [docs/universal-workspace/phase-5-dynamic-intelligence-canvas.md](../universal-workspace/phase-5-dynamic-intelligence-canvas.md) — Dynamic Workspace Intelligence Canvas built from typed Frictionless UI components (`Planned` — finalize and implement after Phase 4 completes).
- [docs/workspace-canvas/README.md](../workspace-canvas/README.md) — 6-kind canvas suite (completed Phases 1–6).
- [docs/workspace-library/README.md](../workspace-library/README.md) — Postgres virtual filesystem and sandbox transfer (completed Phases 1–4).
- [docs/chat-template-enhancements/README.md](../chat-template-enhancements/README.md) — templating engine, versioning, preview, and interactivity (completed Phases 1–4).

---

## Repository invariants & verification commands

- **Lowercase `eve`**: always write `eve` lowercase in user-facing copy, docs, prompts, tool descriptions, and comments (except exact external titles or env vars).
- **No root `"type": "module"`**: keep `"type": "module"` omitted from `package.json`.
- **Manual Drizzle migrations**: write `0014_*.sql`–`0016_*.sql` manually with `IF NOT EXISTS` DDL and append to `lib/db/migrations/meta/_journal.json`. Never run `drizzle-kit generate`.
- **Strict tenant scoping**: scope every query, route handler, Server Action, tool, upload, and audit receipt by authenticated `userId` / `tenant_id` (while allowing read-only access to `is_system = true` global starter standard packages).
- **Next.js 16 PPR (`cacheComponents: true`)**: wrap `usePathname()`, `useSearchParams()`, and request-time server reads inside `<Suspense fallback={null}>`.
- **Local `.ts` extension convention**: pure modules under `lib/` tested by `node --test` use relative `.ts` imports.

```powershell
# Unit tests
node --test lib/__tests__/*.test.ts

# Typecheck
.\node_modules\.bin\next.cmd typegen; if ($LASTEXITCODE -eq 0) { .\node_modules\.bin\tsgo.cmd --noEmit -p tsconfig.json }

# eve build check
.\node_modules\.bin\eve.cmd build

# Full Next.js build (outside Windows sandbox if pnpm hits EPERM)
pnpm build
```
