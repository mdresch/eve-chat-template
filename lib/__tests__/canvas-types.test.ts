import assert from "node:assert/strict";
import test, { describe } from "node:test";
import {
  WORKSPACE_ARTIFACT_KINDS,
  buildCanvasClientContext,
  createDefaultArtifactContent,
  extractCanvasArtifactCard,
  isValidArtifactContent,
  isWorkspaceArtifactKind,
} from "../canvas/types.ts";

describe("lib/canvas/types", () => {
  test("createDefaultArtifactContent produces valid content for all 6 kinds", () => {
    assert.deepEqual(WORKSPACE_ARTIFACT_KINDS, [
      "document",
      "sheet",
      "slides",
      "board",
      "media",
      "browser",
    ]);

    for (const kind of WORKSPACE_ARTIFACT_KINDS) {
      assert.equal(isWorkspaceArtifactKind(kind), true);
      const content = createDefaultArtifactContent(kind, "Sample");
      assert.equal(content.kind, kind);
      assert.equal(isValidArtifactContent(content, kind), true);
      assert.equal(isValidArtifactContent(content), true);
    }
  });

  test("isValidArtifactContent rejects kind mismatches and malformed objects", () => {
    const doc = createDefaultArtifactContent("document", "Spec");
    assert.equal(isValidArtifactContent(doc, "sheet"), false);
    assert.equal(isValidArtifactContent(null), false);
    assert.equal(isValidArtifactContent({ kind: "unknown" }), false);
    assert.equal(isValidArtifactContent({ kind: "document", markdown: 123 }), false);
    assert.equal(isValidArtifactContent({ kind: "sheet", sheets: "nope" }), false);
    assert.equal(isValidArtifactContent({ kind: "board", view: "kanban", columns: [] }), false);
    assert.equal(
      isValidArtifactContent({
        kind: "browser",
        mode: "embed",
        url: "https://example.com",
        history: [],
        historyIndex: 0,
        viewport: "invalid",
      }),
      false,
    );
  });

  test("buildCanvasClientContext serializes active artifact and truncates long selections", () => {
    const longText = "a".repeat(2_500);
    const serialized = buildCanvasClientContext({
      chatId: "chat-1",
      activeArtifact: {
        artifactId: "art-1",
        kind: "document",
        title: "Ideation Doc",
        versionNumber: 3,
        selection: {
          text: longText,
          range: "A1:C5",
        },
      },
      artifacts: [
        { id: "art-1", kind: "document", title: "Ideation Doc" },
        { id: "art-2", kind: "board", title: "Risk Register" },
      ],
    });

    assert.ok(serialized.startsWith("[workspace_canvas_context]\n"));
    const json = JSON.parse(serialized.replace("[workspace_canvas_context]\n", "")) as {
      chatId: string;
      activeArtifact: {
        artifactId: string;
        versionNumber: number;
        selection: { text: string; range: string };
      };
      artifacts: Array<{ id: string }>;
    };
    assert.equal(json.chatId, "chat-1");
    assert.equal(json.activeArtifact.artifactId, "art-1");
    assert.equal(json.activeArtifact.versionNumber, 3);
    assert.ok(json.activeArtifact.selection.text.length < longText.length);
    assert.ok(json.activeArtifact.selection.text.endsWith("…"));
    assert.equal(json.artifacts.length, 2);
  });

  test("extractCanvasArtifactCard parses valid tool outputs and rejects invalid ones", () => {
    const card = extractCanvasArtifactCard({
      artifactId: "art-9",
      kind: "slides",
      title: "Executive Pitch",
      versionNumber: 2,
      summary: "Added KPI metrics slide",
    });
    assert.deepEqual(card, {
      artifactId: "art-9",
      kind: "slides",
      title: "Executive Pitch",
      versionNumber: 2,
      summary: "Added KPI metrics slide",
    });

    assert.equal(extractCanvasArtifactCard(null), null);
    assert.equal(extractCanvasArtifactCard({ artifactId: "x", kind: "invalid" }), null);
    assert.equal(
      extractCanvasArtifactCard({
        artifactId: "x",
        kind: "document",
        title: "Doc",
        versionNumber: "1",
      }),
      null,
    );
  });
});
