import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  applyBoardPatches,
  boardToCsv,
  boardToMarkdownTable,
  computeBoardTimelineRange,
  createBoardFromPreset,
  hasDependencyCycle,
  isBoardItemOverdue,
  isSafeExternalRefUrl,
  summarizeBoardSelection,
} from "../canvas/board-schema.ts";
import type { BoardCanvasContent } from "../canvas/types.ts";

describe("board-schema patches", () => {
  it("applies add, update, move, reorder, setView, and delete with dependency cleanup", () => {
    const base: BoardCanvasContent = {
      kind: "board",
      view: "kanban",
      columns: [
        { id: "todo", title: "To Do" },
        { id: "doing", title: "Doing" },
        { id: "done", title: "Done" },
      ],
      items: [],
    };

    const next = applyBoardPatches(base, [
      { op: "addItem", item: { id: "a", columnId: "todo", title: "Alpha" } },
      {
        op: "addItem",
        item: { id: "b", columnId: "todo", title: "Beta", dependencies: ["a"] },
      },
      { op: "updateItem", itemId: "b", patch: { owner: "Sam", priority: "high" } },
      { op: "moveItem", itemId: "a", toColumnId: "doing", toIndex: 0 },
      { op: "reorderColumns", columnIds: ["doing", "todo", "done"] },
      { op: "setView", view: "table" },
    ]);

    assert.equal(next.view, "table");
    assert.deepEqual(
      next.columns.map((c) => c.id),
      ["doing", "todo", "done"],
    );
    assert.equal(next.items.find((i) => i.id === "a")?.columnId, "doing");
    assert.equal(next.items.find((i) => i.id === "b")?.owner, "Sam");

    const afterDelete = applyBoardPatches(next, [{ op: "deleteItem", itemId: "a" }]);
    assert.equal(afterDelete.items.length, 1);
    assert.equal(afterDelete.items[0]?.dependencies, undefined);
  });

  it("drops unsafe externalRef URLs", () => {
    const base: BoardCanvasContent = {
      kind: "board",
      view: "kanban",
      columns: [{ id: "todo", title: "To Do" }],
      items: [],
    };
    const next = applyBoardPatches(base, [
      {
        op: "addItem",
        item: {
          id: "x",
          columnId: "todo",
          title: "Unsafe Link",
          externalRef: { provider: "linear", id: "ENG-1", url: "javascript:alert(1)" },
        },
      },
      {
        op: "addItem",
        item: {
          id: "y",
          columnId: "todo",
          title: "Safe Link",
          externalRef: { provider: "linear", id: "ENG-2", url: "https://linear.app/team/issue/ENG-2" },
        },
      },
    ]);
    assert.equal(next.items[0]?.externalRef, undefined);
    assert.equal(next.items[1]?.externalRef?.id, "ENG-2");
    assert.equal(isSafeExternalRefUrl("http://insecure.example"), false);
    assert.equal(isSafeExternalRefUrl("https://linear.app/x"), true);
  });
});

describe("dependency cycle guard", () => {
  it("allows valid DAGs and rejects self, direct, and transitive cycles", () => {
    assert.equal(
      hasDependencyCycle([
        { id: "1", columnId: "c", title: "1" },
        { id: "2", columnId: "c", title: "2", dependencies: ["1"] },
        { id: "3", columnId: "c", title: "3", dependencies: ["1", "2"] },
      ]),
      false,
    );
    assert.equal(
      hasDependencyCycle([
        { id: "1", columnId: "c", title: "1", dependencies: ["1"] },
      ]),
      true,
    );
    assert.equal(
      hasDependencyCycle([
        { id: "1", columnId: "c", title: "1", dependencies: ["2"] },
        { id: "2", columnId: "c", title: "2", dependencies: ["1"] },
      ]),
      true,
    );
    assert.equal(
      hasDependencyCycle([
        { id: "1", columnId: "c", title: "1", dependencies: ["3"] },
        { id: "2", columnId: "c", title: "2", dependencies: ["1"] },
        { id: "3", columnId: "c", title: "3", dependencies: ["2"] },
      ]),
      true,
    );

    assert.throws(() =>
      applyBoardPatches(
        {
          kind: "board",
          view: "kanban",
          columns: [{ id: "c", title: "Col" }],
          items: [
            { id: "1", columnId: "c", title: "One" },
            { id: "2", columnId: "c", title: "Two", dependencies: ["1"] },
          ],
        },
        [{ op: "updateItem", itemId: "1", patch: { dependencies: ["2"] } }],
      ),
    );
  });
});

describe("presets, timeline, and exports", () => {
  it("creates valid starter presets and computes timeline range", () => {
    const fixed = new Date("2026-06-01T00:00:00Z");
    const risk = createBoardFromPreset("risk-register", fixed);
    assert.equal(risk.columns.length, 4);
    assert.ok(risk.items.some((i) => i.riskLevel === "high"));

    const wbs = createBoardFromPreset("wbs-milestones", fixed);
    assert.equal(wbs.view, "timeline");
    assert.equal(hasDependencyCycle(wbs.items), false);
    const range = computeBoardTimelineRange(wbs.items);
    assert.equal(range.entries.length, 4);
    assert.ok(range.totalDays > 10);

    assert.equal(
      isBoardItemOverdue(
        { id: "o", columnId: "active", title: "Late", dueDate: "2026-05-01" },
        "2026-06-01",
      ),
      true,
    );
    assert.equal(
      isBoardItemOverdue(
        { id: "d", columnId: "done", title: "Done", dueDate: "2026-05-01" },
        "2026-06-01",
        new Set(["done"]),
      ),
      false,
    );
  });

  it("exports CSV and Markdown tables with proper escaping", () => {
    const board: BoardCanvasContent = {
      kind: "board",
      view: "table",
      columns: [{ id: "open", title: "Open" }],
      items: [
        {
          id: "1",
          columnId: "open",
          title: 'Fix "API" | quota',
          owner: "Alex, Jr.",
          priority: "high",
          riskLevel: "medium",
          dueDate: "2026-07-01",
        },
      ],
    };

    const csv = boardToCsv(board);
    assert.match(csv, /"Fix ""API"" \| quota"/);
    assert.match(csv, /"Alex, Jr\."/);

    const md = boardToMarkdownTable(board);
    assert.match(md, /Fix "API" \\\| quota/);

    const selection = summarizeBoardSelection(board, "1");
    assert.match(selection.summary ?? "", /Fix "API"/);
  });
});
