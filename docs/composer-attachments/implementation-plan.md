# Unified Composer Attachments — Implementation Plan

> [!NOTE]
> **Superseded / incorporated by v2 roadmap:** This v1 draft has been integrated into [docs/universal-workspace/README.md](../universal-workspace/README.md) and [phase-1-composer-artifacts-and-ux-shell.md](../universal-workspace/phase-1-composer-artifacts-and-ux-shell.md). Key updates in v2:
> - **Direct presigned uploads** replace `POST /api/library/import` for large files so uploads exceed Vercel's **4.5 MB** serverless body cap safely.
> - **Phase 0 governance prerequisites** (`workspace` entity, provenance/lineage DAG, and `execution_audit_log`) land before Phase 1 attachment indexing and retrieval.
> - Adds structure-aware PDF/XLSX/PPTX/DOCX parsing, hybrid retrieval with chunk provenance metadata, `@`-mentions, truncation-safe chips, and inline claim citations.

## Goal

Let users attach long project context, local files, and existing Library artifacts directly inside the `eve` chat composer—without pasting tens of thousands of characters into conversation history on every turn.

This design builds directly on existing infrastructure:
- Postgres Library tables (`workspace_artifact`, `workspace_artifact_version`, `workspace_folder`)
- Upload route `POST /api/library/import`
- Tree listing route `GET /api/library?recursive=true`
- Picker dialog `components/library/library-picker-dialog.tsx`
- Existing agent virtual filesystem tools (`vfs_list`, `vfs_read`, `vfs_write`)
- `ChatComposer` (`components/chat/composer.tsx`)
- Prompt queue (`lib/chat/prompt-queue.ts`)
- Turn context hook `prepareSend` in `app/_components/agent-chat.tsx`

No new database table is required for Phases 1–3.

---

## Architecture Overview

1. **Everything attached becomes a Library artifact.**
   - Picking an existing Library file attaches it by reference (`artifactId`, `fullPath`, `kind`, `title`, `versionNumber`).
   - Uploading a local file calls `POST /api/library/import` targeting `/attachments` (or `/attachments/<chatId>` when a real chat ID exists) and receives the created artifact metadata.
   - Converting a large paste creates a `document` artifact under `/attachments` via the existing artifact creation flow.
2. **Structured turn context, lean chat transcript.**
   - `AgentChatSession` serializes attached items into a `[chat_attachments]` block via `prepareSend`, alongside `[workspace_canvas_context]`.
   - `eve` receives exact `artifactId` and `vfsPath` handles (plus optional short previews for small text artifacts) and reads full content on demand with `vfs_read` or `canvas_read_artifact`.
3. **Consistent across Home, Session, and Prompt Queue.**
   - Attachments live on composer state, survive provisional `/chat/new-...` handoffs via `sessionStorage` (`lib/chat/provisional-chat.ts`), and travel with `QueuedPrompt` items when queued during an active turn.

---

## Phase 1 — Shared Attachment Model & Turn Context

**Files to add / update:**
- `lib/chat/attachments.ts` *(new)*
  - Define `ComposerAttachment`:
    ```ts
    export type ComposerAttachment = {
      readonly artifactId: string;
      readonly fullPath: string;
      readonly title: string;
      readonly kind: WorkspaceArtifactKind;
      readonly versionNumber?: number;
      readonly sizeBytes?: number;
      readonly source: "library" | "upload" | "paste";
      readonly preview?: string; // optional short excerpt (e.g. <= 400 chars)
    };
    ```
  - Export `buildAttachmentsClientContext(attachments: readonly ComposerAttachment[]): string | null` emitting `[chat_attachments]\n{...}` with bounded previews and truncated total size.
  - Export `dedupeAttachments(...)` and `formatAttachmentSize(...)`.
- `lib/chat/prompt-queue.ts`
  - Add optional `readonly attachments?: readonly ComposerAttachment[];` to `QueuedPrompt`.
- `lib/chat/provisional-chat.ts`
  - Persist optional `attachments?: readonly ComposerAttachment[]` in `StoredPendingChat` so attachments chosen on `/` carry through the `/chat/new-...` redirect.
- `app/_components/agent-chat.tsx`
  - Accept `attachments` in `AgentChatController.sendMessage` options and inject `buildAttachmentsClientContext(...)` inside `prepareSend`.
- `agent/instructions.md`
  - Add brief guidance telling `eve` to inspect `[chat_attachments]` entries using `vfs_read` (by `fullPath` or `artifactId`) before answering questions about attached files.
- `lib/__tests__/chat-attachments.test.ts` *(new)*
  - Unit tests for serialization, deduplication, preview truncation, and empty handling.

**Exit criteria:** Unit tests and `tsgo --noEmit` pass; sending a message with programmatic `ComposerAttachment[]` passes `[chat_attachments]` into `eve`'s turn context.

---

## Phase 2 — Composer Attach UI (Upload, Library Picker, Drag-and-Drop)

**Files to update:**
- `components/chat/composer.tsx`
  - Add optional props: `attachments`, `onAddAttachments`, `onRemoveAttachment`, `onAttachFiles`, `onOpenLibraryPicker`, `isUploadingAttachments`.
  - Add a compact paperclip / **Attach** menu button beside the Templates button with:
    - **Upload files** (hidden `<input type="file" multiple />` posting to `POST /api/library/import` under `/attachments`)
    - **Attach from Library** (reuses `components/library/library-picker-dialog.tsx` in a reference-only `"attach"` mode that does not move/copy the artifact)
  - Support drag-and-drop file overlays directly on the `[data-chat-composer]` form.
  - Render removable attachment chips above the textarea showing kind icon, title/path, and upload spinner/error state.
- `components/library/library-picker-dialog.tsx`
  - Add optional `mode?: "open" | "attach"` and `onAttach?: (file: VfsFileDto) => void` so picking an item for composer context skips moving/copying the artifact.
- `app/_components/home-chat-page.tsx` & `app/_components/session-chat-page.tsx`
  - Wire composer attachment state into `handleSubmit`, `handleComposerSubmit`, and the prompt queue.
  - Clear draft attachments only after send or enqueue succeeds (restore on error).

**Exit criteria:** Users can upload local `.md`, `.txt`, `.json`, `.csv`, `.xlsx`, and image files or pick existing `/library` files on both `/` and `/chat/[id]`, see chips above the textarea, and ask `eve` questions about them.

---

## Phase 3 — Large-Paste Conversion & Provenance Chips

**Files to update:**
- `components/chat/composer.tsx`
  - Add an `onPaste` check: when pasted plain text exceeds `LARGE_PASTE_THRESHOLD_CHARS` (e.g. `20_000`), show a non-blocking inline banner offering **Save as Library attachment** (creates a `.md`/`.txt` artifact under `/attachments`, attaches its chip, and clears the raw wall of text from the input) or **Keep inline** (up to `MAX_CHAT_MESSAGE_CHARS = 100_000`).
- `components/chat/message.tsx`
  - Parse/display attached artifact metadata on rendered user messages as compact clickable chips (e.g. icon + filename) that open the artifact directly in the Canvas host pane when clicked.
- `lib/db/artifacts.ts` & `app/api/chats/[id]/artifacts/route.ts`
  - Ensure attached artifacts resolve cleanly when clicked from chat history (handling deleted artifacts gracefully with a "Removed from Library" badge rather than a raw 404).

**Exit criteria:** Pasting >20,000 chars offers one-click conversion into a Library document; sent messages show clickable attachment chips that survive page reload.

---

## Phase 4 — Rich Binary Extraction & Workspace Pinning

**Future extensions (once Phases 1–3 are live):**
- **PDF & DOCX text extraction:** Extract markdown/text excerpts server-side during `POST /api/library/import` so `eve` can search and read `.pdf` and `.docx` uploads natively without needing a sandbox step.
- **Persistent workspace pinning:** Once a `workspace` / `project` entity is added, allow pinning a curated bundle of Library artifacts as default context across every chat in that workspace.
- **Artifact lineage edges:** Record `attached_to_turn` / `derived_from` relationships between attached inputs and generated Canvas outputs (`workspace_artifact_link`).
- **Context budget preview:** Display estimated token counts per attachment chip and warn before attaching very large multi-file bundles.

---

## Rollout Checklist

- [ ] Phase 1: `lib/chat/attachments.ts`, `prompt-queue.ts`, `provisional-chat.ts`, `agent-chat.tsx`, `agent/instructions.md`, tests
- [ ] Phase 2: `ChatComposer` attach menu + drag-and-drop + `LibraryPickerDialog` attach mode + Home/Session wiring
- [ ] Phase 3: Large-paste conversion banner + clickable message provenance chips + deleted-artifact handling
- [ ] Phase 4: PDF/DOCX extraction, workspace-pinned context bundles, lineage links, and token budget UI
