# Phase 1 — Composer, artifacts & UX shell

> **Migration required:** `lib/db/migrations/0011_attachments_and_chunks.sql` (manual idempotent SQL + append to `lib/db/migrations/meta/_journal.json`).
>
> **Depends on:** [Phase 0a — Data model & lineage](./phase-0-foundation-and-governance.md) (`workspace`, immutable provenance columns, mutable artifact-head `is_stale`, and `artifact_lineage_edge`). Phase 0b (sandbox security & audit governance) can proceed in parallel and gates Phase 2.
>
> **Prerequisite decision:** Select and provision object storage (`@vercel/blob` or S3/R2-compatible bucket) before implementing presigned uploads. Neither is currently installed in `package.json`.

## Objective

Complete the daily productivity loop across chat, attachments, Library artifacts, semantic diffs, and multi-canvas navigation — without hitting Vercel's 4.5 MB serverless body cap, silently truncating context, or forcing users into browser-tab sprawl.

---

## 1A. Presigned attachment uploads (>4.5 MB safe) & multimodal retrieval

`eve-chat-template` uses `useEveAgent` + `prepareSend` (not `useChat` `experimental_attachments`), yet Vercel Serverless Functions still enforce a **4.5 MB** request/response body cap and serverless timeouts (10 s Hobby / 60 s Pro). Keep raw large files completely off chat API routes and `/api/library/import`.

### Direct presigned upload flow

1. Client requests a presigned PUT URL (`POST /api/attachments/presign`) with filename, declared MIME type, byte size, and target `workspace_id` / folder path.
2. Client uploads directly to object storage (Vercel Blob client upload or S3/R2 presigned PUT).
3. Client registers the completed upload (`POST /api/attachments/complete`), creating a `workspace_attachment` row scoped to `(user_id, workspace_id)` and enqueueing asynchronous parsing/indexing.
4. One-click **Promote to Library** promotes any attachment into a durable `workspace_artifact` (recording a `generated_from_attachment` lineage edge).

### Reference-only turn context (`lib/chat/attachments.ts`)

- Prerequisite already shipped: `MAX_CHAT_MESSAGE_CHARS = 100_000` with live 80% counter and over-limit alert in `lib/chat/limits.ts` and `components/chat/composer.tsx`.
- Submit only `attachmentId` references and lightweight metadata inside `[chat_attachments]` via `prepareSend` in `app/_components/agent-chat.tsx`.
- Thread `attachments` through `PromptQueue` (`lib/chat/prompt-queue.ts`) and provisional `/chat/new-...` handoff (`lib/chat/provisional-chat.ts`).
- Large-paste interception in `components/chat/composer.tsx`: pasted text > `20,000` chars offers **Save as Library attachment** vs. **Keep inline** (up to `100,000` chars).
- Keep `agent/instructions.md` updated (lowercase `eve`): inspect referenced attachments via `vfs_read` / retrieval tools before making claims.

### Structure-aware parsing & hybrid retrieval (`0011_attachments_and_chunks.sql`)

Naive fixed-size chunking breaks tables, drops headers, and degrades evidence before retrieval runs.

- Route `.pdf`, `.pptx`, `.docx`, and `.xlsx` uploads through a layout-aware parser.
- **Parser challenge-set sub-gate**: do **not** commit to a managed parser (**LlamaParse Agentic**, **Extend 2.0**, **Reducto Agentic**, **Mistral OCR 4**) or self-hosted MIT **Docling** purely on vendor-published benchmarks. Before locking in the ingestion backend, run a small internal challenge set containing dense tables, scanned pages, charts, and multi-column PDFs and record accuracy, latency, and cost per 1,000 pages.
- Store **two tables** in `0011_attachments_and_chunks.sql`:
  - `workspace_attachment` — `id`, `user_id`, `workspace_id`, `folder_path`, `artifact_id` (nullable until promoted), `storage_key`, `filename`, `mime_type`, `size_bytes`, `sha256`, `parse_status` (`pending | processing | ready | failed`), `page_or_row_count`, `parser_name`, `error_summary`, timestamps.
  - `workspace_chunk` — `id`, `user_id`, `workspace_id`, `attachment_id`, `artifact_id`, `version_id`, `ordinal`, `content`, `token_count`, `embedding` (pgvector or external index reference), `metadata` JSONB containing:
    - document title, parent headings, repeated table column headers
    - workbook/sheet name, page or slide number
    - version number / timestamp, `workspace_id`, tenant/access scope
- For spreadsheets and numeric tables, persist structured queryable fields alongside text representations so `eve` computes answers instead of guessing from fragments.
- Pair BM25 full-text search with vector embeddings and a reranker (10–20% overlap on recursive fallbacks; evaluate contextual retrieval or late chunking for long prose).
- Log `retrieval_doc_ids[]` onto `execution_audit_log` once Phase 0b merges (aligned with OWASP LLM08:2025).

### Baseline per-model token & cost telemetry (pulled forward into Phase 1)

Phase 1 introduces multimodal parsing, embeddings, and hybrid RAG — major drivers of hidden token growth. Instrument baseline telemetry here so Phase 3's multi-agent evals have real data from day one:

- Emit OpenTelemetry metadata (e.g., Langfuse / Sentry) or `evlog` records capturing `model_id`, `promptTokens`, `completionTokens`, `reasoningTokens`, `embeddingTokens`, `finishReason`, `toolCalls`, per-tool duration/error, `user_id`, and `workspace_id`.
- Reconcile **mixed-model LLM rates and RAG embedding rates separately** per model ID — never apply a single last-model rate across accumulated mixed-model tokens.

---

## 1B. Composer `@`-mentions, truncation-safe chips & inline claim citations

### Composer `@`-mentions & attachment tray (`components/chat/composer.tsx`)

- Add paperclip **Attach** button beside Templates (**Upload files** / **Attach from Library** via `LibraryPickerDialog` `mode="attach"`).
- Support drag-and-drop from desktop, `/library`, and `CanvasHost` tabs onto `[data-chat-composer]`.
- Inline `@`-mention popover injecting artifacts, POSIX folders, prompt templates/skills, or MCP resources into the active turn.
- Removable attachment chips displaying **file size**, **page/row count**, and **extraction status** (`Uploading`, `Parsing`, `Ready`, `Failed`, or `Truncated`) so silent truncation never happens.

### Inline claim citations & Sources sidebar (`components/chat/message.tsx`)

- Render compact inline source chips beside the specific sentence they support — never dumped as a disconnected bibliography at the bottom.
- Hover/tap opens a passage popover containing: title, date, version number, and the **unedited excerpt** with surrounding context.
- Deduplicated **Sources** sidebar with structured failure feedback actions (`wrong_source`, `weak_source`, `missing_source`) persisted for retrieval evaluation.
- Clicking a cited internal artifact opens it directly inside a `CanvasHost` tab.

---

## 1C. Structured semantic diffs across all 6 canvas kinds

Byte-level or plain-text diffs break on structured artifacts. Every human and `eve` mutation must show semantic attribution, version provenance (`source_chat_id`, `source_turn_id`, `actor_type`), and one-click rollback.

> **Phase 1 diff scope:** Implement **`document`** (ProseMirror step diff) and **`sheet`** (coordinate/formula cell diff) in Phase 1. Keep `slides`, `board`, `media`/PDF, and `browser` diffs in the contract table below as explicitly staged follow-ons (Phases 2/3) to protect Phase 1 delivery scope.

| Canvas kind | Target phase | Canonical storage & version strategy | Recommended diff algorithm | Human-facing attribution UX |
| --- | --- | --- | --- | --- |
| **`document`** | **Phase 1** | Promote existing `tiptapJson` (`@tiptap/pm` already installed) + explicit `schema_version` + applied steps; keep `markdown` synced for LLM reads/exports | Replay/inspect step transactions (`prosemirror-changeset` style) rather than re-diffing plain text | Inline insertion/deletion marks grouped by turn/author and recency windows |
| **`sheet`** | **Phase 1** | Workbook/sheet JSON + cell coordinates + cached values + formulas | Coordinate/key-based cell diff comparing stored values (formulas separately), optional numeric tolerance, column rename matching (≥80% value match on matched rows) | Side-by-side aligned virtualized grid with format badge and cell coordinate delta pane |
| **`slides`** | Staged (Phase 2/3) | Deck AST JSON (`slide_id`, `node_id`, layout tokens) | Structural tree diff by stable `slide_id` and `node_id`; flag moved/reordered slides separately | Thumbnail strip with changed-slide badges and element-level highlight overlay |
| **`board`** | Staged (Phase 2/3) | Normalized JSON/relational state (columns, cards, fields, order) | Entity diff by card ID tracking status moves, field updates, assignments, and rank changes | Activity timeline + card badge showing human vs. `eve` field mutations |
| **`media` / PDF** | Staged (Phase 2/3) | Object storage blob key + extracted layout JSON + page renders | Region/page visual diff plus structured metadata/caption diff (never hash container metadata alone) | Side-by-side or slider comparison with flagged text/region drift |
| **`browser`** | Staged (Phase 2/3) | Captured URL, DOM snapshot digest, screenshot artifact, session log | Digest comparison + accessibility snapshot delta + timestamped capture diff | Snapshot timeline linking back to the `eve` `turn_id` that captured it |

---

## 1D. Multi-canvas tabs, split-view, `Cmd/Ctrl+K` & two-level progressive disclosure

### Tabbed & split-view workspace shell (`components/canvas/canvas-host.tsx`)

- Persist tab groups and an optional **two-pane split view** (`Chat + Canvas` or `Canvas A ↔ Canvas B` for cross-canvas synthesis) per `workspace_id`.
- Make active tab state URL-addressable; route file links, citations, and artifact references directly into workspace tabs rather than spawning new browser windows.
- Add sidebar workspace switcher + `/workspaces` and `/workspaces/[slug]` pages (overview, `instructions_md` editor, pinned artifacts, scoped Library browser rooted at `root_folder_path`, memory stores, default connections & sandbox profile).
- Wrap all `usePathname()`, `useSearchParams()`, and request-time reads inside `<Suspense>` for Next.js 16 PPR (`cacheComponents: true`).

### Global `Cmd/Ctrl+K` command palette (`components/workspace/command-palette.tsx`)

Reuse the already-installed `cmdk` dependency to index:

- Artifacts & POSIX folders
- Workspaces & recent chats
- Prompt templates / Skills
- Scheduled jobs (hooks into Phase 2)
- MCP tools / connections
- Layout actions (*Split Right*, *Compare Versions*, *Pin to Workspace*)

### Two-level progressive disclosure

Enforce Jakob Nielsen's two-level guideline across every new surface:

- **Level 1**: daily tasks (~80% of usage) plus decision-critical risks, staleness warnings, and costs.
- **Level 2**: one click away — advanced policies, full semantic diffs, raw audit receipts, and debug logs.
- Cap navigation depth at two levels (separating workflow phases from menu nesting) and prune unused controls each release cycle.

---

## Universal interaction contract & shared system state vocabulary

### Universal interaction contract

Although the six canvas kinds (`document`, `sheet`, `slides`, `board`, `media`, `browser`) use distinct internal representations and semantic diff engines, `CanvasHost` enforces one consistent everyday verb set so no canvas invents divergent UX:

- **`open / close / switch / compare`** — uniform tab actions, URL addressability, and side-by-side semantic diff trigger.
- **`save / version / restore / publish`** — explicit draft vs. confirmed save state, immutable version snapshots, one-click restore, and one-way publish/export.
- **`reference / cite / attach`** — uniform drag/copy handle to inject artifacts into chat `@`-mentions, composer chips, or cross-canvas `artifact_lineage_edge` links.
- **`undo / redo / inspect changes`** — predictable rollback and author/turn attribution inspection (`human` vs. `eve`).
- **`delegate to eve`** — consistent contextual action sending the active artifact or selection to the composer with provenance attached.
- **`review / approve consequential actions`** — shared preview-and-confirm pattern (showing affected resources and diff before applying destructive writes or external publishes).

### Shared system state vocabulary

Define one canonical typed state union shared across composer chips, chat status bars, `CanvasHost`, and Phase 2's Jobs drawer so users never have to guess what `eve` is doing:

```ts
export type SystemActivityState =
  | "thinking"
  | "retrieving_evidence"
  | "executing_tool"
  | "waiting_approval"
  | "processing_attachment"
  | "saving_artifact"
  | "recovering_error"
  | "finished";
```

---

## Exit criteria & verification gate

### Technical gate
- Internal **parser challenge set** (dense tables, scans, multi-column PDFs) completed with recorded accuracy, latency, and cost metrics before committing to the production parser backend.
- Baseline per-model **LLM and RAG embedding** token/cost telemetry is emitted and reconciled separately per model ID (no single last-model extrapolation).
- End-to-end flow verified: upload a **50 MB PDF/XLSX** via presigned URL → parse & chunk with full provenance metadata → run grounded chat displaying inline claim popovers & Sources sidebar → create/edit a `document` and `sheet` → inspect human vs. `eve` semantic diff (`document` step diff & `sheet` cell diff) & perform one-click rollback → navigate tabs/split-view via `Cmd/Ctrl+K` (capped at two levels of progressive disclosure).
- All six canvas kinds conform to the Universal Interaction Contract and render the shared `SystemActivityState` vocabulary consistently.
- Unit tests pass: `lib/__tests__/chat-attachments.test.ts`, `lib/__tests__/canvas-semantic-diff.test.ts`, `lib/__tests__/prompt-queue.test.ts`.
- Typecheck and `eve build` pass with zero errors.

### Trust & recovery criteria
- Interrupted uploads, edits, or chat turns recover cleanly without losing confirmed changes.
- UI clearly distinguishes **attempted** actions from **completed** actions (e.g., pending/failed save or upload vs. confirmed Library artifact version).

### User-outcome acceptance criteria
Measure on a representative end-to-end workflow (upload → grounded Q&A → edit document & sheet → compare diff):
- **Task completion time** (baseline vs. v2.1 shell).
- **Interaction & navigation transition count**.
- **Unnecessary context switches** (leaving workspace tabs/split-view).
- **Interruption recovery time** (resuming after reload/error).
- **% of operations requiring manual intervention**.
- **First-pass success rate without user correction**.
