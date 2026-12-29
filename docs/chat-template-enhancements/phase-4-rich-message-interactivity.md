# Phase 4: rich message interactivity

Covers enhancements:
- **Actionable buttons / links** (`Run Again`, `Copy`, `See Details`, `Open in VS Code`, safe external links)
- **Form-like inputs** (structured validation, number inputs, and multi-selects for `ask_question` / `input.requested`)
- **Collapsible sections** (styled `<details>` / `<summary>` blocks and auto-collapsed long outputs)

This phase has no hard dependency on Phases 1–3 and can be implemented independently.

## Goals

Upgrade message rendering in [message.tsx](../../components/chat/message.tsx) and [markdown.tsx](../../components/chat/markdown.tsx) to make assistant outputs easier to act on, inspect, and navigate without weakening client-side security or breaking `eve` streaming invariants.

## 1. Actionable buttons & links

### Message action bar ([message.tsx](../../components/chat/message.tsx) & [agent-chat.tsx](../../app/_components/agent-chat.tsx))
Extend the existing hover/focus footer bar beneath completed assistant messages (currently `CopyMessageButton` only) with:
- **Run Again** — re-submits the preceding user message as a new turn (disabled while `isTurnBlocked` or `isWaitingForAuthorization`).
- **See Details** — toggles a compact expandable metadata drawer displaying turn ID, step count, completion status, and (when present in `step.completed` events) token/usage summary.
- **Open in VS Code** — shown when `sandboxContainerName` is active and not a Hyper-V (`hv:`) target, reusing the existing `vscode://vscode-remote/attached-container+...` deep-link pattern from `SessionHeader` in [agent-chat.tsx](../../app/_components/agent-chat.tsx).

### Safe inline action links
- Enforce strict URL allowlisting on rendered links/buttons: allow only `https://` URLs (and explicitly allowlisted same-origin relative routes or the existing sandbox VS Code URI helper). Reject `javascript:`, `data:`, and arbitrary custom schemes.
- External links always carry `target="_blank"` and `rel="noreferrer"`.

## 2. Form-like inputs for `input.requested`

### Pure validator & parser — `lib/chat/input-forms.ts`
Support optional structured form definitions encoded inside an `input.requested` prompt payload while preserving 100% backward compatibility with plain freeform text and single-select buttons:

```ts
export type InputFormField =
  | {
      readonly kind: "text";
      readonly name: string;
      readonly label: string;
      readonly required?: boolean;
      readonly placeholder?: string;
      readonly minLength?: number;
      readonly maxLength?: number;
      readonly pattern?: string;
    }
  | {
      readonly kind: "number";
      readonly name: string;
      readonly label: string;
      readonly required?: boolean;
      readonly min?: number;
      readonly max?: number;
      readonly step?: number;
    }
  | {
      readonly kind: "multi-select";
      readonly name: string;
      readonly label: string;
      readonly required?: boolean;
      readonly options: readonly { readonly id: string; readonly label: string }[];
    };
```

Functions:
- `parseInputFormSpec(inputRequest)` — detects and validates a structured form spec (using safe checks; falls back to `null` so normal `input.requested` cards render identically).
- `validateInputFormValues(fields, values)` — returns `{ valid: boolean; errors: Record<string, string> }` checking required fields, length/regex constraints (with safe try/catch around `RegExp` construction), numeric bounds, and valid option IDs.
- `serializeInputFormResponse(values)` — serializes validated entries as deterministic JSON for `onInputResponses([{ requestId, text }])`.

### UI enhancement — `InputRequestCard` in [message.tsx](../../components/chat/message.tsx)
- When `parseInputFormSpec(...)` returns a form, render labeled inputs with inline per-field validation errors and a **Submit** button disabled until valid.
- When `inputResponse` is already populated, parse and render a compact read-only key/value summary instead of raw JSON.
- Preserve existing single-select option buttons and freeform reply input whenever no structured form spec is present.

## 3. Collapsible sections for long outputs

### Styled `<details>` / `<summary>` in [markdown.tsx](../../components/chat/markdown.tsx)
Add `details` and `summary` overrides to `markdownComponents` using the repo's border/muted tokens so both templates and assistant responses can emit native collapsible sections with smooth contrast in light and dark mode.

### Auto-collapsing long code blocks & tool outputs
- In [markdown.tsx](../../components/chat/markdown.tsx) and tool payload rendering inside [message.tsx](../../components/chat/message.tsx), detect content exceeding a configurable line threshold (e.g., `30` lines).
- Collapse overflow behind a **Show more (N lines)** / **Collapse** toggle while keeping the first few lines visible for context.
- Avoid auto-collapsing while a block is actively streaming (`isStreaming`) or if a tool call failed (`output-error`) so errors remain immediately visible.

## Tests & acceptance criteria

- Add `lib/__tests__/input-forms.test.ts` covering form parsing fallback, required/min/max/regex text validation, invalid regex handling, numeric min/max/step checks, multi-select validation, and JSON serialization.
- Ensure `Run Again` respects `isTurnBlocked` and `isWaitingForAuthorization`.
- Confirm non-`https://` action links are blocked from rendering as clickable links.
- Confirm error tool outputs are never hidden by auto-collapse.
- `node --test lib/__tests__/*.test.ts`, `next typegen && tsgo --noEmit`, and `pnpm build` pass.
