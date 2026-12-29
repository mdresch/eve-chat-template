# eve chat template enhancements

Implementation plan mapping all 16 proposed `eve` chat template enhancements onto the existing `eve-chat-template` repository.

## Enhancement categories

### Content & structure
1. **Dynamic content insertion** — placeholders populated from user context, previous turns, tool outputs, or parameters (e.g., `{{user.name}}`, `{{tool_result.summary}}`).
2. **Conditional sections** — `{{#if}}` / `{{else}}` / `{{#unless}}` blocks based on runtime state or parameter values.
3. **Looping / iteration** — `{{#each items}}` iteration over lists/arrays (e.g., file changes, search results).
4. **Markdown support** — full markdown rendering inside templates and live previews (code blocks, math, Mermaid, CJK).
5. **Pre-defined blocks / components** — reusable partials (e.g., tool usage instructions, error summaries, next-step hints).
6. **Contextual help / suggestions** — inline parameter tips and clickable follow-up suggestions.

### Interactivity & user experience
7. **Actionable buttons / links** — message-level actions (`Run Again`, `Copy`, `See Details`, `Open in VS Code`) and safe external links.
8. **Form-like inputs** — richer structured inputs for `ask_question` / `input.requested` (validated text, numbers, multi-select).
9. **Progress indicators** — determinate progress bar and planned-step checklists for ongoing operations.
10. **Templated tool calls** — parameterized tool definitions attached to templates and resolved before execution.
11. **Collapsible sections** — styled `<details>` / `<summary>` blocks and auto-collapsed long code/tool outputs.

### Template management & development
12. **Version control** — immutable template versions, draft/published/archived lifecycle, rollback, and A/B traffic splits.
13. **Templating language** — safe, AST-based syntax supporting dotted paths, filters, conditionals, loops, and partials.
14. **Preview mode** — live split-pane editor rendering templates against editable sample JSON data.
15. **Error handling within templates** — structured diagnostics with lenient degradation and strict pre-send blocking.
16. **Documentation generation** — AST-driven Markdown reference describing each published template's parameters, partials, and tool calls.

## Existing baseline in this repository

Several UX capabilities are already implemented and will be extended rather than rebuilt:

- **Markdown rendering**: `Streamdown` with `cjk`, `code`, `math`, and `mermaid` plugins in [markdown.tsx](../../components/chat/markdown.tsx).
- **Collapsible tool & reasoning blocks**: `ToolGroup` and `ReasoningPart` in [message.tsx](../../components/chat/message.tsx).
- **Live task progress**: `TaskProgressIndicator` in [task-progress.tsx](../../components/chat/task-progress.tsx) backed by pure-TS step derivation in [task-progress.ts](../../lib/chat/task-progress.ts).
- **Basic `input.requested` prompts**: single-select buttons and freeform text inside `InputRequestCard` in [message.tsx](../../components/chat/message.tsx).
- **Database & UI primitives**: Drizzle ORM + Neon Postgres in [schema.ts](../../lib/db/schema.ts), and `cmdk` already installed in [package.json](../../package.json).

## Roadmap

| Phase | Document | Enhancements covered | Target files | Depends on |
| --- | --- | --- | --- | --- |
| Phase 1 | [phase-1-templating-engine.md](./phase-1-templating-engine.md) | 1, 2, 3, 5, 13, 15 | `lib/templates/engine.ts`, `lib/templates/context.ts`, `lib/templates/blocks.ts`, `lib/__tests__/template-engine.test.ts` | — |
| Phase 2 | [phase-2-storage-versioning-preview-docs.md](./phase-2-storage-versioning-preview-docs.md) | 4, 12, 14, 16 | `lib/db/schema.ts`, `lib/db/templates.ts`, `app/actions/templates.ts`, `app/(chat)/templates/page.tsx`, `components/templates/template-studio.tsx`, `components/chat/sidebar.tsx`, `lib/templates/docs.ts`, `app/api/templates/docs/route.ts` | Phase 1 |
| Phase 3 | [phase-3-composer-tools-progress.md](./phase-3-composer-tools-progress.md) | 6, 9, 10 | `components/chat/composer.tsx`, `components/chat/template-picker.tsx`, `app/_components/agent-chat.tsx`, `agent/tools/run_template.ts` (optional), `lib/chat/task-progress.ts`, `components/chat/task-progress.tsx` | Phase 1, Phase 2 |
| Phase 4 | [phase-4-rich-message-interactivity.md](./phase-4-rich-message-interactivity.md) | 7, 8, 11 | `components/chat/message.tsx`, `components/chat/markdown.tsx`, `lib/chat/input-forms.ts`, `app/_components/agent-chat.tsx` | Independent (can run before or alongside Phases 1–3) |

## Verification & security checklist

### Verification commands
- **Unit tests** (pure TypeScript modules using type-only `eve/client` imports and `.ts` relative imports):
  ```bash
  node --test lib/__tests__/*.test.ts
  ```
- **Typecheck**:
  ```bash
  pnpm typecheck
  # or directly: next typegen && tsgo --noEmit -p tsconfig.json
  ```
- **Production build**:
  ```bash
  pnpm build
  ```

### Security invariants
- **No dynamic code execution**: never use `eval`, `new Function`, or un-sandboxed template runtimes.
- **Prototype-pollution protection**: block `__proto__`, `constructor`, and `prototype` segments during path traversal.
- **Bounded evaluation**: enforce maximum loop iteration counts and partial recursion/cycle detection.
- **Safe links**: allow only `https://` (or explicit safe app routes) on actionable links rendered in chat messages.
- **Authorization & ownership**: scope every template query, version mutation, and Server Action by authenticated `userId`.
- **eve tool boundaries**: templated tool calls must still respect `eve`'s built-in tool permissions, per-turn connection toggles, and HITL approval gates.
