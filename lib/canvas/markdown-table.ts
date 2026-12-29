import type { SheetColumnDef, SheetCellData, SheetTab } from "./types.ts";

function isSeparatorLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes("|") && !trimmed.includes("-")) {
    return false;
  }
  return /^\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?$/.test(trimmed);
}

function splitMarkdownRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  return trimmed.split("|").map((cell) => cell.replace(/\\\|/g, "|").trim());
}

function colIndexToLetters(col: number): string {
  let n = col + 1;
  let out = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

export function hasMarkdownTable(markdown: string): boolean {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  for (let i = 0; i < lines.length - 1; i += 1) {
    if (lines[i]!.includes("|") && isSeparatorLine(lines[i + 1]!)) {
      return true;
    }
  }
  return false;
}

export function extractMarkdownTableToSheet(
  markdown: string,
  name = "Table 1",
): SheetTab | null {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  let headerIdx = -1;
  for (let i = 0; i < lines.length - 1; i += 1) {
    if (lines[i]!.includes("|") && isSeparatorLine(lines[i + 1]!)) {
      headerIdx = i;
      break;
    }
  }
  if (headerIdx === -1) {
    return null;
  }

  const headers = splitMarkdownRow(lines[headerIdx]!);
  const rows: string[][] = [];
  for (let i = headerIdx + 2; i < lines.length; i += 1) {
    const line = lines[i]!.trim();
    if (!line || !line.includes("|")) {
      break;
    }
    rows.push(splitMarkdownRow(line));
  }

  const colCount = Math.max(
    headers.length,
    ...rows.map((row) => row.length),
    1,
  );
  const columns: SheetColumnDef[] = [];
  for (let c = 0; c < colCount; c += 1) {
    columns.push({
      key: colIndexToLetters(c),
      width: 150,
      format: "text",
    });
  }

  const cells: Record<string, SheetCellData> = {};
  for (let c = 0; c < headers.length; c += 1) {
    const ref = `${colIndexToLetters(c)}1`;
    cells[ref] = {
      raw: headers[c] ?? "",
      style: { bold: true },
    };
  }

  for (let r = 0; r < rows.length; r += 1) {
    const row = rows[r]!;
    for (let c = 0; c < row.length; c += 1) {
      const value = row[c] ?? "";
      if (!value) continue;
      const ref = `${colIndexToLetters(c)}${r + 2}`;
      cells[ref] = value.startsWith("=")
        ? { raw: value, formula: value }
        : { raw: value };
    }
  }

  return {
    id: `sheet-${Date.now()}`,
    name,
    columns,
    cells,
  };
}
