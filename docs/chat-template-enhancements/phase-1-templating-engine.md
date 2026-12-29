# Phase 1: sandboxed templating engine & content primitives

Covers enhancements:
- **Dynamic content insertion** (`{{user.name}}`, `{{tool_result.summary}}`)
- **Conditional sections** (`{{#if}}` / `{{else}}` / `{{#unless}}`)
- **Looping / iteration** (`{{#each items}}`)
- **Pre-defined blocks / components** (`{{> block_name param=value}}`)
- **Templating language** (safe AST lexer, parser, evaluator, and filters)
- **Error handling within templates** (lenient vs. strict diagnostics)

## Goals

Build a pure-TypeScript, dependency-free template engine under `lib/templates/` that executes safely on both server and client and can be unit-tested directly with `node --test` (no React, no `@/` path aliases, type-only imports from `eve/client` where needed).

## Architecture & files

### 1. `lib/templates/engine.ts`

Pure lexer → AST parser → evaluator with zero `eval` / `new Function` usage.

#### Supported syntax
- **Interpolation & dotted paths**: `{{user.name}}`, `{{tool_result.summary}}`, `{{items.0.title}}`.
- **Filters / pipes**:
  - `{{value | upper}}` / `{{value | lower}}` / `{{value | trim}}`
  - `{{value | truncate:80}}`
  - `{{value | default:"N/A"}}`
  - `{{items | join:", "}}`
- **Conditionals**:
  - `{{#if condition}}...{{else}}...{{/if}}`
  - `{{#unless condition}}...{{/unless}}`
  - Truthiness follows predictable rules (empty arrays and blank strings evaluate falsy when explicitly checked).
- **Loops**:
  - `{{#each items}}...{{@index}}...{{this.path}}...{{/each}}`
  - Optional `{{else}}` branch when `items` is empty.
- **Partials / reusable blocks**:
  - `{{> block_name param=value other="literal"}}`

#### Public API
```ts
export type TemplateErrorMode = "lenient" | "strict";

export type TemplateDiagnostic = {
  readonly code:
    | "SYNTAX_ERROR"
    | "UNKNOWN_VARIABLE"
    | "UNKNOWN_FILTER"
    | "UNKNOWN_PARTIAL"
    | "FORBIDDEN_PATH"
    | "MAX_ITERATIONS_EXCEEDED"
    | "PARTIAL_CYCLE_DETECTED"
    | "UNCLOSED_BLOCK";
  readonly message: string;
  readonly severity: "error" | "warning";
  readonly line: number;
  readonly column: number;
};

export type RenderTemplateResult = {
  readonly output: string;
  readonly diagnostics: readonly TemplateDiagnostic[];
  readonly referencedVariables: readonly string[];
  readonly referencedPartials: readonly string[];
};

export function renderTemplate(
  source: string,
  context: Record<string, unknown>,
  options?: {
    readonly mode?: TemplateErrorMode;
    readonly partials?: Readonly<Record<string, string>>;
    readonly maxIterations?: number;
    readonly maxPartialDepth?: number;
  },
): RenderTemplateResult;

export function parseTemplate(source: string): {
  readonly ast: readonly TemplateNode[];
  readonly diagnostics: readonly TemplateDiagnostic[];
  readonly referencedVariables: readonly string[];
  readonly referencedPartials: readonly string[];
};
```

#### Error handling modes
- **`lenient`** (default for live preview / non-critical hints): emits warnings in `diagnostics`, renders a readable fallback placeholder (e.g., `""` or `[missing: user.name]`), and continues evaluating.
- **`strict`** (default before sending a templated prompt or publishing a tool-call template): treats missing variables, unknown partials, syntax errors, and limit violations as `severity: "error"` diagnostics so the UI can block execution and point to the exact line/column.

#### Security guards
- Reject path segments matching `__proto__`, `constructor`, or `prototype` with `FORBIDDEN_PATH`.
- Enforce `Object.prototype.hasOwnProperty.call(...)` on every object property lookup.
- Cap loop iterations (`maxIterations`, default `500`) and partial nesting depth (`maxPartialDepth`, default `8`).
- Track the active partial call stack and abort recursive cycles with `PARTIAL_CYCLE_DETECTED`.

### 2. `lib/templates/context.ts`

Builds the normalized, read-only template context from app/session state:

- `user`: `{ name, email }` (derived from `Viewer`; never exposes secrets, tokens, or encrypted provider credentials).
- `chat`: `{ id, title }`.
- `turn`: `{ lastAssistantText, messageCount }`.
- `tool_result`: `{ summary, lastToolName, status }` (extracted safely from the most recent `action.result` event using `eve`'s protocol types).
- `connections`: `{ enabled: string[] }`.
- `params`: user-entered values validated against the template's `parametersSchema`.

### 3. `lib/templates/blocks.ts`

Built-in, read-only partial definitions that templates can include via `{{> block_name}}` (and optionally override with user-saved blocks in Phase 2):

- `tool_usage_instructions` — concise guidance block on which tools/connections to use.
- `error_summary` — structured error heading, message, and optional troubleshooting hint.
- `file_changes_list` — markdown list iterating over `{ path, status }` entries.
- `next_steps_hint` — short contextual follow-up prompt section.

### 4. `lib/__tests__/template-engine.test.ts`

Unit tests using `node:test` and `node:assert/strict` (with `.ts` relative imports matching existing tests in `lib/__tests__/`):

- Variable interpolation and nested dotted paths (`user.name`, `tool_result.summary`, array indexes).
- Prototype-pollution rejection (`__proto__`, `constructor.prototype`).
- Filter pipelines (`upper`, `lower`, `trim`, `truncate`, `default`, `join`, unknown filter diagnostic).
- `{{#if}}` / `{{else}}` / `{{#unless}}` branching.
- `{{#each}}` iteration with `@index`, `this.*`, empty `{{else}}` branch, and `maxIterations` guard.
- Nested partials with parameter passing and cycle detection (`A -> B -> A`).
- Unclosed block / syntax error line & column reporting.
- `lenient` vs. `strict` diagnostic behavior.
- AST variable and partial extraction (`referencedVariables`, `referencedPartials`).

## Acceptance criteria

- Zero runtime dependencies added; no `eval` or `new Function`.
- `node --test lib/__tests__/*.test.ts` passes including all new engine tests.
- `next typegen && tsgo --noEmit -p tsconfig.json` exits with code 0.
