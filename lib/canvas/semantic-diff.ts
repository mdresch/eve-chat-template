import { evaluateWorkbook } from "./sheet-engine.ts";
import type {
  DocumentCanvasContent,
  SheetCanvasContent,
  SheetCellData,
  WorkspaceArtifactKind,
} from "./types.ts";

export function isSemanticDiffImplementedKind(
  kind: WorkspaceArtifactKind,
): kind is "document" | "sheet" {
  return kind === "document" || kind === "sheet";
}

export type DocumentBlockType =
  | "heading"
  | "paragraph"
  | "listItem"
  | "taskItem"
  | "blockquote"
  | "codeBlock"
  | "table"
  | "horizontalRule";

export type DocumentSemanticBlock = {
  readonly type: DocumentBlockType;
  readonly level?: number;
  readonly text: string;
};

export type InlineTextSpan = {
  readonly kind: "unchanged" | "inserted" | "deleted";
  readonly text: string;
};

export type DocumentBlockDiffEntry = {
  readonly kind: "unchanged" | "added" | "removed" | "modified";
  readonly blockType: DocumentBlockType;
  readonly level?: number;
  readonly beforeText?: string;
  readonly afterText?: string;
  readonly spans?: readonly InlineTextSpan[];
};

export type DocumentSemanticDiffResult = {
  readonly kind: "document";
  readonly mode: "prosemirror" | "markdown-blocks";
  readonly blocksAdded: number;
  readonly blocksRemoved: number;
  readonly blocksModified: number;
  readonly wordsAdded: number;
  readonly wordsRemoved: number;
  readonly summary: string;
  readonly blocks: readonly DocumentBlockDiffEntry[];
};

export type SheetCellChangeKind =
  | "added"
  | "removed"
  | "formula"
  | "value"
  | "both"
  | "format";

export type SheetSemanticCellDiffEntry = {
  readonly sheetId: string;
  readonly sheetName: string;
  readonly ref: string;
  readonly changeKind: SheetCellChangeKind;
  readonly beforeRaw: string;
  readonly afterRaw: string;
  readonly beforeFormula: string | null;
  readonly afterFormula: string | null;
  readonly beforeEvaluated: string;
  readonly afterEvaluated: string;
  readonly numericDelta: number | null;
  readonly withinTolerance: boolean;
};

export type SheetColumnRenameEntry = {
  readonly sheetId: string;
  readonly sheetName: string;
  readonly colKey: string;
  readonly beforeHeader: string;
  readonly afterHeader: string;
  readonly matchRatio: number;
  readonly comparedRows: number;
};

export type SheetSemanticDiffResult = {
  readonly kind: "sheet";
  readonly numericTolerance: number;
  readonly addedSheets: readonly string[];
  readonly removedSheets: readonly string[];
  readonly renamedColumns: readonly SheetColumnRenameEntry[];
  readonly changedCells: readonly SheetSemanticCellDiffEntry[];
  readonly toleranceFilteredCount: number;
  readonly summary: string;
};

type JsonNode = {
  readonly type?: unknown;
  readonly text?: unknown;
  readonly attrs?: Readonly<Record<string, unknown>>;
  readonly content?: readonly unknown[];
};

function asJsonNode(value: unknown): JsonNode | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }
  return value as JsonNode;
}

function extractInlineNodeText(node: unknown): string {
  const n = asJsonNode(node);
  if (!n) return "";
  if (typeof n.text === "string") return n.text;
  if (n.type === "hardBreak") return "\n";
  if (!Array.isArray(n.content)) return "";
  return n.content.map(extractInlineNodeText).join("");
}

function collectProseMirrorBlocks(
  node: unknown,
  out: DocumentSemanticBlock[],
): void {
  const n = asJsonNode(node);
  if (!n) return;
  const type = typeof n.type === "string" ? n.type : "";

  switch (type) {
    case "doc":
      if (Array.isArray(n.content)) {
        for (const child of n.content) {
          collectProseMirrorBlocks(child, out);
        }
      }
      return;
    case "heading": {
      const level =
        typeof n.attrs?.level === "number" && Number.isFinite(n.attrs.level)
          ? n.attrs.level
          : 1;
      const text = extractInlineNodeText(n).trim();
      out.push({ type: "heading", level, text });
      return;
    }
    case "paragraph": {
      const text = extractInlineNodeText(n).trim();
      if (text) {
        out.push({ type: "paragraph", text });
      }
      return;
    }
    case "codeBlock": {
      const text = extractInlineNodeText(n).replace(/\n$/, "");
      out.push({ type: "codeBlock", text });
      return;
    }
    case "blockquote": {
      const text = Array.isArray(n.content)
        ? n.content
            .map((child) => extractInlineNodeText(child).trim())
            .filter(Boolean)
            .join("\n")
        : "";
      if (text) {
        out.push({ type: "blockquote", text });
      }
      return;
    }
    case "bulletList":
    case "orderedList":
      if (Array.isArray(n.content)) {
        for (const item of n.content) {
          const itemNode = asJsonNode(item);
          if (!itemNode) continue;
          const parts: string[] = [];
          if (Array.isArray(itemNode.content)) {
            for (const sub of itemNode.content) {
              const subNode = asJsonNode(sub);
              if (
                subNode?.type === "bulletList" ||
                subNode?.type === "orderedList" ||
                subNode?.type === "taskList"
              ) {
                if (parts.length > 0) {
                  out.push({ type: "listItem", text: parts.join(" ").trim() });
                  parts.length = 0;
                }
                collectProseMirrorBlocks(subNode, out);
              } else {
                const subText = extractInlineNodeText(sub).trim();
                if (subText) parts.push(subText);
              }
            }
          }
          if (parts.length > 0) {
            out.push({ type: "listItem", text: parts.join(" ").trim() });
          }
        }
      }
      return;
    case "taskList":
      if (Array.isArray(n.content)) {
        for (const item of n.content) {
          const itemNode = asJsonNode(item);
          if (!itemNode) continue;
          const checked = Boolean(itemNode.attrs?.checked);
          const text = extractInlineNodeText(itemNode).trim();
          out.push({
            type: "taskItem",
            text: `${checked ? "[x]" : "[ ]"} ${text}`.trim(),
          });
        }
      }
      return;
    case "table": {
      const rows: string[] = [];
      if (Array.isArray(n.content)) {
        for (const row of n.content) {
          const rowNode = asJsonNode(row);
          if (!rowNode || !Array.isArray(rowNode.content)) continue;
          const cells = rowNode.content.map((cell) =>
            extractInlineNodeText(cell).replace(/\s+/g, " ").trim(),
          );
          rows.push(`| ${cells.join(" | ")} |`);
        }
      }
      if (rows.length > 0) {
        out.push({ type: "table", text: rows.join("\n") });
      }
      return;
    }
    case "horizontalRule":
      out.push({ type: "horizontalRule", text: "---" });
      return;
    default:
      if (Array.isArray(n.content)) {
        for (const child of n.content) {
          collectProseMirrorBlocks(child, out);
        }
      }
  }
}

export function extractMarkdownBlocks(markdown: string): DocumentSemanticBlock[] {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const blocks: DocumentSemanticBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i]!;
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    if (trimmed.startsWith("```")) {
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i]!.trim().startsWith("```")) {
        codeLines.push(lines[i]!);
        i += 1;
      }
      if (i < lines.length) i += 1;
      blocks.push({ type: "codeBlock", text: codeLines.join("\n") });
      continue;
    }

    if (/^(?:---+|\*\*\*+|___+)$/.test(trimmed)) {
      blocks.push({ type: "horizontalRule", text: "---" });
      i += 1;
      continue;
    }

    const headingMatch = trimmed.match(/^(#{1,6})\s+(.*)$/);
    if (headingMatch) {
      blocks.push({
        type: "heading",
        level: headingMatch[1]!.length,
        text: headingMatch[2]!.trim(),
      });
      i += 1;
      continue;
    }

    if (trimmed.startsWith("|")) {
      const tableLines: string[] = [];
      while (i < lines.length && lines[i]!.trim().startsWith("|")) {
        tableLines.push(lines[i]!.trim());
        i += 1;
      }
      blocks.push({ type: "table", text: tableLines.join("\n") });
      continue;
    }

    if (trimmed.startsWith(">")) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i]!.trim().startsWith(">")) {
        quoteLines.push(lines[i]!.trim().replace(/^>\s?/, ""));
        i += 1;
      }
      blocks.push({ type: "blockquote", text: quoteLines.join("\n").trim() });
      continue;
    }

    const taskMatch = trimmed.match(/^[-*+]\s+\[([ xX])\]\s+(.*)$/);
    if (taskMatch) {
      const checked = taskMatch[1]!.toLowerCase() === "x";
      blocks.push({
        type: "taskItem",
        text: `${checked ? "[x]" : "[ ]"} ${taskMatch[2]!.trim()}`,
      });
      i += 1;
      continue;
    }

    const listMatch = trimmed.match(/^(?:[-*+]|\d+\.)\s+(.*)$/);
    if (listMatch) {
      blocks.push({ type: "listItem", text: listMatch[1]!.trim() });
      i += 1;
      continue;
    }

    const paraLines: string[] = [];
    while (i < lines.length) {
      const cur = lines[i]!.trim();
      if (
        !cur ||
        cur.startsWith("```") ||
        cur.startsWith("#") ||
        cur.startsWith("|") ||
        cur.startsWith(">") ||
        /^(?:---+|\*\*\*+|___+)$/.test(cur) ||
        /^(?:[-*+]|\d+\.)\s+/.test(cur)
      ) {
        break;
      }
      paraLines.push(cur);
      i += 1;
    }
    blocks.push({ type: "paragraph", text: paraLines.join(" ") });
  }

  return blocks;
}

function tokenizeWords(text: string): string[] {
  return text.match(/\S+|\s+/g) ?? [];
}

function countNonWhitespaceWords(text: string): number {
  const matches = text.match(/\S+/g);
  return matches ? matches.length : 0;
}

function computeLcsOps<T>(
  left: readonly T[],
  right: readonly T[],
  equals: (a: T, b: T) => boolean,
): Array<{ kind: "equal" | "remove" | "add"; leftIdx?: number; rightIdx?: number }> {
  const m = left.length;
  const n = right.length;
  if (m * n > 90_000) {
    // Fallback for unusually large inputs to keep diff computation bounded.
    const ops: Array<{
      kind: "equal" | "remove" | "add";
      leftIdx?: number;
      rightIdx?: number;
    }> = [];
    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (equals(left[i]!, right[j]!)) {
        ops.push({ kind: "equal", leftIdx: i, rightIdx: j });
        i += 1;
        j += 1;
      } else {
        ops.push({ kind: "remove", leftIdx: i });
        ops.push({ kind: "add", rightIdx: j });
        i += 1;
        j += 1;
      }
    }
    while (i < m) ops.push({ kind: "remove", leftIdx: i++ });
    while (j < n) ops.push({ kind: "add", rightIdx: j++ });
    return ops;
  }

  const dp: Uint16Array[] = Array.from(
    { length: m + 1 },
    () => new Uint16Array(n + 1),
  );
  for (let i = m - 1; i >= 0; i -= 1) {
    const row = dp[i]!;
    const nextRow = dp[i + 1]!;
    for (let j = n - 1; j >= 0; j -= 1) {
      if (equals(left[i]!, right[j]!)) {
        row[j] = (nextRow[j + 1] ?? 0) + 1;
      } else {
        row[j] = Math.max(nextRow[j] ?? 0, row[j + 1] ?? 0);
      }
    }
  }

  const ops: Array<{
    kind: "equal" | "remove" | "add";
    leftIdx?: number;
    rightIdx?: number;
  }> = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (equals(left[i]!, right[j]!)) {
      ops.push({ kind: "equal", leftIdx: i, rightIdx: j });
      i += 1;
      j += 1;
    } else if ((dp[i + 1]?.[j] ?? 0) >= (dp[i]?.[j + 1] ?? 0)) {
      ops.push({ kind: "remove", leftIdx: i });
      i += 1;
    } else {
      ops.push({ kind: "add", rightIdx: j });
      j += 1;
    }
  }
  while (i < m) ops.push({ kind: "remove", leftIdx: i++ });
  while (j < n) ops.push({ kind: "add", rightIdx: j++ });
  return ops;
}

export function computeInlineWordSpans(
  before: string,
  after: string,
): InlineTextSpan[] {
  const left = tokenizeWords(before);
  const right = tokenizeWords(after);
  const ops = computeLcsOps(left, right, (a, b) => a === b);
  const merged: InlineTextSpan[] = [];

  for (const op of ops) {
    const kind: InlineTextSpan["kind"] =
      op.kind === "equal"
        ? "unchanged"
        : op.kind === "add"
          ? "inserted"
          : "deleted";
    const text = op.kind === "add" ? right[op.rightIdx!]! : left[op.leftIdx!]!;
    const prev = merged[merged.length - 1];
    if (prev && prev.kind === kind) {
      merged[merged.length - 1] = { kind, text: prev.text + text };
    } else {
      merged.push({ kind, text });
    }
  }

  return merged;
}

function blockEquals(a: DocumentSemanticBlock, b: DocumentSemanticBlock): boolean {
  return a.type === b.type && a.level === b.level && a.text === b.text;
}

function pluralize(count: number, singular: string, plural = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

export function computeDocumentSemanticDiff(
  previous: DocumentCanvasContent,
  next: DocumentCanvasContent,
): DocumentSemanticDiffResult {
  const bothHaveTiptap =
    Boolean(previous.tiptapJson && typeof previous.tiptapJson === "object") &&
    Boolean(next.tiptapJson && typeof next.tiptapJson === "object");

  let mode: DocumentSemanticDiffResult["mode"] = "markdown-blocks";
  let prevBlocks: DocumentSemanticBlock[];
  let nextBlocks: DocumentSemanticBlock[];

  if (bothHaveTiptap) {
    mode = "prosemirror";
    prevBlocks = [];
    nextBlocks = [];
    collectProseMirrorBlocks(previous.tiptapJson, prevBlocks);
    collectProseMirrorBlocks(next.tiptapJson, nextBlocks);
  } else {
    prevBlocks = extractMarkdownBlocks(previous.markdown);
    nextBlocks = extractMarkdownBlocks(next.markdown);
  }

  const rawOps = computeLcsOps(prevBlocks, nextBlocks, blockEquals);
  const entries: DocumentBlockDiffEntry[] = [];
  let blocksAdded = 0;
  let blocksRemoved = 0;
  let blocksModified = 0;
  let wordsAdded = 0;
  let wordsRemoved = 0;

  let idx = 0;
  while (idx < rawOps.length) {
    const op = rawOps[idx]!;
    if (op.kind === "equal") {
      const b = nextBlocks[op.rightIdx!]!;
      entries.push({
        kind: "unchanged",
        blockType: b.type,
        ...(b.level !== undefined ? { level: b.level } : {}),
        afterText: b.text,
      });
      idx += 1;
      continue;
    }

    // Group adjacent remove/add runs so matching block types become "modified"
    // with inline word-level spans.
    const removedRun: DocumentSemanticBlock[] = [];
    const addedRun: DocumentSemanticBlock[] = [];
    while (idx < rawOps.length && rawOps[idx]!.kind !== "equal") {
      const runOp = rawOps[idx]!;
      if (runOp.kind === "remove") {
        removedRun.push(prevBlocks[runOp.leftIdx!]!);
      } else {
        addedRun.push(nextBlocks[runOp.rightIdx!]!);
      }
      idx += 1;
    }

    const pairCount = Math.min(removedRun.length, addedRun.length);
    for (let k = 0; k < pairCount; k += 1) {
      const beforeBlock = removedRun[k]!;
      const afterBlock = addedRun[k]!;
      if (beforeBlock.type === afterBlock.type) {
        const spans = computeInlineWordSpans(beforeBlock.text, afterBlock.text);
        for (const span of spans) {
          if (span.kind === "inserted") {
            wordsAdded += countNonWhitespaceWords(span.text);
          } else if (span.kind === "deleted") {
            wordsRemoved += countNonWhitespaceWords(span.text);
          }
        }
        blocksModified += 1;
        entries.push({
          kind: "modified",
          blockType: afterBlock.type,
          ...(afterBlock.level !== undefined ? { level: afterBlock.level } : {}),
          beforeText: beforeBlock.text,
          afterText: afterBlock.text,
          spans,
        });
      } else {
        blocksRemoved += 1;
        wordsRemoved += countNonWhitespaceWords(beforeBlock.text);
        entries.push({
          kind: "removed",
          blockType: beforeBlock.type,
          ...(beforeBlock.level !== undefined ? { level: beforeBlock.level } : {}),
          beforeText: beforeBlock.text,
        });
        blocksAdded += 1;
        wordsAdded += countNonWhitespaceWords(afterBlock.text);
        entries.push({
          kind: "added",
          blockType: afterBlock.type,
          ...(afterBlock.level !== undefined ? { level: afterBlock.level } : {}),
          afterText: afterBlock.text,
        });
      }
    }

    for (let k = pairCount; k < removedRun.length; k += 1) {
      const b = removedRun[k]!;
      blocksRemoved += 1;
      wordsRemoved += countNonWhitespaceWords(b.text);
      entries.push({
        kind: "removed",
        blockType: b.type,
        ...(b.level !== undefined ? { level: b.level } : {}),
        beforeText: b.text,
      });
    }
    for (let k = pairCount; k < addedRun.length; k += 1) {
      const b = addedRun[k]!;
      blocksAdded += 1;
      wordsAdded += countNonWhitespaceWords(b.text);
      entries.push({
        kind: "added",
        blockType: b.type,
        ...(b.level !== undefined ? { level: b.level } : {}),
        afterText: b.text,
      });
    }
  }

  const parts: string[] = [];
  if (blocksModified > 0) parts.push(`${pluralize(blocksModified, "block")} modified`);
  if (blocksAdded > 0) parts.push(`+${pluralize(blocksAdded, "block")}`);
  if (blocksRemoved > 0) parts.push(`−${pluralize(blocksRemoved, "block")}`);
  if (wordsAdded > 0 || wordsRemoved > 0) {
    parts.push(`(+${wordsAdded} / −${wordsRemoved} words)`);
  }

  return {
    kind: "document",
    mode,
    blocksAdded,
    blocksRemoved,
    blocksModified,
    wordsAdded,
    wordsRemoved,
    summary: parts.length > 0 ? parts.join(", ") : "No semantic changes",
    blocks: entries,
  };
}

function getFormula(cell: SheetCellData | undefined): string | null {
  if (!cell) return null;
  if (cell.formula && cell.formula.trim()) return cell.formula.trim();
  if (cell.raw && cell.raw.trim().startsWith("=")) return cell.raw.trim();
  return null;
}

function formatEvalValue(value: string | number | boolean | null | undefined, error?: string): string {
  if (error) return error;
  if (value === null || value === undefined) return "";
  return String(value);
}

function parseRefColAndRow(ref: string): { col: string; row: number } | null {
  const match = ref.toUpperCase().match(/^([A-Z]+)(\d+)$/);
  if (!match) return null;
  return { col: match[1]!, row: Number(match[2]) };
}

function stylesEqual(
  a: SheetCellData["style"],
  b: SheetCellData["style"],
): boolean {
  return (
    Boolean(a?.bold) === Boolean(b?.bold) &&
    Boolean(a?.italic) === Boolean(b?.italic) &&
    (a?.align ?? "left") === (b?.align ?? "left")
  );
}

function toFiniteNumber(val: string | number | boolean | null | undefined): number | null {
  if (typeof val === "number" && Number.isFinite(val)) return val;
  if (typeof val === "string") {
    const cleaned = val.trim().replace(/,/g, "");
    if (!cleaned) return null;
    const parsed = Number(cleaned);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

export function computeSheetSemanticDiff(
  previous: SheetCanvasContent,
  next: SheetCanvasContent,
  options?: {
    readonly numericTolerance?: number;
    readonly detectColumnRenames?: boolean;
  },
): SheetSemanticDiffResult {
  const numericTolerance = options?.numericTolerance ?? 1e-6;
  const detectColumnRenames = options?.detectColumnRenames ?? true;

  const prevEval = evaluateWorkbook(previous);
  const nextEval = evaluateWorkbook(next);

  const prevSheetsById = new Map(previous.sheets.map((s) => [s.id, s]));
  const nextSheetsById = new Map(next.sheets.map((s) => [s.id, s]));

  const addedSheets: string[] = [];
  const removedSheets: string[] = [];
  const renamedColumns: SheetColumnRenameEntry[] = [];
  const changedCells: SheetSemanticCellDiffEntry[] = [];
  let toleranceFilteredCount = 0;

  for (const nextSheet of next.sheets) {
    const prevSheet = prevSheetsById.get(nextSheet.id);
    const nextSheetEval = nextEval[nextSheet.id] ?? {};

    if (!prevSheet) {
      addedSheets.push(nextSheet.name);
      for (const [ref, cell] of Object.entries(nextSheet.cells)) {
        const evalEntry = nextSheetEval[ref];
        const afterEval = formatEvalValue(evalEntry?.value, evalEntry?.error);
        const afterFormula = getFormula(cell);
        if (cell.raw || afterFormula || afterEval) {
          changedCells.push({
            sheetId: nextSheet.id,
            sheetName: nextSheet.name,
            ref,
            changeKind: "added",
            beforeRaw: "",
            afterRaw: cell.raw,
            beforeFormula: null,
            afterFormula,
            beforeEvaluated: "",
            afterEvaluated: afterEval,
            numericDelta: null,
            withinTolerance: false,
          });
        }
      }
      continue;
    }

    const prevSheetEval = prevEval[prevSheet.id] ?? {};

    // Column rename detection (row 1 header change with >=80% matched non-empty data rows).
    if (detectColumnRenames) {
      const colKeys = new Set<string>();
      for (const ref of Object.keys(prevSheet.cells)) {
        const p = parseRefColAndRow(ref);
        if (p && p.row === 1) colKeys.add(p.col);
      }
      for (const ref of Object.keys(nextSheet.cells)) {
        const p = parseRefColAndRow(ref);
        if (p && p.row === 1) colKeys.add(p.col);
      }

      for (const colKey of colKeys) {
        const headerRef = `${colKey}1`;
        const beforeHeader = prevSheet.cells[headerRef]?.raw?.trim() ?? "";
        const afterHeader = nextSheet.cells[headerRef]?.raw?.trim() ?? "";
        if (!beforeHeader || !afterHeader || beforeHeader === afterHeader) {
          continue;
        }

        const dataRows = new Set<number>();
        for (const ref of Object.keys(prevSheet.cells)) {
          const p = parseRefColAndRow(ref);
          if (p && p.col === colKey && p.row >= 2) dataRows.add(p.row);
        }
        for (const ref of Object.keys(nextSheet.cells)) {
          const p = parseRefColAndRow(ref);
          if (p && p.col === colKey && p.row >= 2) dataRows.add(p.row);
        }

        let comparedRows = 0;
        let unchangedRows = 0;
        for (const rowNum of dataRows) {
          const ref = `${colKey}${rowNum}`;
          const bv = formatEvalValue(
            prevSheetEval[ref]?.value,
            prevSheetEval[ref]?.error,
          ).trim();
          const av = formatEvalValue(
            nextSheetEval[ref]?.value,
            nextSheetEval[ref]?.error,
          ).trim();
          if (!bv && !av) continue;
          comparedRows += 1;
          if (bv === av) unchangedRows += 1;
        }

        if (comparedRows > 0) {
          const matchRatio = unchangedRows / comparedRows;
          if (matchRatio >= 0.8) {
            renamedColumns.push({
              sheetId: nextSheet.id,
              sheetName: nextSheet.name,
              colKey,
              beforeHeader,
              afterHeader,
              matchRatio,
              comparedRows,
            });
          }
        }
      }
    }

    const refs = new Set([
      ...Object.keys(prevSheet.cells),
      ...Object.keys(nextSheet.cells),
    ]);

    for (const ref of refs) {
      const beforeCell = prevSheet.cells[ref];
      const afterCell = nextSheet.cells[ref];
      if (!beforeCell && !afterCell) continue;

      const beforeRaw = beforeCell?.raw ?? "";
      const afterRaw = afterCell?.raw ?? "";
      const beforeFormula = getFormula(beforeCell);
      const afterFormula = getFormula(afterCell);
      const beforeEvalEntry = prevSheetEval[ref];
      const afterEvalEntry = nextSheetEval[ref];
      const beforeEvaluated = formatEvalValue(
        beforeEvalEntry?.value,
        beforeEvalEntry?.error,
      );
      const afterEvaluated = formatEvalValue(
        afterEvalEntry?.value,
        afterEvalEntry?.error,
      );

      const isAdded = !beforeCell || (!beforeRaw && !beforeFormula);
      const isRemoved = !afterCell || (!afterRaw && !afterFormula);

      if (isAdded && isRemoved) continue;

      let changeKind: SheetCellChangeKind | null = null;
      let numericDelta: number | null = null;
      let withinTolerance = false;

      if (isAdded && !isRemoved) {
        changeKind = "added";
      } else if (!isAdded && isRemoved) {
        changeKind = "removed";
      } else {
        const formulaChanged = beforeFormula !== afterFormula;
        const valueChanged =
          beforeEvaluated !== afterEvaluated ||
          (!beforeFormula && !afterFormula && beforeRaw !== afterRaw);
        const styleChanged = !stylesEqual(beforeCell?.style, afterCell?.style);

        if (formulaChanged && valueChanged) {
          changeKind = "both";
        } else if (formulaChanged) {
          changeKind = "formula";
        } else if (valueChanged) {
          changeKind = "value";
        } else if (styleChanged) {
          changeKind = "format";
        }

        if (valueChanged) {
          const bNum = toFiniteNumber(beforeEvalEntry?.value ?? beforeRaw);
          const aNum = toFiniteNumber(afterEvalEntry?.value ?? afterRaw);
          if (bNum !== null && aNum !== null) {
            numericDelta = aNum - bNum;
            if (!formulaChanged && Math.abs(numericDelta) <= numericTolerance) {
              withinTolerance = true;
              toleranceFilteredCount += 1;
            }
          }
        }
      }

      if (changeKind) {
        changedCells.push({
          sheetId: nextSheet.id,
          sheetName: nextSheet.name,
          ref,
          changeKind,
          beforeRaw,
          afterRaw,
          beforeFormula,
          afterFormula,
          beforeEvaluated,
          afterEvaluated,
          numericDelta,
          withinTolerance,
        });
      }
    }
  }

  for (const prevSheet of previous.sheets) {
    if (!nextSheetsById.has(prevSheet.id)) {
      removedSheets.push(prevSheet.name);
    }
  }

  // Sort deterministically by sheet name, row, then column.
  changedCells.sort((a, b) => {
    if (a.sheetName !== b.sheetName) return a.sheetName.localeCompare(b.sheetName);
    const pa = parseRefColAndRow(a.ref);
    const pb = parseRefColAndRow(b.ref);
    if (pa && pb) {
      if (pa.row !== pb.row) return pa.row - pb.row;
      return pa.col.localeCompare(pb.col);
    }
    return a.ref.localeCompare(b.ref);
  });

  const visibleCellChanges = changedCells.filter((c) => !c.withinTolerance).length;
  const parts: string[] = [];
  if (addedSheets.length > 0) parts.push(`+${pluralize(addedSheets.length, "sheet")}`);
  if (removedSheets.length > 0) parts.push(`−${pluralize(removedSheets.length, "sheet")}`);
  if (renamedColumns.length > 0) {
    parts.push(`${pluralize(renamedColumns.length, "column")} renamed`);
  }
  if (visibleCellChanges > 0) {
    parts.push(`${pluralize(visibleCellChanges, "cell")} changed`);
  } else if (toleranceFilteredCount > 0) {
    parts.push(`${pluralize(toleranceFilteredCount, "rounding diff")} within tolerance`);
  }

  return {
    kind: "sheet",
    numericTolerance,
    addedSheets,
    removedSheets,
    renamedColumns,
    changedCells,
    toleranceFilteredCount,
    summary: parts.length > 0 ? parts.join(", ") : "No cell changes",
  };
}
