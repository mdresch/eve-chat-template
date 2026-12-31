# Phase 1 — Unified attachments across chat, library, and canvases

> **Migration required:** None (reuses `workspace_folder`, `workspace_artifact`, and `workspace_artifact_version` from `0007_workspace_filesystem.sql`).
>
> **Companion doc:** See [../composer-attachments/implementation-plan.md](../composer-attachments/implementation-plan.md) for the granular file checklist.

## Objective

Eliminate walls of pasted project context by turning every attached local file, Library artifact, and large paste into a first-class, versioned Library reference that flows cleanly through:

- Home composer (`app/_components/home-chat-page.tsx`)
- Session composer (`app/_components/session-chat-page.tsx`)
- Provisional `/chat/new-...` handoff (`lib/chat/provisional-chat.ts`)
- Prompt queue (`lib/chat/prompt-queue.ts`)
- `eve` turn context (`prepareSend` in `app/_components/agent-chat.tsx`)
- Rendered user message provenance chips (`components/chat/message.tsx`)

Already completed as a prerequisite: `MAX_CHAT_MESSAGE_CHARS` raised to `100_000` with live 80% counter and over-limit alert in `lib/chat/limits.ts` and `components/chat/composer.tsx`.

## Existing repository hooks to reuse

- `POST /api/library/import` (`app/api/library/import/route.ts`) — handles `.md`, `.txt`, `.csv`, `.xlsx`, `.json`, `.png`, `.jpg`, `.jpeg`, `.webp` with size and safety validation.
- `GET /api/library?recursive=true` (`app/api/library/route.ts`) — lists all user Library files (`VfsFileDto`).
- `LibraryPickerDialog` (`components/library/library-picker-dialog.tsx`) — add reference-only `mode="attach"` instead of building a second dialog.
- `agent/tools/vfs_*.ts` — `eve` already knows how to list and read Library artifacts by `fullPath` or `artifactId`.
- `buildCanvasClientContext` (`lib/canvas/types.ts`) — pattern to mirror for `[chat_attachments]`.

## Contracts

Create `lib/chat/attachments.ts` (pure `.ts` module, zero React/DB imports):

```ts
import type { WorkspaceArtifactKind } from "../canvas/types.ts";

export type ComposerAttachment = {
  readonly artifactId: string;
  readonly fullPath: string;
  readonly title: string;
  readonly kind: WorkspaceArtifactKind;
  readonly versionNumber?: number;
  readonly sizeBytes?: number;
  readonly source: "library" | "upload" | "paste";
  readonly preview?: string; // capped at 400 chars
};

export const LARGE_PASTE_THRESHOLD_CHARS = 20_000;
export const MAX_ATTACHMENTS_PER_MESSAGE = 12;
export const MAX_ATTACHMENT_PREVIEW_CHARS = 400;
export const MAX_ATTACHMENTS_CONTEXT_CHARS = 8_000;
```

Exports:

- `dedupeAttachments(items)` — deduplicate by `artifactId`, preserving first-seen order and capping at `MAX_ATTACHMENTS_PER_MESSAGE`.
- `formatAttachmentSize(bytes)` — concise human-readable label (`B`, `KB`, `MB`).
- `buildAttachmentsClientContext(attachments)` — returns `[chat_attachments]\n{...}` (or `null` when empty), truncating individual previews and total serialized length to `MAX_ATTACHMENTS_CONTEXT_CHARS`.
- `stripAttachmentsClientContext(text)` / `parseAttachmentsFromMetadata(value)` — helper if attachments are echoed into message chips.

## Implementation slices

### 1A. Model, queue, provisional handoff, and `eve` context

- Add `lib/chat/attachments.ts`.
- Add optional `readonly attachments?: readonly ComposerAttachment[];` to `QueuedPrompt` (`lib/chat/prompt-queue.ts`).
- Persist optional `attachments` inside `StoredPendingChat` (`lib/chat/provisional-chat.ts`) so attachments added on `/` survive navigation to `/chat/[id]`.
- Extend `AgentChatController.sendMessage` options in `app/_components/agent-chat.tsx` with `attachments?: readonly ComposerAttachment[]` and inject `buildAttachmentsClientContext(...)` inside `prepareSend` alongside `[workspace_canvas_context]`.
- Update `agent/instructions.md` (lowercase `eve`):
  - When `[chat_attachments]` is present, inspect the referenced artifacts using `vfs_read` (by `fullPath` or `artifactId`) before making claims about their contents.

### 1B. Composer UI & drag-and-drop

- Update `components/library/library-picker-dialog.tsx`:
  - Add optional `mode?: "open" | "attach"` and `onAttach?: (file: VfsFileDto) => void`.
  - When `mode === "attach"`, clicking a file invokes `onAttach` without calling `attachLibraryArtifactToChatAction`.
- Update `components/chat/composer.tsx`:
  - Add a paperclip **Attach** button beside the Templates button with a menu for **Upload files** (hidden `<input type="file" multiple />`) and **Attach from Library**.
  - Support drag-and-drop onto `[data-chat-composer]` with a subtle drop-target border/overlay.
  - Render removable attachment chips above the textarea with kind icon, truncated title/path, size badge, upload spinner, and per-item error state.
- Wire attachment state in `app/_components/home-chat-page.tsx` and `app/_components/session-chat-page.tsx`:
  - Upload target defaults to `/attachments` (or `/attachments/<chatId>` once a real chat ID exists).
  - Clear draft attachments only after send or enqueue succeeds; restore them on failure.

### 1C. Large-paste conversion & message provenance chips

- In `components/chat/composer.tsx`, intercept `onPaste`:
  - If pasted plain text length > `LARGE_PASTE_THRESHOLD_CHARS` (`20_000`), show a compact inline banner:
    - **Save as Library attachment** (creates a `.md` artifact under `/attachments` via artifact creation API/action, attaches its chip, and keeps the prompt clean)
    - **Keep inline** (allowed up to `MAX_CHAT_MESSAGE_CHARS = 100_000`).
- In `components/chat/message.tsx`, render compact clickable attachment chips on user messages that open the artifact in `CanvasHost` (and display a graceful `"Removed from Library"` state if the artifact returns 404).

### 1D. Follow-up binary enrichment (optional within Phase 1 or Phase 3)

- Server-side text extraction for `.pdf` and `.docx` uploads inside `POST /api/library/import` so `eve` can read them natively via `vfs_read` without requiring a sandbox round trip.

## Security & edge cases

- Reject more than `MAX_ATTACHMENTS_PER_MESSAGE` attachments per turn with a clear inline message.
- Keep `POST /api/library/import`'s 10 MB per-file cap and `isSafeMediaSrc` 5 MB inline image check.
- Never trust client-supplied `fullPath` or `artifactId` for server reads without scoping by `viewer.id` (already enforced by `getArtifactWithVersions` and `getArtifactByPath`).
- Handle deleted/stale attachment IDs without unhandled promise rejections or noisy console errors.

## Tests & verification

- Add `lib/__tests__/chat-attachments.test.ts` covering:
  - `dedupeAttachments` ordering, dedupe, and max cap
  - `buildAttachmentsClientContext` empty input, valid serialization, preview truncation, and total budget cap
  - `formatAttachmentSize` boundary values
- Extend `lib/__tests__/prompt-queue.test.ts` to assert `attachments` survive `enqueuePrompt` → `dequeuePrompt` → `requeuePromptAtFront`.
- Verify:
  ```bash
  node --test lib/__tests__/*.test.ts
  .\node_modules\.bin\tsgo.cmd --noEmit -p tsconfig.json
  ```
