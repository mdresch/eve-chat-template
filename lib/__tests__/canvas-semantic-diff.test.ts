import assert from "node:assert/strict";
import test from "node:test";
import {
  computeDocumentSemanticDiff,
  computeSheetSemanticDiff,
  isSemanticDiffImplementedKind,
} from "../canvas/semantic-diff.ts";
import type { DocumentCanvasContent, SheetCanvasContent } from "../canvas/types.ts";

test("isSemanticDiffImplementedKind gates Phase 1 diff scope to document and sheet", () => {
  assert.equal(isSemanticDiffImplementedKind("document"), true);
  assert.equal(isSemanticDiffImplementedKind("sheet"), true);
  assert.equal(isSemanticDiffImplementedKind("slides"), false);
  assert.equal(isSemanticDiffImplementedKind("board"), false);
  assert.equal(isSemanticDiffImplementedKind("media"), false);
  assert.equal(isSemanticDiffImplementedKind("browser"), false);
});

test("computeDocumentSemanticDiff uses ProseMirror tiptapJson blocks and inline word spans", () => {
  const prev: DocumentCanvasContent = {
    kind: "document",
    markdown: "# Plan\n\nShip v1 in May.",
    schemaVersion: 2,
    tiptapJson: {
      type: "doc",
      content: [
        { type: "heading", attrs: { level: 1 }, content: [{ type: "text", text: "Plan" }] },
        { type: "paragraph", content: [{ type: "text", text: "Ship v1 in May." }] },
      ],
    },
  };
  const next: DocumentCanvasContent = {
    kind: "document",
    markdown: "# Plan\n\nShip v2 in June.\n\n- Add citations",
    schemaVersion: 2,
    tiptapJson: {
      type: "doc",
      content: [
        { type: "heading", attrs: { level: 1 }, content: [{ type: "text", text: "Plan" }] },
        { type: "paragraph", content: [{ type: "text", text: "Ship v2 in June." }] },
        {
          type: "bulletList",
          content: [
            {
              type: "listItem",
              content: [{ type: "paragraph", content: [{ type: "text", text: "Add citations" }] }],
            },
          ],
        },
      ],
    },
  };

  const diff = computeDocumentSemanticDiff(prev, next);
  assert.equal(diff.mode, "prosemirror");
  assert.equal(diff.blocksModified, 1);
  assert.equal(diff.blocksAdded, 1);
  assert.equal(diff.blocksRemoved, 0);
  const mod = diff.blocks.find((b) => b.kind === "modified");
  assert.ok(mod?.spans);
  assert.ok(mod.spans.some((s) => s.kind === "deleted" && s.text.includes("v1")));
  assert.ok(mod.spans.some((s) => s.kind === "inserted" && s.text.includes("v2")));
  assert.equal(diff.blocks.find((b) => b.kind === "added")?.blockType, "listItem");
});

test("computeDocumentSemanticDiff falls back to markdown blocks when tiptapJson is absent", () => {
  const prev: DocumentCanvasContent = {
    kind: "document",
    markdown: "# Brief\n\nInitial overview paragraph.\n\n- Item A",
  };
  const next: DocumentCanvasContent = {
    kind: "document",
    markdown: "# Brief\n\nUpdated overview paragraph.\n\n- Item A",
  };

  const diff = computeDocumentSemanticDiff(prev, next);
  assert.equal(diff.mode, "markdown-blocks");
  assert.equal(diff.blocksModified, 1);
  assert.equal(diff.blocksAdded, 0);
  assert.equal(diff.blocksRemoved, 0);
  assert.equal(diff.wordsAdded, 1);
  assert.equal(diff.wordsRemoved, 1);
});

test("computeSheetSemanticDiff distinguishes formula, value, both, format, and tolerance diffs", () => {
  const prev: SheetCanvasContent = {
    kind: "sheet",
    sheets: [
      {
        id: "s1",
        name: "Budget",
        columns: [{ key: "A" }, { key: "B" }],
        cells: {
          A1: { raw: "Item" },
          B1: { raw: "Amount" },
          A2: { raw: "Cloud" },
          B2: { raw: "100" },
          A3: { raw: "Compute" },
          B3: { raw: "=B2*2", formula: "=B2*2" },
          A4: { raw: "Rounding" },
          B4: { raw: "10.0000001" },
          A5: { raw: "Styled" },
          B5: { raw: "Fixed" },
        },
      },
    ],
  };

  const next: SheetCanvasContent = {
    kind: "sheet",
    sheets: [
      {
        id: "s1",
        name: "Budget",
        columns: [{ key: "A" }, { key: "B" }],
        cells: {
          A1: { raw: "Item" },
          B1: { raw: "Amount" },
          A2: { raw: "Cloud" },
          B2: { raw: "120" }, // value changed -> also updates B3 evaluated value
          A3: { raw: "Compute" },
          B3: { raw: "=B2+80", formula: "=B2+80" }, // formula changed, evaluated stays 200
          A4: { raw: "Rounding" },
          B4: { raw: "10.0000002" }, // delta = 1e-7 <= 1e-6 -> withinTolerance
          A5: { raw: "Styled" },
          B5: { raw: "Fixed", style: { bold: true } }, // format only
        },
      },
    ],
  };

  const diff = computeSheetSemanticDiff(prev, next, { numericTolerance: 1e-6 });
  const byRef = new Map(diff.changedCells.map((c) => [c.ref, c]));

  assert.equal(byRef.get("B2")?.changeKind, "value");
  assert.equal(byRef.get("B2")?.numericDelta, 20);
  assert.equal(byRef.get("B2")?.withinTolerance, false);

  assert.equal(byRef.get("B3")?.changeKind, "formula");
  assert.equal(byRef.get("B3")?.beforeFormula, "=B2*2");
  assert.equal(byRef.get("B3")?.afterFormula, "=B2+80");
  assert.equal(byRef.get("B3")?.beforeEvaluated, "200");
  assert.equal(byRef.get("B3")?.afterEvaluated, "200");

  assert.equal(byRef.get("B4")?.changeKind, "value");
  assert.equal(byRef.get("B4")?.withinTolerance, true);
  assert.equal(diff.toleranceFilteredCount, 1);

  assert.equal(byRef.get("B5")?.changeKind, "format");
});

test("computeSheetSemanticDiff detects column renames only when >=80% of matched rows match", () => {
  const prev: SheetCanvasContent = {
    kind: "sheet",
    sheets: [
      {
        id: "s1",
        name: "Sales",
        columns: [{ key: "A" }, { key: "B" }],
        cells: {
          A1: { raw: "Rev" },
          A2: { raw: "10" },
          A3: { raw: "20" },
          A4: { raw: "30" },
          A5: { raw: "40" },
          A6: { raw: "50" },
          B1: { raw: "Owner" },
          B2: { raw: "Alice" },
          B3: { raw: "Bob" },
          B4: { raw: "Carol" },
          B5: { raw: "Dan" },
        },
      },
    ],
  };
  const next: SheetCanvasContent = {
    kind: "sheet",
    sheets: [
      {
        id: "s1",
        name: "Sales",
        columns: [{ key: "A" }, { key: "B" }],
        cells: {
          A1: { raw: "Revenue" },
          A2: { raw: "10" },
          A3: { raw: "20" },
          A4: { raw: "30" },
          A5: { raw: "40" },
          A6: { raw: "99" }, // 4/5 = 80% match -> rename detected
          B1: { raw: "Region" },
          B2: { raw: "US" },
          B3: { raw: "EU" },
          B4: { raw: "Carol" },
          B5: { raw: "APAC" }, // 1/4 = 25% match -> NOT a rename
        },
      },
    ],
  };

  const diff = computeSheetSemanticDiff(prev, next);
  assert.equal(diff.renamedColumns.length, 1);
  assert.equal(diff.renamedColumns[0]?.colKey, "A");
  assert.equal(diff.renamedColumns[0]?.beforeHeader, "Rev");
  assert.equal(diff.renamedColumns[0]?.afterHeader, "Revenue");
  assert.equal(diff.renamedColumns[0]?.matchRatio, 0.8);
});
