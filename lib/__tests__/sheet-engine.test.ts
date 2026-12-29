import assert from "node:assert/strict";
import test, { describe } from "node:test";
import {
  applySheetPatches,
  columnIndexToLetters,
  evaluateWorkbook,
  expandRange,
  extractMarkdownTableToSheet,
  formatCellRef,
  hasMarkdownTable,
  lettersToColumnIndex,
  parseCellRef,
  parseCsvToSheet,
  sheetToCsv,
} from "../canvas/sheet-engine.ts";
import type { SheetCanvasContent } from "../canvas/types.ts";

describe("lib/canvas/sheet-engine", () => {
  test("converts column indices, cell refs, and expands ranges with bounds guard", () => {
    assert.equal(columnIndexToLetters(0), "A");
    assert.equal(columnIndexToLetters(25), "Z");
    assert.equal(columnIndexToLetters(26), "AA");
    assert.equal(lettersToColumnIndex("AA"), 26);
    assert.deepEqual(parseCellRef("b12"), { col: 1, row: 11 });
    assert.equal(parseCellRef("bad"), null);
    assert.equal(formatCellRef(2, 4), "C5");

    assert.deepEqual(expandRange("B2:A1"), ["A1", "B1", "A2", "B2"]);
    assert.equal(expandRange("A1:Z100", 50).length, 50);
  });

  test("evaluates formulas across sheets and reports Excel errors", () => {
    const workbook: SheetCanvasContent = {
      kind: "sheet",
      sheets: [
        {
          id: "s1",
          name: "Summary",
          columns: [
            { key: "A", format: "text" },
            { key: "B", format: "number" },
          ],
          cells: {
            A1: { raw: "Item" },
            B1: { raw: "Cost" },
            A2: { raw: "Alpha" },
            B2: { raw: "10" },
            A3: { raw: "Beta" },
            B3: { raw: "25" },
            B4: { raw: "=SUM(B2:B3)", formula: "=SUM(B2:B3)" },
            B5: { raw: '=IF(B4>20,"High","Low")', formula: '=IF(B4>20,"High","Low")' },
            B6: { raw: "='Rates'!A1*2", formula: "='Rates'!A1*2" },
            B7: { raw: "=1/0", formula: "=1/0" },
            B8: { raw: "=AVERAGE(B2:B3)", formula: "=AVERAGE(B2:B3)" },
            B9: { raw: '=VLOOKUP("Beta",A2:B3,2,FALSE)', formula: '=VLOOKUP("Beta",A2:B3,2,FALSE)' },
            B10: { raw: "=NPV(0.1,B2:B3)", formula: "=NPV(0.1,B2:B3)" },
            B11: { raw: "=IFERROR(1/0,0)", formula: "=IFERROR(1/0,0)" },
            B12: { raw: "=NOPE(1)", formula: "=NOPE(1)" },
            C1: { raw: "=C2", formula: "=C2" },
            C2: { raw: "=C1", formula: "=C1" },
          },
        },
        {
          id: "s2",
          name: "Rates",
          columns: [{ key: "A", format: "number" }],
          cells: { A1: { raw: "7" } },
        },
      ],
    };

    const evalRes = evaluateWorkbook(workbook);
    assert.equal(evalRes.s1?.B4?.value, 35);
    assert.equal(evalRes.s1?.B5?.value, "High");
    assert.equal(evalRes.s1?.B6?.value, 14);
    assert.equal(evalRes.s1?.B7?.error, "#DIV/0!");
    assert.equal(evalRes.s1?.B8?.value, 17.5);
    assert.equal(evalRes.s1?.B9?.value, 25);
    assert.ok(
      typeof evalRes.s1?.B10?.value === "number" &&
        Math.abs(evalRes.s1.B10.value - (10 / 1.1 + 25 / 1.21)) < 1e-6,
    );
    assert.equal(evalRes.s1?.B11?.value, 0);
    assert.equal(evalRes.s1?.B12?.error, "#NAME?");
    assert.equal(evalRes.s1?.C1?.error, "#REF!");
    assert.equal(evalRes.s1?.C2?.error, "#REF!");
  });

  test("applies structured sheet patches cleanly", () => {
    const base: SheetCanvasContent = {
      kind: "sheet",
      sheets: [
        {
          id: "s1",
          name: "Sheet 1",
          columns: [{ key: "A", width: 120, format: "text" }],
          cells: { A1: { raw: "Old" } },
        },
      ],
    };

    const patched = applySheetPatches(base, [
      {
        op: "setCells",
        sheetId: "s1",
        cells: {
          A1: null,
          B2: { raw: "=10+5" },
        },
      },
      { op: "setColumnFormat", sheetId: "s1", colKey: "B", format: "currency", width: 180 },
      { op: "addSheet", id: "s2", name: "Assumptions" },
      { op: "renameSheet", sheetId: "s2", name: "Inputs" },
    ]);

    assert.equal(patched.sheets[0]?.cells.A1, undefined);
    assert.equal(patched.sheets[0]?.cells.B2?.formula, "=10+5");
    assert.equal(
      patched.sheets[0]?.columns.find((c) => c.key === "B")?.format,
      "currency",
    );
    assert.equal(patched.sheets.length, 2);
    assert.equal(patched.sheets[1]?.name, "Inputs");

    const afterDelete = applySheetPatches(patched, [
      { op: "deleteSheet", sheetId: "s2" },
      { op: "deleteSheet", sheetId: "s1" },
    ]);
    assert.equal(afterDelete.sheets.length, 1);
  });

  test("round-trips CSV with quotes and extracts Markdown tables", () => {
    const sheet = parseCsvToSheet('Name,Note\n"Acme, Inc.",42', "Leads");
    assert.equal(sheet.cells.A2?.raw, "Acme, Inc.");
    assert.equal(sheet.cells.B2?.raw, "42");
    const csv = sheetToCsv(sheet);
    assert.ok(csv.includes('"Acme, Inc."'));

    const md = "Intro text\n\n| Metric | Value |\n| --- | --- |\n| ARR | 120000 |\n";
    assert.equal(hasMarkdownTable(md), true);
    assert.equal(hasMarkdownTable("No table here."), false);
    const extracted = extractMarkdownTableToSheet(md, "Metrics");
    assert.ok(extracted);
    assert.equal(extracted.cells.A1?.raw, "Metric");
    assert.equal(extracted.cells.B2?.raw, "120000");
  });
});
