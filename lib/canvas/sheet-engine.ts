import {
  extractMarkdownTableToSheet,
  hasMarkdownTable,
} from "./markdown-table.ts";
import type {
  SheetCanvasContent,
  SheetCellData,
  SheetCellFormat,
  SheetColumnDef,
  SheetTab,
} from "./types.ts";

export { extractMarkdownTableToSheet, hasMarkdownTable };

export type CellCoord = {
  readonly col: number;
  readonly row: number;
};

export type EvaluatedCell = {
  readonly value: string | number | boolean | null;
  readonly error?: string;
};

export type WorkbookEvaluation = Readonly<
  Record<string, Readonly<Record<string, EvaluatedCell>>>
>;

export type SheetPatchOp =
  | {
      readonly op: "setCells";
      readonly sheetId?: string;
      readonly sheetName?: string;
      readonly cells: Readonly<Record<string, SheetCellData | null>>;
    }
  | {
      readonly op: "addSheet";
      readonly id?: string;
      readonly name: string;
      readonly columns?: readonly SheetColumnDef[];
      readonly cells?: Readonly<Record<string, SheetCellData>>;
    }
  | {
      readonly op: "renameSheet";
      readonly sheetId: string;
      readonly name: string;
    }
  | {
      readonly op: "deleteSheet";
      readonly sheetId: string;
    }
  | {
      readonly op: "setColumnFormat";
      readonly sheetId: string;
      readonly colKey: string;
      readonly width?: number;
      readonly format?: SheetCellFormat;
    };

export function columnIndexToLetters(col: number): string {
  if (col < 0) return "A";
  let n = col + 1;
  let result = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    result = String.fromCharCode(65 + rem) + result;
    n = Math.floor((n - 1) / 26);
  }
  return result;
}

export function lettersToColumnIndex(letters: string): number | null {
  const clean = letters.trim().toUpperCase();
  if (!/^[A-Z]+$/.test(clean)) {
    return null;
  }
  let index = 0;
  for (let i = 0; i < clean.length; i += 1) {
    index = index * 26 + (clean.charCodeAt(i) - 64);
  }
  return index - 1;
}

export function parseCellRef(ref: string): CellCoord | null {
  const match = ref
    .trim()
    .toUpperCase()
    .replace(/\$/g, "")
    .match(/^([A-Z]+)(\d+)$/);
  if (!match) {
    return null;
  }
  const col = lettersToColumnIndex(match[1]!);
  const row = Number(match[2]) - 1;
  if (col === null || !Number.isInteger(row) || row < 0) {
    return null;
  }
  return { col, row };
}

export function formatCellRef(col: number, row: number): string {
  return `${columnIndexToLetters(col)}${row + 1}`;
}

export function formatRangeRef(start: CellCoord, end: CellCoord): string {
  const minCol = Math.min(start.col, end.col);
  const maxCol = Math.max(start.col, end.col);
  const minRow = Math.min(start.row, end.row);
  const maxRow = Math.max(start.row, end.row);
  const a = formatCellRef(minCol, minRow);
  const b = formatCellRef(maxCol, maxRow);
  return a === b ? a : `${a}:${b}`;
}

export function expandRange(range: string, maxCells = 5_000): string[] {
  const parts = range.split(":").map((part) => part.trim());
  if (parts.length === 1) {
    const coord = parseCellRef(parts[0]!);
    return coord ? [formatCellRef(coord.col, coord.row)] : [];
  }
  if (parts.length !== 2) {
    return [];
  }
  const start = parseCellRef(parts[0]!);
  const end = parseCellRef(parts[1]!);
  if (!start || !end) {
    return [];
  }

  const minCol = Math.min(start.col, end.col);
  const maxCol = Math.max(start.col, end.col);
  const minRow = Math.min(start.row, end.row);
  const maxRow = Math.max(start.row, end.row);

  const refs: string[] = [];
  for (let row = minRow; row <= maxRow; row += 1) {
    for (let col = minCol; col <= maxCol; col += 1) {
      if (refs.length >= maxCells) {
        return refs;
      }
      refs.push(formatCellRef(col, row));
    }
  }
  return refs;
}

// ---------------------------------------------------------------------------
// Zero-dependency Excel-compatible formula lexer, parser, and evaluator
// ---------------------------------------------------------------------------

type ScalarValue = string | number | boolean | null;
type RangeValue = {
  readonly kind: "range";
  readonly rows: readonly (readonly ScalarValue[])[];
};
type FormulaValue = ScalarValue | RangeValue;

type FormulaErrorCode =
  | "#DIV/0!"
  | "#VALUE!"
  | "#NAME?"
  | "#REF!"
  | "#N/A"
  | "#NUM!";

class FormulaError extends Error {
  readonly code: FormulaErrorCode;

  constructor(code: FormulaErrorCode) {
    super(code);
    this.code = code;
  }
}

type Token =
  | { readonly type: "number"; readonly value: number }
  | { readonly type: "string"; readonly value: string }
  | { readonly type: "ident"; readonly value: string }
  | { readonly type: "sheet"; readonly value: string }
  | { readonly type: "op"; readonly value: string }
  | { readonly type: "paren"; readonly value: "(" | ")" }
  | { readonly type: "comma" }
  | { readonly type: "colon" }
  | { readonly type: "bang" }
  | { readonly type: "eof" };

const MAX_TOKENS = 2_000;
const MAX_RANGE_CELLS = 5_000;

function isRangeValue(value: FormulaValue): value is RangeValue {
  return (
    typeof value === "object" &&
    value !== null &&
    "kind" in value &&
    value.kind === "range"
  );
}

function tokenizeFormula(input: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;

  while (i < input.length) {
    if (tokens.length > MAX_TOKENS) {
      throw new FormulaError("#VALUE!");
    }
    const ch = input[i]!;

    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }

    if (ch === "(" || ch === ")") {
      tokens.push({ type: "paren", value: ch });
      i += 1;
      continue;
    }
    if (ch === ",") {
      tokens.push({ type: "comma" });
      i += 1;
      continue;
    }
    if (ch === ":") {
      tokens.push({ type: "colon" });
      i += 1;
      continue;
    }
    if (ch === "!") {
      tokens.push({ type: "bang" });
      i += 1;
      continue;
    }

    // Two-character comparison operators
    const two = input.slice(i, i + 2);
    if (two === "<>" || two === "<=" || two === ">=") {
      tokens.push({ type: "op", value: two });
      i += 2;
      continue;
    }

    if ("+-*/^&=<>%".includes(ch)) {
      tokens.push({ type: "op", value: ch });
      i += 1;
      continue;
    }

    // Double-quoted string literal
    if (ch === '"') {
      let str = "";
      i += 1;
      let closed = false;
      while (i < input.length) {
        if (input[i] === '"') {
          if (input[i + 1] === '"') {
            str += '"';
            i += 2;
          } else {
            i += 1;
            closed = true;
            break;
          }
        } else {
          str += input[i]!;
          i += 1;
        }
      }
      if (!closed) {
        throw new FormulaError("#VALUE!");
      }
      tokens.push({ type: "string", value: str });
      continue;
    }

    // Single-quoted sheet name
    if (ch === "'") {
      let name = "";
      i += 1;
      let closed = false;
      while (i < input.length) {
        if (input[i] === "'") {
          if (input[i + 1] === "'") {
            name += "'";
            i += 2;
          } else {
            i += 1;
            closed = true;
            break;
          }
        } else {
          name += input[i]!;
          i += 1;
        }
      }
      if (!closed) {
        throw new FormulaError("#REF!");
      }
      tokens.push({ type: "sheet", value: name });
      continue;
    }

    // Numeric literal
    if (/\d/.test(ch) || (ch === "." && /\d/.test(input[i + 1] ?? ""))) {
      const slice = input.slice(i);
      const match = slice.match(/^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/);
      if (!match) {
        throw new FormulaError("#VALUE!");
      }
      const num = Number(match[0]);
      if (!Number.isFinite(num)) {
        throw new FormulaError("#NUM!");
      }
      tokens.push({ type: "number", value: num });
      i += match[0].length;
      continue;
    }

    // Identifier, cell reference, or unquoted sheet name
    if (/[A-Za-z_$]/.test(ch)) {
      const slice = input.slice(i);
      const match = slice.match(/^[A-Za-z0-9_.$]+/);
      if (!match) {
        throw new FormulaError("#NAME?");
      }
      tokens.push({ type: "ident", value: match[0] });
      i += match[0].length;
      continue;
    }

    throw new FormulaError("#NAME?");
  }

  tokens.push({ type: "eof" });
  return tokens;
}

function toScalar(value: FormulaValue): ScalarValue {
  if (isRangeValue(value)) {
    return value.rows[0]?.[0] ?? null;
  }
  return value;
}

function toNumber(value: FormulaValue): number {
  const scalar = toScalar(value);
  if (scalar === null || scalar === "") return 0;
  if (typeof scalar === "number") {
    if (!Number.isFinite(scalar)) throw new FormulaError("#NUM!");
    return scalar;
  }
  if (typeof scalar === "boolean") return scalar ? 1 : 0;
  const trimmed = scalar.trim();
  if (!trimmed) return 0;
  const num = Number(trimmed);
  if (!Number.isFinite(num)) {
    throw new FormulaError("#VALUE!");
  }
  return num;
}

function toText(value: FormulaValue): string {
  const scalar = toScalar(value);
  if (scalar === null) return "";
  if (typeof scalar === "boolean") return scalar ? "TRUE" : "FALSE";
  return String(scalar);
}

function toBoolean(value: FormulaValue): boolean {
  const scalar = toScalar(value);
  if (scalar === null) return false;
  if (typeof scalar === "boolean") return scalar;
  if (typeof scalar === "number") return scalar !== 0;
  const upper = scalar.trim().toUpperCase();
  if (upper === "TRUE") return true;
  if (upper === "FALSE" || upper === "") return false;
  throw new FormulaError("#VALUE!");
}

function flattenValues(args: readonly FormulaValue[]): ScalarValue[] {
  const flat: ScalarValue[] = [];
  for (const arg of args) {
    if (isRangeValue(arg)) {
      for (const row of arg.rows) {
        for (const cell of row) {
          flat.push(cell);
        }
      }
    } else {
      flat.push(arg);
    }
  }
  return flat;
}

function extractNumbers(args: readonly FormulaValue[]): number[] {
  const nums: number[] = [];
  for (const arg of args) {
    if (isRangeValue(arg)) {
      for (const row of arg.rows) {
        for (const cell of row) {
          if (typeof cell === "number" && Number.isFinite(cell)) {
            nums.push(cell);
          }
        }
      }
    } else {
      if (typeof arg === "number" && Number.isFinite(arg)) {
        nums.push(arg);
      } else if (typeof arg === "boolean") {
        nums.push(arg ? 1 : 0);
      } else if (typeof arg === "string" && arg.trim() !== "") {
        const parsed = Number(arg.trim());
        if (Number.isFinite(parsed)) nums.push(parsed);
      }
    }
  }
  return nums;
}

function compareScalars(a: ScalarValue, b: ScalarValue): number {
  const aEmpty = a === null || a === "";
  const bEmpty = b === null || b === "";
  if (aEmpty && bEmpty) return 0;

  if (typeof a === "number" && typeof b === "number") {
    return a < b ? -1 : a > b ? 1 : 0;
  }
  if (typeof a === "number" && bEmpty) {
    return a < 0 ? -1 : a > 0 ? 1 : 0;
  }
  if (aEmpty && typeof b === "number") {
    return 0 < b ? -1 : 0 > b ? 1 : 0;
  }
  if (typeof a === "boolean" && typeof b === "boolean") {
    return a === b ? 0 : a ? 1 : -1;
  }
  const sa = (a ?? "").toString().toLowerCase();
  const sb = (b ?? "").toString().toLowerCase();
  return sa < sb ? -1 : sa > sb ? 1 : 0;
}

function matchesCriterion(cell: ScalarValue, criterion: ScalarValue): boolean {
  if (typeof criterion === "string") {
    const match = criterion.match(/^(<=|>=|<>|=|<|>)(.*)$/);
    if (match) {
      const op = match[1]!;
      const rawTarget = match[2]!.trim();
      const targetNum =
        rawTarget !== "" && !Number.isNaN(Number(rawTarget))
          ? Number(rawTarget)
          : rawTarget;
      const cmp = compareScalars(cell, targetNum);
      switch (op) {
        case "=":
          return cmp === 0;
        case "<>":
          return cmp !== 0;
        case "<":
          return cmp < 0;
        case "<=":
          return cmp <= 0;
        case ">":
          return cmp > 0;
        case ">=":
          return cmp >= 0;
      }
    }
  }
  return compareScalars(cell, criterion) === 0;
}

function parseRawScalar(raw: string): ScalarValue {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.toUpperCase() === "TRUE") return true;
  if (trimmed.toUpperCase() === "FALSE") return false;
  if (/^-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(trimmed)) {
    const num = Number(trimmed);
    if (Number.isFinite(num)) return num;
  }
  return raw;
}

function callExcelFunction(
  name: string,
  evalArg: (index: number) => FormulaValue,
  argCount: number,
): FormulaValue {
  const fn = name.toUpperCase();

  // Lazy short-circuit functions first
  if (fn === "IF") {
    if (argCount < 2 || argCount > 3) throw new FormulaError("#VALUE!");
    const cond = toBoolean(evalArg(0));
    if (cond) return evalArg(1);
    return argCount === 3 ? evalArg(2) : false;
  }

  if (fn === "IFERROR") {
    if (argCount !== 2) throw new FormulaError("#VALUE!");
    try {
      return evalArg(0);
    } catch (err) {
      if (err instanceof FormulaError) {
        return evalArg(1);
      }
      throw err;
    }
  }

  const args: FormulaValue[] = [];
  for (let i = 0; i < argCount; i += 1) {
    args.push(evalArg(i));
  }

  switch (fn) {
    case "SUM": {
      return extractNumbers(args).reduce((acc, n) => acc + n, 0);
    }
    case "AVERAGE":
    case "AVG": {
      const nums = extractNumbers(args);
      if (nums.length === 0) throw new FormulaError("#DIV/0!");
      return nums.reduce((acc, n) => acc + n, 0) / nums.length;
    }
    case "MIN": {
      const nums = extractNumbers(args);
      return nums.length === 0 ? 0 : Math.min(...nums);
    }
    case "MAX": {
      const nums = extractNumbers(args);
      return nums.length === 0 ? 0 : Math.max(...nums);
    }
    case "COUNT": {
      return extractNumbers(args).length;
    }
    case "COUNTA": {
      return flattenValues(args).filter((v) => v !== null && v !== "").length;
    }
    case "AND": {
      const flat = flattenValues(args);
      return flat.length === 0 ? false : flat.every((v) => toBoolean(v));
    }
    case "OR": {
      const flat = flattenValues(args);
      return flat.some((v) => toBoolean(v));
    }
    case "NOT": {
      if (args.length !== 1) throw new FormulaError("#VALUE!");
      return !toBoolean(args[0]!);
    }
    case "ABS": {
      return Math.abs(toNumber(args[0] ?? 0));
    }
    case "INT": {
      return Math.floor(toNumber(args[0] ?? 0));
    }
    case "SQRT": {
      const n = toNumber(args[0] ?? 0);
      if (n < 0) throw new FormulaError("#NUM!");
      return Math.sqrt(n);
    }
    case "POWER": {
      const base = toNumber(args[0] ?? 0);
      const exp = toNumber(args[1] ?? 1);
      const res = Math.pow(base, exp);
      if (!Number.isFinite(res)) throw new FormulaError("#NUM!");
      return res;
    }
    case "MOD": {
      const a = toNumber(args[0] ?? 0);
      const b = toNumber(args[1] ?? 0);
      if (b === 0) throw new FormulaError("#DIV/0!");
      return ((a % b) + b) % b;
    }
    case "ROUND": {
      const val = toNumber(args[0] ?? 0);
      const digits = args.length >= 2 ? Math.trunc(toNumber(args[1]!)) : 0;
      const factor = Math.pow(10, digits);
      return Math.round(val * factor) / factor;
    }
    case "ROUNDUP": {
      const val = toNumber(args[0] ?? 0);
      const digits = args.length >= 2 ? Math.trunc(toNumber(args[1]!)) : 0;
      const factor = Math.pow(10, digits);
      return (val >= 0 ? Math.ceil(val * factor) : Math.floor(val * factor)) / factor;
    }
    case "ROUNDDOWN": {
      const val = toNumber(args[0] ?? 0);
      const digits = args.length >= 2 ? Math.trunc(toNumber(args[1]!)) : 0;
      const factor = Math.pow(10, digits);
      return Math.trunc(val * factor) / factor;
    }
    case "LEN": {
      return toText(args[0] ?? "").length;
    }
    case "LOWER": {
      return toText(args[0] ?? "").toLowerCase();
    }
    case "UPPER": {
      return toText(args[0] ?? "").toUpperCase();
    }
    case "TRIM": {
      return toText(args[0] ?? "").trim().replace(/\s+/g, " ");
    }
    case "CONCAT":
    case "CONCATENATE": {
      return flattenValues(args).map((v) => toText(v)).join("");
    }
    case "LEFT": {
      const str = toText(args[0] ?? "");
      const count = args.length >= 2 ? Math.max(0, Math.trunc(toNumber(args[1]!))) : 1;
      return str.slice(0, count);
    }
    case "RIGHT": {
      const str = toText(args[0] ?? "");
      const count = args.length >= 2 ? Math.max(0, Math.trunc(toNumber(args[1]!))) : 1;
      return count === 0 ? "" : str.slice(-count);
    }
    case "MID": {
      const str = toText(args[0] ?? "");
      const start = Math.max(1, Math.trunc(toNumber(args[1] ?? 1)));
      const count = Math.max(0, Math.trunc(toNumber(args[2] ?? 0)));
      return str.slice(start - 1, start - 1 + count);
    }
    case "COUNTIF": {
      if (args.length !== 2) throw new FormulaError("#VALUE!");
      const range = flattenValues([args[0]!]);
      const criterion = toScalar(args[1]!);
      return range.filter((cell) => matchesCriterion(cell, criterion)).length;
    }
    case "SUMIF": {
      if (args.length < 2 || args.length > 3) throw new FormulaError("#VALUE!");
      const criteriaRange = flattenValues([args[0]!]);
      const criterion = toScalar(args[1]!);
      const sumRange =
        args.length === 3 ? flattenValues([args[2]!]) : criteriaRange;
      let total = 0;
      for (let i = 0; i < criteriaRange.length; i += 1) {
        if (matchesCriterion(criteriaRange[i] ?? null, criterion)) {
          const val = sumRange[i];
          if (typeof val === "number" && Number.isFinite(val)) {
            total += val;
          }
        }
      }
      return total;
    }
    case "VLOOKUP": {
      if (args.length < 3 || args.length > 4) throw new FormulaError("#VALUE!");
      const lookupVal = toScalar(args[0]!);
      const table = args[1]!;
      if (!isRangeValue(table)) throw new FormulaError("#REF!");
      const colIndex = Math.trunc(toNumber(args[2]!));
      if (colIndex < 1) throw new FormulaError("#VALUE!");
      if (colIndex > (table.rows[0]?.length ?? 0)) throw new FormulaError("#REF!");
      const approx = args.length === 4 ? toBoolean(args[3]!) : true;

      if (!approx) {
        for (const row of table.rows) {
          if (compareScalars(row[0] ?? null, lookupVal) === 0) {
            return row[colIndex - 1] ?? null;
          }
        }
        throw new FormulaError("#N/A");
      }

      let bestRow: readonly ScalarValue[] | null = null;
      for (const row of table.rows) {
        const cmp = compareScalars(row[0] ?? null, lookupVal);
        if (cmp === 0) {
          return row[colIndex - 1] ?? null;
        }
        if (cmp < 0) {
          bestRow = row;
        } else {
          break;
        }
      }
      if (!bestRow) throw new FormulaError("#N/A");
      return bestRow[colIndex - 1] ?? null;
    }
    case "NPV": {
      if (args.length < 2) throw new FormulaError("#VALUE!");
      const rate = toNumber(args[0]!);
      const cashflows = extractNumbers(args.slice(1));
      let total = 0;
      for (let t = 0; t < cashflows.length; t += 1) {
        const denom = Math.pow(1 + rate, t + 1);
        if (denom === 0) throw new FormulaError("#DIV/0!");
        total += cashflows[t]! / denom;
      }
      return total;
    }
    case "PMT": {
      if (args.length < 3) throw new FormulaError("#VALUE!");
      const rate = toNumber(args[0]!);
      const nper = toNumber(args[1]!);
      const pv = toNumber(args[2]!);
      const fv = args.length >= 4 ? toNumber(args[3]!) : 0;
      const type = args.length >= 5 ? toNumber(args[4]!) : 0;
      if (nper === 0) throw new FormulaError("#DIV/0!");
      if (rate === 0) {
        return -(pv + fv) / nper;
      }
      const pvif = Math.pow(1 + rate, nper);
      return (rate * (fv + pv * pvif)) / ((1 + rate * type) * (1 - pvif));
    }
    case "IRR": {
      if (args.length < 1) throw new FormulaError("#VALUE!");
      const values = extractNumbers([args[0]!]);
      if (values.length < 2) throw new FormulaError("#NUM!");
      let rate = args.length >= 2 ? toNumber(args[1]!) : 0.1;
      for (let iter = 0; iter < 50; iter += 1) {
        let npv = 0;
        let deriv = 0;
        for (let t = 0; t < values.length; t += 1) {
          const cf = values[t]!;
          const factor = Math.pow(1 + rate, t);
          if (factor === 0) throw new FormulaError("#DIV/0!");
          npv += cf / factor;
          if (t > 0) {
            deriv -= (t * cf) / Math.pow(1 + rate, t + 1);
          }
        }
        if (Math.abs(npv) < 1e-7) return rate;
        if (deriv === 0) throw new FormulaError("#NUM!");
        const nextRate = rate - npv / deriv;
        if (!Number.isFinite(nextRate)) throw new FormulaError("#NUM!");
        rate = nextRate;
      }
      throw new FormulaError("#NUM!");
    }
    default:
      throw new FormulaError("#NAME?");
  }
}

export function evaluateWorkbook(content: SheetCanvasContent): WorkbookEvaluation {
  if (content.sheets.length === 0) {
    return {};
  }

  const sheetById = new Map<string, SheetTab>();
  const sheetByNameLower = new Map<string, SheetTab>();
  for (const sheet of content.sheets) {
    sheetById.set(sheet.id, sheet);
    sheetByNameLower.set(sheet.name.trim().toLowerCase(), sheet);
  }

  const cache = new Map<string, EvaluatedCell>();
  const evaluating = new Set<string>();

  const evalCell = (sheet: SheetTab, rawRef: string): EvaluatedCell => {
    const coord = parseCellRef(rawRef);
    if (!coord) {
      return { value: null, error: "#REF!" };
    }
    const ref = formatCellRef(coord.col, coord.row);
    const key = `${sheet.id}::${ref}`;

    const cached = cache.get(key);
    if (cached) {
      return cached;
    }
    if (evaluating.has(key)) {
      return { value: null, error: "#REF!" };
    }

    const cell = sheet.cells[ref];
    if (!cell) {
      const empty: EvaluatedCell = { value: null };
      cache.set(key, empty);
      return empty;
    }

    const rawFormula = cell.formula?.trim().startsWith("=")
      ? cell.formula.trim()
      : cell.raw.trim().startsWith("=")
        ? cell.raw.trim()
        : null;

    if (!rawFormula) {
      const res: EvaluatedCell = { value: parseRawScalar(cell.raw) };
      cache.set(key, res);
      return res;
    }

    evaluating.add(key);
    let result: EvaluatedCell;
    try {
      const tokens = tokenizeFormula(rawFormula.slice(1));
      const value = evaluateTokens(tokens, sheet, resolveSheet, evalCell);
      const scalar = toScalar(value);
      result = { value: scalar };
    } catch (err) {
      if (err instanceof FormulaError) {
        result = { value: null, error: err.code };
      } else {
        result = { value: null, error: "#VALUE!" };
      }
    } finally {
      evaluating.delete(key);
    }

    cache.set(key, result);
    return result;
  };

  const resolveSheet = (name: string): SheetTab | null => {
    return (
      sheetByNameLower.get(name.trim().toLowerCase()) ??
      sheetById.get(name.trim()) ??
      null
    );
  };

  const output: Record<string, Record<string, EvaluatedCell>> = {};
  for (const sheet of content.sheets) {
    const sheetEval: Record<string, EvaluatedCell> = {};
    for (const ref of Object.keys(sheet.cells)) {
      const coord = parseCellRef(ref);
      if (!coord) continue;
      const canonical = formatCellRef(coord.col, coord.row);
      sheetEval[canonical] = evalCell(sheet, canonical);
    }
    output[sheet.id] = sheetEval;
  }

  return output;
}

function evaluateTokens(
  tokens: readonly Token[],
  currentSheet: SheetTab,
  resolveSheet: (name: string) => SheetTab | null,
  evalCell: (sheet: SheetTab, ref: string) => EvaluatedCell,
): FormulaValue {
  let pos = 0;

  const peek = () => tokens[pos] ?? { type: "eof" as const };
  const consume = () => {
    const tok = peek();
    pos += 1;
    return tok;
  };

  const readCellScalar = (sheet: SheetTab, ref: string): ScalarValue => {
    const ev = evalCell(sheet, ref);
    if (ev.error) {
      throw new FormulaError(ev.error as FormulaErrorCode);
    }
    return ev.value;
  };

  const readRangeValue = (
    sheet: SheetTab,
    startRef: string,
    endRef: string,
  ): RangeValue => {
    const start = parseCellRef(startRef);
    const end = parseCellRef(endRef);
    if (!start || !end) throw new FormulaError("#REF!");
    const minCol = Math.min(start.col, end.col);
    const maxCol = Math.max(start.col, end.col);
    const minRow = Math.min(start.row, end.row);
    const maxRow = Math.max(start.row, end.row);
    if ((maxCol - minCol + 1) * (maxRow - minRow + 1) > MAX_RANGE_CELLS) {
      throw new FormulaError("#REF!");
    }
    const rows: ScalarValue[][] = [];
    for (let r = minRow; r <= maxRow; r += 1) {
      const row: ScalarValue[] = [];
      for (let c = minCol; c <= maxCol; c += 1) {
        row.push(readCellScalar(sheet, formatCellRef(c, r)));
      }
      rows.push(row);
    }
    return { kind: "range", rows };
  };

  const parseComparison = (): FormulaValue => {
    let left = parseConcat();
    for (;;) {
      const tok = peek();
      if (
        tok.type === "op" &&
        ["=", "<>", "<", "<=", ">", ">="].includes(tok.value)
      ) {
        consume();
        const right = parseConcat();
        const cmp = compareScalars(toScalar(left), toScalar(right));
        switch (tok.value) {
          case "=":
            left = cmp === 0;
            break;
          case "<>":
            left = cmp !== 0;
            break;
          case "<":
            left = cmp < 0;
            break;
          case "<=":
            left = cmp <= 0;
            break;
          case ">":
            left = cmp > 0;
            break;
          case ">=":
            left = cmp >= 0;
            break;
        }
      } else {
        break;
      }
    }
    return left;
  };

  const parseConcat = (): FormulaValue => {
    let left = parseAddSub();
    while (peek().type === "op" && (peek() as { value: string }).value === "&") {
      consume();
      const right = parseAddSub();
      left = toText(left) + toText(right);
    }
    return left;
  };

  const parseAddSub = (): FormulaValue => {
    let left = parseMulDiv();
    for (;;) {
      const tok = peek();
      if (tok.type === "op" && (tok.value === "+" || tok.value === "-")) {
        consume();
        const right = parseMulDiv();
        const a = toNumber(left);
        const b = toNumber(right);
        left = tok.value === "+" ? a + b : a - b;
      } else {
        break;
      }
    }
    return left;
  };

  const parseMulDiv = (): FormulaValue => {
    let left = parsePower();
    for (;;) {
      const tok = peek();
      if (tok.type === "op" && (tok.value === "*" || tok.value === "/")) {
        consume();
        const right = parsePower();
        const a = toNumber(left);
        const b = toNumber(right);
        if (tok.value === "/") {
          if (b === 0) throw new FormulaError("#DIV/0!");
          left = a / b;
        } else {
          left = a * b;
        }
      } else {
        break;
      }
    }
    return left;
  };

  const parsePower = (): FormulaValue => {
    const base = parseUnary();
    if (peek().type === "op" && (peek() as { value: string }).value === "^") {
      consume();
      const exp = parsePower();
      const res = Math.pow(toNumber(base), toNumber(exp));
      if (!Number.isFinite(res)) throw new FormulaError("#NUM!");
      return res;
    }
    return base;
  };

  const parseUnary = (): FormulaValue => {
    const tok = peek();
    if (tok.type === "op" && (tok.value === "+" || tok.value === "-")) {
      consume();
      const operand = toNumber(parseUnary());
      return tok.value === "-" ? -operand : operand;
    }
    return parsePercent();
  };

  const parsePercent = (): FormulaValue => {
    let value = parsePrimary();
    while (peek().type === "op" && (peek() as { value: string }).value === "%") {
      consume();
      value = toNumber(value) / 100;
    }
    return value;
  };

  const skipBalancedExpr = () => {
    let depth = 0;
    while (peek().type !== "eof") {
      const tok = peek();
      if (depth === 0 && (tok.type === "comma" || (tok.type === "paren" && tok.value === ")"))) {
        return;
      }
      consume();
      if (tok.type === "paren" && tok.value === "(") depth += 1;
      else if (tok.type === "paren" && tok.value === ")") depth -= 1;
    }
  };

  const parsePrimary = (): FormulaValue => {
    const tok = peek();

    if (tok.type === "number") {
      consume();
      return tok.value;
    }
    if (tok.type === "string") {
      consume();
      return tok.value;
    }
    if (tok.type === "paren" && tok.value === "(") {
      consume();
      const inner = parseComparison();
      const closing = consume();
      if (closing.type !== "paren" || closing.value !== ")") {
        throw new FormulaError("#VALUE!");
      }
      return inner;
    }

    // Quoted cross-sheet reference: 'Sheet 2'!A1 or 'Sheet 2'!A1:B3
    if (tok.type === "sheet") {
      consume();
      const bang = consume();
      if (bang.type !== "bang") throw new FormulaError("#REF!");
      const targetSheet = resolveSheet(tok.value);
      if (!targetSheet) throw new FormulaError("#REF!");
      const refTok = consume();
      if (refTok.type !== "ident") throw new FormulaError("#REF!");
      if (peek().type === "colon") {
        consume();
        const endTok = consume();
        if (endTok.type !== "ident") throw new FormulaError("#REF!");
        return readRangeValue(targetSheet, refTok.value, endTok.value);
      }
      return readCellScalar(targetSheet, refTok.value);
    }

    if (tok.type === "ident") {
      consume();
      const upper = tok.value.toUpperCase();

      // Unquoted cross-sheet reference: Rates!A1 or Rates!A1:B3
      if (peek().type === "bang") {
        consume();
        const targetSheet = resolveSheet(tok.value);
        if (!targetSheet) throw new FormulaError("#REF!");
        const refTok = consume();
        if (refTok.type !== "ident") throw new FormulaError("#REF!");
        if (peek().type === "colon") {
          consume();
          const endTok = consume();
          if (endTok.type !== "ident") throw new FormulaError("#REF!");
          return readRangeValue(targetSheet, refTok.value, endTok.value);
        }
        return readCellScalar(targetSheet, refTok.value);
      }

      // Function call: SUM(...)
      if (peek().type === "paren" && (peek() as { value: string }).value === "(") {
        consume();
        const argStarts: number[] = [];
        if (!(peek().type === "paren" && (peek() as { value: string }).value === ")")) {
          for (;;) {
            argStarts.push(pos);
            skipBalancedExpr();
            if (peek().type === "comma") {
              consume();
              continue;
            }
            break;
          }
        }
        const closing = consume();
        if (closing.type !== "paren" || closing.value !== ")") {
          throw new FormulaError("#VALUE!");
        }
        const endPos = pos;

        const evalArg = (index: number): FormulaValue => {
          const saved = pos;
          pos = argStarts[index]!;
          try {
            return parseComparison();
          } finally {
            pos = saved;
          }
        };

        const result = callExcelFunction(upper, evalArg, argStarts.length);
        pos = endPos;
        return result;
      }

      if (upper === "TRUE") return true;
      if (upper === "FALSE") return false;

      // Range ref A1:B3
      if (peek().type === "colon") {
        consume();
        const endTok = consume();
        if (endTok.type !== "ident") throw new FormulaError("#REF!");
        return readRangeValue(currentSheet, tok.value, endTok.value);
      }

      if (parseCellRef(tok.value)) {
        return readCellScalar(currentSheet, tok.value);
      }

      throw new FormulaError("#NAME?");
    }

    throw new FormulaError("#VALUE!");
  };

  const result = parseComparison();
  if (peek().type !== "eof") {
    throw new FormulaError("#VALUE!");
  }
  return result;
}

export function formatCellDisplayValue(
  evaluated: EvaluatedCell | undefined,
  raw: string,
  format?: SheetCellFormat,
): string {
  if (evaluated?.error) {
    return evaluated.error;
  }
  const value = evaluated ? evaluated.value : raw;
  if (value === null || value === undefined) {
    return "";
  }
  if (typeof value === "boolean") {
    return value ? "TRUE" : "FALSE";
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    switch (format) {
      case "currency":
        return new Intl.NumberFormat(undefined, {
          style: "currency",
          currency: "EUR",
          maximumFractionDigits: 2,
        }).format(value);
      case "percent":
        return new Intl.NumberFormat(undefined, {
          style: "percent",
          maximumFractionDigits: 1,
        }).format(value);
      case "number":
        return new Intl.NumberFormat(undefined, {
          maximumFractionDigits: 4,
        }).format(value);
      default:
        return String(Number.isInteger(value) ? value : Number(value.toFixed(6)));
    }
  }
  return String(value);
}

export function applySheetPatches(
  content: SheetCanvasContent,
  ops: readonly SheetPatchOp[],
): SheetCanvasContent {
  let sheets = content.sheets.map((sheet) => ({
    ...sheet,
    columns: sheet.columns.map((col) => ({ ...col })),
    cells: { ...sheet.cells },
  }));

  for (const op of ops) {
    switch (op.op) {
      case "setCells": {
        const target =
          (op.sheetId ? sheets.find((s) => s.id === op.sheetId) : undefined) ??
          (op.sheetName
            ? sheets.find(
                (s) => s.name.toLowerCase() === op.sheetName!.toLowerCase(),
              )
            : undefined) ??
          sheets[0];
        if (!target) break;

        for (const [rawRef, cell] of Object.entries(op.cells)) {
          const coord = parseCellRef(rawRef);
          if (!coord) continue;
          const ref = formatCellRef(coord.col, coord.row);
          if (cell === null) {
            delete target.cells[ref];
          } else {
            const normalized: SheetCellData =
              cell.raw.trim().startsWith("=") && !cell.formula
                ? { ...cell, formula: cell.raw.trim() }
                : cell;
            target.cells[ref] = normalized;
          }
          const colKey = columnIndexToLetters(coord.col);
          if (!target.columns.some((c) => c.key === colKey)) {
            target.columns.push({ key: colKey, width: 140, format: "text" });
          }
        }
        break;
      }

      case "addSheet": {
        const id = op.id?.trim() || `sheet-${Date.now()}-${sheets.length + 1}`;
        const existingIdx = sheets.findIndex((s) => s.id === id);
        if (existingIdx !== -1) break;
        sheets.push({
          id,
          name: op.name.trim() || `Sheet ${sheets.length + 1}`,
          columns: op.columns?.length
            ? op.columns.map((c) => ({ ...c }))
            : [
                { key: "A", width: 160, format: "text" },
                { key: "B", width: 140, format: "number" },
                { key: "C", width: 140, format: "currency" },
              ],
          cells: op.cells ? { ...op.cells } : {},
        });
        break;
      }

      case "renameSheet": {
        const target = sheets.find((s) => s.id === op.sheetId);
        if (target && op.name.trim()) {
          target.name = op.name.trim();
        }
        break;
      }

      case "deleteSheet": {
        if (sheets.length <= 1) break;
        sheets = sheets.filter((s) => s.id !== op.sheetId);
        break;
      }

      case "setColumnFormat": {
        const target = sheets.find((s) => s.id === op.sheetId);
        if (!target) break;
        const colKey = op.colKey.trim().toUpperCase();
        const existing = target.columns.find((c) => c.key === colKey);
        if (existing) {
          if (op.width !== undefined) existing.width = Math.max(60, Math.min(600, op.width));
          if (op.format !== undefined) existing.format = op.format;
        } else {
          target.columns.push({
            key: colKey,
            width: op.width !== undefined ? Math.max(60, Math.min(600, op.width)) : 140,
            format: op.format ?? "text",
          });
        }
        break;
      }
    }
  }

  return {
    kind: "sheet",
    sheets,
  };
}

export function parseDelimitedText(
  text: string,
  delimiter: "," | "\t" = ",",
): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  const input = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field);
      field = "";
    } else if (ch === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

function escapeCsvCell(value: string): string {
  if (/[",\n\r]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

export function parseCsvToSheet(csv: string, name = "Imported"): SheetTab {
  const rows = parseDelimitedText(csv, ",");
  const colCount = Math.max(...rows.map((r) => r.length), 1);
  const columns: SheetColumnDef[] = Array.from({ length: colCount }, (_, c) => ({
    key: columnIndexToLetters(c),
    width: 140,
    format: "text",
  }));
  const cells: Record<string, SheetCellData> = {};
  for (let r = 0; r < rows.length; r += 1) {
    const row = rows[r]!;
    for (let c = 0; c < row.length; c += 1) {
      const val = row[c] ?? "";
      if (!val) continue;
      const ref = formatCellRef(c, r);
      cells[ref] = val.startsWith("=")
        ? { raw: val, formula: val }
        : { raw: val, ...(r === 0 ? { style: { bold: true } } : {}) };
    }
  }
  return {
    id: `sheet-${Date.now()}`,
    name,
    columns,
    cells,
  };
}

export function sheetToCsv(
  sheet: SheetTab,
  evaluated?: Readonly<Record<string, EvaluatedCell>>,
): string {
  let maxRow = 0;
  let maxCol = Math.max(0, sheet.columns.length - 1);
  for (const ref of Object.keys(sheet.cells)) {
    const coord = parseCellRef(ref);
    if (!coord) continue;
    if (coord.row > maxRow) maxRow = coord.row;
    if (coord.col > maxCol) maxCol = coord.col;
  }

  const lines: string[] = [];
  for (let r = 0; r <= maxRow; r += 1) {
    const cols: string[] = [];
    for (let c = 0; c <= maxCol; c += 1) {
      const ref = formatCellRef(c, r);
      const cell = sheet.cells[ref];
      const evalCell = evaluated?.[ref];
      const display = evalCell?.error
        ? evalCell.error
        : evalCell && evalCell.value !== null
          ? String(evalCell.value)
          : (cell?.raw ?? "");
      cols.push(escapeCsvCell(display));
    }
    lines.push(cols.join(","));
  }
  return lines.join("\n");
}

export function summarizeSheetSelection(
  sheet: SheetTab,
  range: string,
  evaluated?: Readonly<Record<string, EvaluatedCell>>,
): string {
  const parts = range.split(":").map((p) => p.trim());
  const start = parseCellRef(parts[0] ?? "A1");
  const end = parseCellRef(parts[1] ?? parts[0] ?? "A1");
  if (!start || !end) return "";

  const minCol = Math.min(start.col, end.col);
  const maxCol = Math.min(Math.max(start.col, end.col), minCol + 12);
  const minRow = Math.min(start.row, end.row);
  const maxRow = Math.min(Math.max(start.row, end.row), minRow + 25);

  const lines: string[] = [];
  for (let r = minRow; r <= maxRow; r += 1) {
    const vals: string[] = [];
    for (let c = minCol; c <= maxCol; c += 1) {
      const ref = formatCellRef(c, r);
      const cell = sheet.cells[ref];
      const ev = evaluated?.[ref];
      if (cell?.formula) {
        vals.push(`${cell.formula} => ${ev?.error ?? ev?.value ?? ""}`);
      } else {
        vals.push(String(ev?.error ?? ev?.value ?? cell?.raw ?? ""));
      }
    }
    lines.push(vals.join("\t"));
  }
  return lines.join("\n");
}
