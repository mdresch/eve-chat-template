import assert from "node:assert/strict";
import test, { describe } from "node:test";
import { isSafeExternalRefUrl } from "../canvas/board-schema.ts";
import { isSafeMediaSrc } from "../canvas/media-schema.ts";
import {
  isSafeSlideImageSrc,
  normalizeSlideBlocks,
  normalizeSlidesCanvasContent,
} from "../canvas/slides-schema.ts";
import {
  WORKSPACE_ARTIFACT_KINDS,
  buildCanvasClientContext,
  createDefaultArtifactContent,
  describeArtifactContentSchema,
  extractCanvasArtifactCard,
  isValidArtifactContent,
  isWorkspaceArtifactKind,
  normalizeArtifactContentInput,
  type SheetCanvasContent,
  type SlidesCanvasContent,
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

  test("normalizeArtifactContentInput coerces sheet shorthands, cells, and formulas", () => {
    const fromHeadersRows = normalizeArtifactContentInput(
      {
        headers: ["Metric", "Q1", "Q2", "Total"],
        rows: [
          ["Revenue", 100, 150, "=SUM(B2:C2)"],
          ["Cost", 60, 75, { value: "=SUM(B3:C3)" }],
        ],
      },
      "sheet",
    ) as SheetCanvasContent | null;

    assert.ok(fromHeadersRows);
    assert.equal(fromHeadersRows.kind, "sheet");
    assert.equal(fromHeadersRows.sheets.length, 1);
    assert.equal(fromHeadersRows.sheets[0]!.cells.A1?.raw, "Metric");
    assert.equal(fromHeadersRows.sheets[0]!.cells.A1?.style?.bold, true);
    assert.equal(fromHeadersRows.sheets[0]!.cells.B2?.raw, "100");
    assert.equal(fromHeadersRows.sheets[0]!.cells.D2?.formula, "=SUM(B2:C2)");
    assert.equal(fromHeadersRows.sheets[0]!.cells.D3?.formula, "=SUM(B3:C3)");
    assert.equal(fromHeadersRows.sheets[0]!.columns.length, 4);

    const fromObjectRows = normalizeArtifactContentInput(
      {
        tabs: [
          {
            title: "KPIs",
            rows: [{ KPI: "NPS", Score: 72 }],
          },
        ],
      },
      "sheet",
    ) as SheetCanvasContent | null;
    assert.ok(fromObjectRows);
    assert.equal(fromObjectRows.sheets[0]!.name, "KPIs");
    assert.equal(fromObjectRows.sheets[0]!.cells.A1?.raw, "KPI");
    assert.equal(fromObjectRows.sheets[0]!.cells.B2?.raw, "72");

    // Conflicting kind still rejected
    assert.equal(
      normalizeArtifactContentInput({ kind: "document", markdown: "# Hi" }, "sheet"),
      null,
    );
  });

  test("normalizeArtifactContentInput handles slides, board, media, browser, document defaults", () => {
    const slides = normalizeArtifactContentInput(
      {
        theme: "executive-dark",
        slides: [
          {
            title: "QBR Deck",
            blocks: [{ type: "bullets", items: ["Highlight 1"] }],
          },
        ],
      },
      "slides",
    ) as SlidesCanvasContent | null;

    assert.ok(slides);
    assert.equal(slides.kind, "slides");
    assert.equal(slides.theme.id, "executive-dark");
    assert.equal(slides.slides[0]!.id, "slide-1");
    assert.equal(slides.slides[0]!.layout, "content");
    assert.equal(slides.slides[0]!.blocks[0]!.id, "b-1-1");

    const doc = normalizeArtifactContentInput({ body: "# Hello" }, "document");
    assert.ok(doc && doc.kind === "document" && doc.markdown === "# Hello");

    assert.ok(normalizeArtifactContentInput({ columns: [], items: [] }, "board"));
    assert.ok(normalizeArtifactContentInput({ items: [] }, "media"));
    assert.ok(normalizeArtifactContentInput({ url: "https://example.com" }, "browser"));

    for (const kind of WORKSPACE_ARTIFACT_KINDS) {
      const schemaText = describeArtifactContentSchema(kind);
      assert.ok(schemaText.includes(`"kind":"${kind}"`));
      assert.equal(isValidArtifactContent(JSON.parse(schemaText), kind), true);
    }
  });

  test("guards non-string URLs and normalizes LLM/legacy slide blocks", () => {
    assert.equal(isSafeSlideImageSrc(undefined as unknown as string), false);
    assert.equal(isSafeSlideImageSrc(null), false);
    assert.equal(isSafeMediaSrc(undefined as unknown as string), false);
    assert.equal(isSafeMediaSrc(null), false);
    assert.equal(isSafeExternalRefUrl(undefined as unknown as string), false);
    assert.equal(isSafeExternalRefUrl(null), false);

    const blocks = normalizeSlideBlocks(
      [
        { id: "b-1-1", type: "text", content: "Presented by: [Name]" },
        { id: "b-3-1", type: "column", content: "Current State" },
        { id: "b-4-1", type: "metric", label: "Revenue", value: "+25%" },
        { id: "b-4-2", type: "metric", label: "Cost", value: "-15%" },
        { id: "b-4-3", type: "kpi", label: "NPS", value: "72", delta: "+4" },
        { id: "b-img", type: "image" },
        { id: "b-unk", type: "callout", text: "Note" },
        { id: "b-kv", type: "custom", label: "Owner", value: "PMO" },
      ],
      0,
    );

    assert.deepEqual(blocks, [
      { id: "b-1-1", type: "text", markdown: "Presented by: [Name]" },
      { id: "b-3-1", type: "text", markdown: "Current State" },
      {
        id: "b-4-1",
        type: "metrics",
        items: [
          { label: "Revenue", value: "+25%" },
          { label: "Cost", value: "-15%" },
          { label: "NPS", value: "72", delta: "+4" },
        ],
      },
      { id: "b-img", type: "image", src: "" },
      { id: "b-unk", type: "text", markdown: "Note" },
      { id: "b-kv", type: "text", markdown: "Owner: PMO" },
    ]);

    const normalized = normalizeSlidesCanvasContent({
      kind: "slides",
      theme: { id: "accent-blue" },
      slides: [
        {
          id: "slide-4",
          layout: "metrics",
          title: "Impact",
          blocks: [
            { id: "m1", type: "metric", label: "Revenue", value: "+25%" },
            { id: "m2", type: "metric", label: "Margin", value: "+5pp" },
          ] as unknown as SlidesCanvasContent["slides"][number]["blocks"],
        },
      ],
    });
    assert.equal(normalized.slides[0]!.blocks.length, 1);
    assert.equal(normalized.slides[0]!.blocks[0]!.type, "metrics");
    if (normalized.slides[0]!.blocks[0]!.type === "metrics") {
      assert.equal(normalized.slides[0]!.blocks[0]!.items.length, 2);
    }
  });
});
