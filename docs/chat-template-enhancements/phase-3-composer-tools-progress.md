# Phase 3: composer integration, templated tool calls & progress

Covers enhancements:
- **Templated tool calls** (parameterized tool steps declared on templates and executed safely)
- **Contextual help / suggestions** (parameter tips in the composer and follow-up chips on replies)
- **Progress indicators** (determinate progress bar and planned-step checklists)

Depends on [Phase 1](./phase-1-templating-engine.md) and [Phase 2](./phase-2-storage-versioning-preview-docs.md).

## Goals

Bring published templates directly into the chat workflow via a `/` slash-command picker, execute template-declared tool hints while honoring `eve`'s permission/HITL model, surface contextual suggestions, and upgrade `TaskProgressIndicator` for multi-step templated runs.

## 1. Slash-command picker & parameter form

### `components/chat/template-picker.tsx`
Uses the already-installed `cmdk` dependency:
- Triggered when typing `/` at the start of the composer or clicking a template icon button in the composer footer.
- Searches published user templates and built-in blocks by name, slug, or category.
- Selecting a template with no required parameters inserts/renders immediately using the current chat context.
- Selecting a parameterized template opens a lightweight modal/popover form auto-generated from `parametersSchema`:
  - Renders contextual help descriptions for each field.
  - Shows a live Markdown preview of the rendered prompt via `renderTemplate(..., { mode: "strict" })`.
  - Blocks submission if strict diagnostics report missing required values or syntax errors.
  - Submits the final rendered text through the existing `onSubmit` pipeline in [composer.tsx](../../components/chat/composer.tsx).

### Integration in [composer.tsx](../../components/chat/composer.tsx)
- Keep existing keyboard submission (`Enter` to send, `Shift+Enter` for newline) and busy-state queuing intact.
- Intercept `ArrowUp` / `ArrowDown` / `Enter` / `Escape` only while the `/` picker popover is open.

## 2. Templated tool calls

Templates may optionally declare `toolCalls`:
```ts
export type TemplateToolCall = {
  readonly toolName: string;
  readonly description?: string;
  readonly argsTemplate: Record<string, unknown>;
};
```

Execution approach (preserving `eve` security and HITL semantics):
1. **Strict argument resolution**: recursively evaluate string values in `argsTemplate` through `renderTemplate(..., { mode: "strict" })`. If any variable is missing or invalid, block the send and surface diagnostics in the template modal.
2. **Structured `clientContext` handoff** in [agent-chat.tsx](../../app/_components/agent-chat.tsx):
   - Attach resolved `toolCalls` and template metadata (`templateSlug`, `versionNumber`, `experimentVariant`) to the turn's `clientContext` alongside the existing connection context (`createConnectionClientContext`).
   - Because the `eve` agent still invokes the actual tools, all existing guards remain enforced: per-turn connection toggles, MCP authorization challenges (`authorization.required`), sandbox boundaries, and HITL approval gates.
3. **Optional local inspection tool — `agent/tools/run_template.ts`**:
   - Per `eve` conventions (`defineTool(...)` in `agent/tools/<snake_case>.ts`), expose a helper tool if the agent needs to fetch a saved template's body/parameters by `slug` server-side (always scoped to the authenticated session user's `principalId`).

## 3. Contextual help & follow-up suggestions

- **Composer tips**: when filling a template form, display each parameter's `description` plus a collapsible "Context available" reference listing `user.*`, `chat.*`, and `tool_result.*` fields.
- **Post-reply suggestion chips** in [message.tsx](../../components/chat/message.tsx):
  - When a turn originates from a template with `hints.followUps`, render clickable suggestion pills below the completed assistant message (clicking either populates the composer draft or sends directly).
  - Hide chips while streaming or when waiting for authorization/HITL input.

## 4. Determinate progress indicators

Extend [task-progress.ts](../../lib/chat/task-progress.ts) and [task-progress.tsx](../../components/chat/task-progress.tsx):

- **Determinate progress bar**: render a subtle horizontal bar under the `TaskProgressIndicator` header scaled to `completedCount / totalCount` (switching to destructive color if any step failed, emerald when all steps complete).
- **Planned-step checklist support**:
  - Accept an optional `plannedSteps?: readonly { id: string; title: string }[]` option in `deriveTaskSteps(...)`.
  - Pre-populate upcoming `pending` steps ahead of matching active `in_progress` tool steps so multi-step templated runs show total progress immediately (e.g., `1/4` instead of jumping `1/1` → `2/2`).
  - Keep existing `awaitingNextTurn` behavior so a newly submitted follow-up turn never shows the previous turn's completed steps.

## Tests & acceptance criteria

- Add unit tests in `lib/__tests__/task-progress.test.ts` covering `plannedSteps` progression (`pending` → `in_progress` → `completed` / `failed`).
- Slash-command picker does not interfere with normal typing or `Shift+Enter` multiline prompts.
- Strict resolution prevents sending malformed `toolCalls` templates.
- All `eve` connection toggles and HITL approval flows remain enforced for templated turns.
- `node --test lib/__tests__/*.test.ts` and `next typegen && tsgo --noEmit` pass.
