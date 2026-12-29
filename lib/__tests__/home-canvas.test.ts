import assert from "node:assert/strict";
import test, { describe } from "node:test";
import {
  CANVAS_AGENTS,
  CANVAS_STARTER_MODES,
  CANVAS_ZONE_SNIPPETS,
  appendCanvasZoneSnippet,
  applyCanvasPrefill,
  buildCanvasPrompt,
  formatRelativeMemoryTime,
  selectRecentWorkspaceMemory,
} from "../chat/home-canvas.ts";

describe("home canvas helpers", () => {
  test("CANVAS_AGENTS reflects all 6 configured subagents", () => {
    const ids = CANVAS_AGENTS.map((agent) => agent.id).sort();
    assert.deepEqual(ids, [
      "business-case",
      "ideation",
      "management-plans",
      "pmbok-specialist",
      "project-charter",
      "stakeholder-register",
    ]);
  });

  test("buildCanvasPrompt handles none, mode, agent, and combined selections", () => {
    assert.equal(buildCanvasPrompt({ modeId: null, agentId: null }), "");

    const modeOnly = buildCanvasPrompt({
      modeId: "analyze-decision",
      agentId: null,
    });
    assert.equal(modeOnly, CANVAS_STARTER_MODES[0]?.starterPrompt);

    const agentOnly = buildCanvasPrompt({
      modeId: null,
      agentId: "business-case",
    });
    assert.ok(agentOnly.includes("business-case"));

    const combined = buildCanvasPrompt({
      modeId: "explore-path",
      agentId: "ideation",
    });
    assert.ok(combined.startsWith("Delegate to the ideation specialist"));
    assert.ok(combined.includes("focused investigation threads"));
  });

  test("applyCanvasPrefill replaces empty or previous auto-prefill and preserves custom text", () => {
    assert.equal(applyCanvasPrefill("", "", "Mode prompt"), "Mode prompt");
    assert.equal(
      applyCanvasPrefill("   ", "Old prompt", "Mode prompt"),
      "Mode prompt",
    );
    assert.equal(
      applyCanvasPrefill("Old prompt", "Old prompt", "New prompt"),
      "New prompt",
    );
    assert.equal(
      applyCanvasPrefill("My custom idea", "Old prompt", "New prompt: "),
      "New prompt:\n\nMy custom idea",
    );
    assert.equal(
      applyCanvasPrefill("My custom idea", "Old prompt", ""),
      "My custom idea",
    );
    assert.equal(
      applyCanvasPrefill("New prompt:\n\nMy custom idea", "", "New prompt: "),
      "New prompt:\n\nMy custom idea",
    );
  });

  test("appendCanvasZoneSnippet inserts cleanly and avoids trailing duplicates", () => {
    assert.equal(
      appendCanvasZoneSnippet("", "objective"),
      CANVAS_ZONE_SNIPPETS.objective,
    );
    assert.equal(
      appendCanvasZoneSnippet("Compare clouds", "evidence"),
      "Compare clouds\nEvidence: ",
    );
    assert.equal(
      appendCanvasZoneSnippet("Compare clouds\nEvidence: ", "evidence"),
      "Compare clouds\nEvidence: ",
    );
    assert.equal(
      appendCanvasZoneSnippet("Compare clouds\nEvidence:", "evidence"),
      "Compare clouds\nEvidence:",
    );
  });

  test("selectRecentWorkspaceMemory deduplicates, sorts descending, and limits", () => {
    const chats = [
      { id: "c1", updatedAt: "2026-01-01T10:00:00.000Z" },
      { id: "c2", updatedAt: "2026-01-03T10:00:00.000Z" },
      { id: "c2", updatedAt: "2026-01-02T10:00:00.000Z" },
      { id: "c3", updatedAt: "2026-01-04T10:00:00.000Z" },
      { id: "c4", updatedAt: "2026-01-05T10:00:00.000Z" },
    ];
    const selected = selectRecentWorkspaceMemory(chats, 3);
    assert.deepEqual(
      selected.map((c) => c.id),
      ["c4", "c3", "c2"],
    );
  });

  test("formatRelativeMemoryTime formats seconds, minutes, hours, days, and older dates", () => {
    const now = Date.parse("2026-05-20T12:00:00.000Z");
    assert.equal(
      formatRelativeMemoryTime("2026-05-20T11:59:30.000Z", now),
      "Just now",
    );
    assert.equal(
      formatRelativeMemoryTime("2026-05-20T11:48:00.000Z", now),
      "12m",
    );
    assert.equal(
      formatRelativeMemoryTime("2026-05-20T09:00:00.000Z", now),
      "3h",
    );
    assert.equal(
      formatRelativeMemoryTime("2026-05-18T12:00:00.000Z", now),
      "2d",
    );
    assert.equal(
      formatRelativeMemoryTime("2026-05-01T12:00:00.000Z", now),
      "May 1",
    );
    assert.equal(formatRelativeMemoryTime("not-a-date", now), "");
  });
});
