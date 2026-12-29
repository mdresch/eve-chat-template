export type TemplateErrorMode = "lenient" | "strict";

export type TemplateDiagnosticCode =
  | "SYNTAX_ERROR"
  | "UNKNOWN_VARIABLE"
  | "UNKNOWN_FILTER"
  | "UNKNOWN_PARTIAL"
  | "FORBIDDEN_PATH"
  | "MAX_ITERATIONS_EXCEEDED"
  | "PARTIAL_CYCLE_DETECTED"
  | "UNCLOSED_BLOCK";

export type TemplateDiagnostic = {
  readonly code: TemplateDiagnosticCode;
  readonly message: string;
  readonly severity: "error" | "warning";
  readonly line: number;
  readonly column: number;
};

export type TemplateFilter = {
  readonly name: string;
  readonly arg?: string;
  readonly line: number;
  readonly column: number;
};

export type TemplatePartialArg =
  | { readonly kind: "literal"; readonly value: string | number | boolean }
  | { readonly kind: "path"; readonly path: string };

export type TemplateNode =
  | {
      readonly type: "text";
      readonly value: string;
      readonly line: number;
      readonly column: number;
    }
  | {
      readonly type: "interpolation";
      readonly path: string;
      readonly filters: readonly TemplateFilter[];
      readonly line: number;
      readonly column: number;
    }
  | {
      readonly type: "if";
      readonly path: string;
      readonly negated: boolean;
      readonly consequent: readonly TemplateNode[];
      readonly alternate: readonly TemplateNode[];
      readonly line: number;
      readonly column: number;
    }
  | {
      readonly type: "each";
      readonly path: string;
      readonly body: readonly TemplateNode[];
      readonly alternate: readonly TemplateNode[];
      readonly line: number;
      readonly column: number;
    }
  | {
      readonly type: "partial";
      readonly name: string;
      readonly args: Readonly<Record<string, TemplatePartialArg>>;
      readonly line: number;
      readonly column: number;
    };

export type ParseTemplateResult = {
  readonly ast: readonly TemplateNode[];
  readonly diagnostics: readonly TemplateDiagnostic[];
  readonly referencedVariables: readonly string[];
  readonly referencedPartials: readonly string[];
};

export type RenderTemplateOptions = {
  readonly mode?: TemplateErrorMode;
  readonly partials?: Readonly<Record<string, string>>;
  readonly maxIterations?: number;
  readonly maxPartialDepth?: number;
};

export type RenderTemplateResult = {
  readonly output: string;
  readonly diagnostics: readonly TemplateDiagnostic[];
  readonly referencedVariables: readonly string[];
  readonly referencedPartials: readonly string[];
};

const FORBIDDEN_SEGMENTS = new Set(["__proto__", "constructor", "prototype"]);
const IDENTIFIER_PATTERN = /^[A-Za-z_][A-Za-z0-9_-]*$/;
const PARTIAL_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_.-]*$/;
const PATH_SEGMENT_PATTERN = /^(?:@[A-Za-z_][A-Za-z0-9_]*|[A-Za-z_][A-Za-z0-9_-]*|\d+)$/;
const INTEGER_PATTERN = /^\d+$/;
const NUMBER_LITERAL_PATTERN = /^-?\d+(?:\.\d+)?$/;

const DEFAULT_MAX_ITERATIONS = 500;
const DEFAULT_MAX_PARTIAL_DEPTH = 8;

type BlockFrame = {
  readonly kind: "if" | "unless" | "each";
  readonly path: string;
  readonly line: number;
  readonly column: number;
  readonly primary: TemplateNode[];
  readonly alternate: TemplateNode[];
  inElse: boolean;
};

type Scope = {
  readonly values: Readonly<Record<string, unknown>>;
  readonly parent: Scope | null;
};

function advancePosition(
  text: string,
  line: number,
  column: number,
): { line: number; column: number } {
  let nextLine = line;
  let nextColumn = column;
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === "\n") {
      nextLine += 1;
      nextColumn = 1;
    } else {
      nextColumn += 1;
    }
  }
  return { line: nextLine, column: nextColumn };
}

function isForbiddenSegment(segment: string): boolean {
  return FORBIDDEN_SEGMENTS.has(segment);
}

function hasOwn(obj: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function splitPath(path: string): string[] | null {
  const trimmed = path.trim();
  if (trimmed.length === 0) {
    return null;
  }
  const segments = trimmed.split(".");
  for (const segment of segments) {
    if (!PATH_SEGMENT_PATTERN.test(segment)) {
      return null;
    }
  }
  return segments;
}

function shouldRecordVariable(path: string): boolean {
  const trimmed = path.trim();
  if (trimmed.length === 0) {
    return false;
  }
  if (trimmed.startsWith("@")) {
    return false;
  }
  if (trimmed === "this" || trimmed.startsWith("this.")) {
    return false;
  }
  return true;
}

function findTagClose(source: string, startIndex: number): number {
  let quote: '"' | "'" | null = null;
  let escaped = false;

  for (let i = startIndex; i < source.length; i += 1) {
    const ch = source[i];
    if (quote !== null) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }

    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }

    if (ch === "}" && source[i + 1] === "}") {
      return i;
    }
  }

  return -1;
}

function unquoteLiteral(raw: string): { ok: true; value: string } | { ok: false } {
  const trimmed = raw.trim();
  if (trimmed.length < 2) {
    return { ok: false };
  }
  const quote = trimmed[0];
  if ((quote !== '"' && quote !== "'") || trimmed[trimmed.length - 1] !== quote) {
    return { ok: false };
  }

  let out = "";
  for (let i = 1; i < trimmed.length - 1; i += 1) {
    const ch = trimmed[i];
    if (ch === "\\" && i + 1 < trimmed.length - 1) {
      const next = trimmed[i + 1];
      i += 1;
      if (next === "n") out += "\n";
      else if (next === "r") out += "\r";
      else if (next === "t") out += "\t";
      else out += next;
      continue;
    }
    if (ch === quote) {
      return { ok: false };
    }
    out += ch;
  }

  return { ok: true, value: out };
}

function splitOutsideQuotes(input: string, delimiter: string): string[] {
  const parts: string[] = [];
  let current = "";
  let quote: '"' | "'" | null = null;
  let escaped = false;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (quote !== null) {
      current += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }

    if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
      continue;
    }

    if (ch === delimiter) {
      parts.push(current);
      current = "";
      continue;
    }

    current += ch;
  }

  parts.push(current);
  return parts;
}

function parseFilterSegment(
  rawSegment: string,
  line: number,
  column: number,
): { ok: true; filter: TemplateFilter } | { ok: false; message: string } {
  const trimmed = rawSegment.trim();
  if (trimmed.length === 0) {
    return { ok: false, message: "Empty filter in pipeline." };
  }

  const colonIndex = trimmed.indexOf(":");
  if (colonIndex === -1) {
    if (!IDENTIFIER_PATTERN.test(trimmed)) {
      return { ok: false, message: `Invalid filter name "${trimmed}".` };
    }
    return { ok: true, filter: { name: trimmed, line, column } };
  }

  const name = trimmed.slice(0, colonIndex).trim();
  const rawArg = trimmed.slice(colonIndex + 1).trim();
  if (!IDENTIFIER_PATTERN.test(name)) {
    return { ok: false, message: `Invalid filter name "${name}".` };
  }
  if (rawArg.length === 0) {
    return { ok: false, message: `Missing argument for filter "${name}".` };
  }

  let arg = rawArg;
  if (rawArg[0] === '"' || rawArg[0] === "'") {
    const unquoted = unquoteLiteral(rawArg);
    if (!unquoted.ok) {
      return { ok: false, message: `Invalid quoted argument for filter "${name}".` };
    }
    arg = unquoted.value;
  }

  return { ok: true, filter: { name, arg, line, column } };
}

function parsePartialArgs(
  rawArgs: string,
): { ok: true; args: Record<string, TemplatePartialArg> } | { ok: false; message: string } {
  const args: Record<string, TemplatePartialArg> = Object.create(null) as Record<
    string,
    TemplatePartialArg
  >;
  let i = 0;

  while (i < rawArgs.length) {
    while (i < rawArgs.length && /\s/.test(rawArgs[i]!)) {
      i += 1;
    }
    if (i >= rawArgs.length) {
      break;
    }

    const eqIndex = rawArgs.indexOf("=", i);
    if (eqIndex === -1) {
      return {
        ok: false,
        message: `Expected key=value in partial arguments near "${rawArgs.slice(i).trim()}".`,
      };
    }

    const key = rawArgs.slice(i, eqIndex).trim();
    if (!IDENTIFIER_PATTERN.test(key) || isForbiddenSegment(key)) {
      return {
        ok: false,
        message: `Invalid partial parameter name "${key}".`,
      };
    }

    i = eqIndex + 1;
    while (i < rawArgs.length && /\s/.test(rawArgs[i]!)) {
      i += 1;
    }
    if (i >= rawArgs.length) {
      return {
        ok: false,
        message: `Missing value for partial parameter "${key}".`,
      };
    }

    const ch = rawArgs[i]!;
    if (ch === '"' || ch === "'") {
      let end = i + 1;
      let escaped = false;
      while (end < rawArgs.length) {
        const cur = rawArgs[end]!;
        if (escaped) {
          escaped = false;
        } else if (cur === "\\") {
          escaped = true;
        } else if (cur === ch) {
          break;
        }
        end += 1;
      }
      if (end >= rawArgs.length) {
        return {
          ok: false,
          message: `Unterminated string literal for partial parameter "${key}".`,
        };
      }
      const unquoted = unquoteLiteral(rawArgs.slice(i, end + 1));
      if (!unquoted.ok) {
        return {
          ok: false,
          message: `Invalid string literal for partial parameter "${key}".`,
        };
      }
      args[key] = { kind: "literal", value: unquoted.value };
      i = end + 1;
      continue;
    }

    let end = i;
    while (end < rawArgs.length && !/\s/.test(rawArgs[end]!)) {
      end += 1;
    }
    const token = rawArgs.slice(i, end);
    if (token === "true") {
      args[key] = { kind: "literal", value: true };
    } else if (token === "false") {
      args[key] = { kind: "literal", value: false };
    } else if (NUMBER_LITERAL_PATTERN.test(token)) {
      args[key] = { kind: "literal", value: Number(token) };
    } else if (splitPath(token) !== null) {
      args[key] = { kind: "path", path: token };
    } else {
      return {
        ok: false,
        message: `Invalid value "${token}" for partial parameter "${key}".`,
      };
    }
    i = end;
  }

  return { ok: true, args };
}

function addUnique(set: Set<string>, value: string): void {
  if (!set.has(value)) {
    set.add(value);
  }
}

export function parseTemplate(source: string): ParseTemplateResult {
  const root: TemplateNode[] = [];
  const stack: BlockFrame[] = [];
  const diagnostics: TemplateDiagnostic[] = [];
  const variables = new Set<string>();
  const partials = new Set<string>();

  const pushNode = (node: TemplateNode) => {
    const frame = stack[stack.length - 1];
    if (!frame) {
      root.push(node);
      return;
    }
    if (frame.inElse) {
      frame.alternate.push(node);
    } else {
      frame.primary.push(node);
    }
  };

  let cursor = 0;
  let line = 1;
  let column = 1;

  while (cursor < source.length) {
    const openIndex = source.indexOf("{{", cursor);
    if (openIndex === -1) {
      const rest = source.slice(cursor);
      if (rest.length > 0) {
        pushNode({ type: "text", value: rest, line, column });
      }
      break;
    }

    if (openIndex > cursor) {
      const textChunk = source.slice(cursor, openIndex);
      pushNode({ type: "text", value: textChunk, line, column });
      const pos = advancePosition(textChunk, line, column);
      line = pos.line;
      column = pos.column;
    }

    const tagLine = line;
    const tagColumn = column;
    const closeIndex = findTagClose(source, openIndex + 2);
    if (closeIndex === -1) {
      diagnostics.push({
        code: "SYNTAX_ERROR",
        message: "Unclosed template tag '{{'.",
        severity: "error",
        line: tagLine,
        column: tagColumn,
      });
      break;
    }

    const fullTag = source.slice(openIndex, closeIndex + 2);
    const rawContent = source.slice(openIndex + 2, closeIndex);
    const content = rawContent.trim();
    const afterPos = advancePosition(fullTag, tagLine, tagColumn);
    cursor = closeIndex + 2;
    line = afterPos.line;
    column = afterPos.column;

    if (content.length === 0) {
      diagnostics.push({
        code: "SYNTAX_ERROR",
        message: "Empty template tag '{{}}'.",
        severity: "error",
        line: tagLine,
        column: tagColumn,
      });
      continue;
    }

    // Comment tag {{! ... }}
    if (content.startsWith("!")) {
      continue;
    }

    // Block open tags: {{#if ...}}, {{#unless ...}}, {{#each ...}}
    if (content.startsWith("#")) {
      const match = /^#([A-Za-z_][A-Za-z0-9_]*)\s+(.+)$/.exec(content);
      if (!match) {
        diagnostics.push({
          code: "SYNTAX_ERROR",
          message: `Invalid block opening tag "{{${content}}}".`,
          severity: "error",
          line: tagLine,
          column: tagColumn,
        });
        continue;
      }

      const keyword = match[1]!;
      const expr = match[2]!.trim();
      if (keyword !== "if" && keyword !== "unless" && keyword !== "each") {
        diagnostics.push({
          code: "SYNTAX_ERROR",
          message: `Unsupported block directive "#${keyword}".`,
          severity: "error",
          line: tagLine,
          column: tagColumn,
        });
        continue;
      }

      const segments = splitPath(expr);
      if (!segments) {
        diagnostics.push({
          code: "SYNTAX_ERROR",
          message: `Invalid path "${expr}" in "#${keyword}".`,
          severity: "error",
          line: tagLine,
          column: tagColumn,
        });
        continue;
      }

      if (segments.some(isForbiddenSegment)) {
        diagnostics.push({
          code: "FORBIDDEN_PATH",
          message: `Forbidden path segment in "${expr}".`,
          severity: "error",
          line: tagLine,
          column: tagColumn,
        });
      } else if (shouldRecordVariable(expr)) {
        addUnique(variables, expr);
      }

      stack.push({
        kind: keyword,
        path: expr,
        line: tagLine,
        column: tagColumn,
        primary: [],
        alternate: [],
        inElse: false,
      });
      continue;
    }

    // {{else}} tag
    if (content === "else") {
      const frame = stack[stack.length - 1];
      if (!frame) {
        diagnostics.push({
          code: "SYNTAX_ERROR",
          message: "Unexpected '{{else}}' outside of a block.",
          severity: "error",
          line: tagLine,
          column: tagColumn,
        });
        continue;
      }
      if (frame.inElse) {
        diagnostics.push({
          code: "SYNTAX_ERROR",
          message: `Duplicate '{{else}}' inside '#${frame.kind}' block.`,
          severity: "error",
          line: tagLine,
          column: tagColumn,
        });
        continue;
      }
      frame.inElse = true;
      continue;
    }

    // Block closing tags: {{/if}}, {{/unless}}, {{/each}}
    if (content.startsWith("/")) {
      const closingKind = content.slice(1).trim();
      const frame = stack[stack.length - 1];
      if (!frame) {
        diagnostics.push({
          code: "SYNTAX_ERROR",
          message: `Unexpected closing tag "{{/${closingKind}}}" with no open block.`,
          severity: "error",
          line: tagLine,
          column: tagColumn,
        });
        continue;
      }
      if (frame.kind !== closingKind) {
        diagnostics.push({
          code: "SYNTAX_ERROR",
          message: `Mismatched closing tag "{{/${closingKind}}}"; expected "{{/${frame.kind}}}".`,
          severity: "error",
          line: tagLine,
          column: tagColumn,
        });
        continue;
      }

      stack.pop();
      if (frame.kind === "each") {
        pushNode({
          type: "each",
          path: frame.path,
          body: frame.primary,
          alternate: frame.alternate,
          line: frame.line,
          column: frame.column,
        });
      } else {
        pushNode({
          type: "if",
          path: frame.path,
          negated: frame.kind === "unless",
          consequent: frame.primary,
          alternate: frame.alternate,
          line: frame.line,
          column: frame.column,
        });
      }
      continue;
    }

    // Partial tag: {{> partial_name key="value" other=path.expr}}
    if (content.startsWith(">")) {
      const partialBody = content.slice(1).trim();
      const spaceMatch = /^(\S+)(?:\s+([\s\S]*))?$/.exec(partialBody);
      if (!spaceMatch) {
        diagnostics.push({
          code: "SYNTAX_ERROR",
          message: `Invalid partial tag "{{${content}}}".`,
          severity: "error",
          line: tagLine,
          column: tagColumn,
        });
        continue;
      }

      const name = spaceMatch[1]!;
      const rawArgs = spaceMatch[2] ?? "";
      if (!PARTIAL_NAME_PATTERN.test(name) || isForbiddenSegment(name)) {
        diagnostics.push({
          code: "SYNTAX_ERROR",
          message: `Invalid partial name "${name}".`,
          severity: "error",
          line: tagLine,
          column: tagColumn,
        });
        continue;
      }

      const parsedArgs = parsePartialArgs(rawArgs);
      if (!parsedArgs.ok) {
        diagnostics.push({
          code: "SYNTAX_ERROR",
          message: parsedArgs.message,
          severity: "error",
          line: tagLine,
          column: tagColumn,
        });
        continue;
      }

      for (const arg of Object.values(parsedArgs.args)) {
        if (arg.kind === "path") {
          const argSegments = splitPath(arg.path);
          if (argSegments?.some(isForbiddenSegment)) {
            diagnostics.push({
              code: "FORBIDDEN_PATH",
              message: `Forbidden path segment in "${arg.path}".`,
              severity: "error",
              line: tagLine,
              column: tagColumn,
            });
          } else if (shouldRecordVariable(arg.path)) {
            addUnique(variables, arg.path);
          }
        }
      }

      addUnique(partials, name);
      pushNode({
        type: "partial",
        name,
        args: parsedArgs.args,
        line: tagLine,
        column: tagColumn,
      });
      continue;
    }

    // Interpolation tag: {{path | filter1 | filter2:arg}}
    const pipeline = splitOutsideQuotes(content, "|");
    const expr = pipeline[0]!.trim();
    const segments = splitPath(expr);
    if (!segments) {
      diagnostics.push({
        code: "SYNTAX_ERROR",
        message: `Invalid expression "${expr}".`,
        severity: "error",
        line: tagLine,
        column: tagColumn,
      });
      continue;
    }

    if (segments.some(isForbiddenSegment)) {
      diagnostics.push({
        code: "FORBIDDEN_PATH",
        message: `Forbidden path segment in "${expr}".`,
        severity: "error",
        line: tagLine,
        column: tagColumn,
      });
    } else if (shouldRecordVariable(expr)) {
      addUnique(variables, expr);
    }

    const filters: TemplateFilter[] = [];
    let filterInvalid = false;
    for (let i = 1; i < pipeline.length; i += 1) {
      const parsedFilter = parseFilterSegment(pipeline[i]!, tagLine, tagColumn);
      if (!parsedFilter.ok) {
        diagnostics.push({
          code: "SYNTAX_ERROR",
          message: parsedFilter.message,
          severity: "error",
          line: tagLine,
          column: tagColumn,
        });
        filterInvalid = true;
        continue;
      }
      filters.push(parsedFilter.filter);
    }

    if (filterInvalid && filters.length === 0 && pipeline.length > 1) {
      // Keep node so rendering still handles the interpolation safely.
    }

    pushNode({
      type: "interpolation",
      path: expr,
      filters,
      line: tagLine,
      column: tagColumn,
    });
  }

  for (const frame of stack) {
    diagnostics.push({
      code: "UNCLOSED_BLOCK",
      message: `Unclosed "#${frame.kind}" block.`,
      severity: "error",
      line: frame.line,
      column: frame.column,
    });
  }

  return {
    ast: root,
    diagnostics,
    referencedVariables: [...variables],
    referencedPartials: [...partials],
  };
}

type PathLookupResult =
  | { readonly ok: true; readonly found: true; readonly value: unknown }
  | { readonly ok: true; readonly found: false; readonly value: undefined }
  | { readonly ok: false; readonly forbidden: true };

function resolveFromScope(scope: Scope | null, path: string): PathLookupResult {
  const segments = splitPath(path);
  if (!segments) {
    return { ok: true, found: false, value: undefined };
  }

  for (const segment of segments) {
    if (isForbiddenSegment(segment)) {
      return { ok: false, forbidden: true };
    }
  }

  const head = segments[0]!;
  let current: Scope | null = scope;
  let rootFound = false;
  let value: unknown = undefined;

  while (current !== null) {
    if (hasOwn(current.values, head)) {
      rootFound = true;
      value = current.values[head];
      break;
    }
    current = current.parent;
  }

  if (!rootFound) {
    return { ok: true, found: false, value: undefined };
  }

  for (let i = 1; i < segments.length; i += 1) {
    const segment = segments[i]!;
    if (value === null || value === undefined || typeof value !== "object") {
      return { ok: true, found: false, value: undefined };
    }

    if (Array.isArray(value)) {
      if (!INTEGER_PATTERN.test(segment)) {
        return { ok: true, found: false, value: undefined };
      }
      const index = Number(segment);
      if (index < 0 || index >= value.length) {
        return { ok: true, found: false, value: undefined };
      }
      value = value[index];
      continue;
    }

    if (!hasOwn(value, segment)) {
      return { ok: true, found: false, value: undefined };
    }
    value = (value as Record<string, unknown>)[segment];
  }

  return { ok: true, found: true, value };
}

function isTruthy(value: unknown): boolean {
  if (value === false || value === null || value === undefined) {
    return false;
  }
  if (typeof value === "number") {
    return value !== 0 && !Number.isNaN(value);
  }
  if (typeof value === "string") {
    return value.trim().length > 0;
  }
  if (Array.isArray(value)) {
    return value.length > 0;
  }
  return true;
}

function formatValue(value: unknown): string {
  if (value === null || value === undefined) {
    return "";
  }
  if (typeof value === "string") {
    return value;
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  if (Array.isArray(value)) {
    return value.map((item) => formatValue(item)).join(", ");
  }
  try {
    return JSON.stringify(value);
  } catch {
    return "";
  }
}

export function renderTemplate(
  source: string,
  context: Record<string, unknown>,
  options?: RenderTemplateOptions,
): RenderTemplateResult {
  const mode: TemplateErrorMode = options?.mode ?? "lenient";
  const partials = options?.partials ?? {};
  const maxIterations = options?.maxIterations ?? DEFAULT_MAX_ITERATIONS;
  const maxPartialDepth = options?.maxPartialDepth ?? DEFAULT_MAX_PARTIAL_DEPTH;

  const nonFatalSeverity: "error" | "warning" = mode === "strict" ? "error" : "warning";
  const diagnostics: TemplateDiagnostic[] = [];
  const referencedVariables = new Set<string>();
  const referencedPartials = new Set<string>();
  const activePartials = new Set<string>();

  const parsed = parseTemplate(source);
  for (const diag of parsed.diagnostics) {
    diagnostics.push(diag);
  }
  for (const variable of parsed.referencedVariables) {
    addUnique(referencedVariables, variable);
  }
  for (const partialName of parsed.referencedPartials) {
    addUnique(referencedPartials, partialName);
  }

  const applyFilter = (value: unknown, filter: TemplateFilter): unknown => {
    switch (filter.name) {
      case "upper":
        return formatValue(value).toUpperCase();
      case "lower":
        return formatValue(value).toLowerCase();
      case "trim":
        return formatValue(value).trim();
      case "truncate": {
        if (filter.arg === undefined || !INTEGER_PATTERN.test(filter.arg)) {
          diagnostics.push({
            code: "SYNTAX_ERROR",
            message: `Filter "truncate" requires a non-negative integer length.`,
            severity: "error",
            line: filter.line,
            column: filter.column,
          });
          return value;
        }
        const limit = Number(filter.arg);
        const text = formatValue(value);
        if (text.length <= limit) {
          return text;
        }
        return `${text.slice(0, limit)}…`;
      }
      case "default": {
        const isMissing = value === undefined || value === null || value === "";
        return isMissing ? (filter.arg ?? "") : value;
      }
      case "join": {
        const separator = filter.arg ?? ", ";
        if (Array.isArray(value)) {
          return value.map((item) => formatValue(item)).join(separator);
        }
        return formatValue(value);
      }
      default:
        diagnostics.push({
          code: "UNKNOWN_FILTER",
          message: `Unknown filter "${filter.name}".`,
          severity: nonFatalSeverity,
          line: filter.line,
          column: filter.column,
        });
        return value;
    }
  };

  const evaluateNodes = (nodes: readonly TemplateNode[], scope: Scope): string => {
    let output = "";

    for (const node of nodes) {
      switch (node.type) {
        case "text":
          output += node.value;
          break;

        case "interpolation": {
          const lookup = resolveFromScope(scope, node.path);
          if (!lookup.ok) {
            // FORBIDDEN_PATH was already emitted during parsing; avoid duplicate
            // if the same AST node is re-evaluated inside a loop.
            break;
          }

          const hasDefaultFilter = node.filters.some((f) => f.name === "default");
          let value: unknown = lookup.value;

          if ((!lookup.found || value === undefined) && !hasDefaultFilter) {
            diagnostics.push({
              code: "UNKNOWN_VARIABLE",
              message: `Unknown variable "${node.path}".`,
              severity: nonFatalSeverity,
              line: node.line,
              column: node.column,
            });
          }

          for (const filter of node.filters) {
            value = applyFilter(value, filter);
          }

          output += formatValue(value);
          break;
        }

        case "if": {
          const lookup = resolveFromScope(scope, node.path);
          if (!lookup.ok) {
            break;
          }
          const conditionMet = node.negated
            ? !isTruthy(lookup.value)
            : isTruthy(lookup.value);
          output += evaluateNodes(conditionMet ? node.consequent : node.alternate, scope);
          break;
        }

        case "each": {
          const lookup = resolveFromScope(scope, node.path);
          if (!lookup.ok) {
            break;
          }

          if (!Array.isArray(lookup.value) || lookup.value.length === 0) {
            output += evaluateNodes(node.alternate, scope);
            break;
          }

          const items = lookup.value;
          const count = Math.min(items.length, maxIterations);
          if (items.length > maxIterations) {
            diagnostics.push({
              code: "MAX_ITERATIONS_EXCEEDED",
              message: `Loop over "${node.path}" exceeded max iterations (${maxIterations}).`,
              severity: nonFatalSeverity,
              line: node.line,
              column: node.column,
            });
          }

          for (let index = 0; index < count; index += 1) {
            const itemScope: Scope = {
              values: {
                this: items[index],
                "@index": index,
                "@first": index === 0,
                "@last": index === items.length - 1,
              },
              parent: scope,
            };
            output += evaluateNodes(node.body, itemScope);
          }
          break;
        }

        case "partial": {
          if (isForbiddenSegment(node.name)) {
            diagnostics.push({
              code: "FORBIDDEN_PATH",
              message: `Forbidden partial name "${node.name}".`,
              severity: "error",
              line: node.line,
              column: node.column,
            });
            break;
          }

          if (activePartials.has(node.name)) {
            diagnostics.push({
              code: "PARTIAL_CYCLE_DETECTED",
              message: `Circular partial inclusion detected for "${node.name}".`,
              severity: "error",
              line: node.line,
              column: node.column,
            });
            break;
          }

          if (activePartials.size >= maxPartialDepth) {
            diagnostics.push({
              code: "PARTIAL_CYCLE_DETECTED",
              message: `Partial nesting depth exceeded maximum (${maxPartialDepth}) at "${node.name}".`,
              severity: "error",
              line: node.line,
              column: node.column,
            });
            break;
          }

          if (!hasOwn(partials, node.name)) {
            diagnostics.push({
              code: "UNKNOWN_PARTIAL",
              message: `Unknown partial "${node.name}".`,
              severity: nonFatalSeverity,
              line: node.line,
              column: node.column,
            });
            break;
          }

          const partialSource = partials[node.name];
          if (typeof partialSource !== "string") {
            diagnostics.push({
              code: "UNKNOWN_PARTIAL",
              message: `Unknown partial "${node.name}".`,
              severity: nonFatalSeverity,
              line: node.line,
              column: node.column,
            });
            break;
          }

          const argValues: Record<string, unknown> = Object.create(null) as Record<
            string,
            unknown
          >;
          for (const [key, spec] of Object.entries(node.args)) {
            if (isForbiddenSegment(key)) {
              continue;
            }
            if (spec.kind === "literal") {
              argValues[key] = spec.value;
            } else {
              const lookup = resolveFromScope(scope, spec.path);
              if (!lookup.ok) {
                continue;
              }
              if (!lookup.found || lookup.value === undefined) {
                diagnostics.push({
                  code: "UNKNOWN_VARIABLE",
                  message: `Unknown variable "${spec.path}".`,
                  severity: nonFatalSeverity,
                  line: node.line,
                  column: node.column,
                });
              }
              argValues[key] = lookup.value;
            }
          }

          const partialParsed = parseTemplate(partialSource);
          for (const diag of partialParsed.diagnostics) {
            diagnostics.push(diag);
          }
          for (const variable of partialParsed.referencedVariables) {
            addUnique(referencedVariables, variable);
          }
          for (const nestedPartial of partialParsed.referencedPartials) {
            addUnique(referencedPartials, nestedPartial);
          }

          activePartials.add(node.name);
          try {
            const partialScope: Scope = {
              values: argValues,
              parent: scope,
            };
            output += evaluateNodes(partialParsed.ast, partialScope);
          } finally {
            activePartials.delete(node.name);
          }
          break;
        }
      }
    }

    return output;
  };

  const rootScope: Scope = {
    values: context,
    parent: null,
  };
  const output = evaluateNodes(parsed.ast, rootScope);

  return {
    output,
    diagnostics,
    referencedVariables: [...referencedVariables],
    referencedPartials: [...referencedPartials],
  };
}
