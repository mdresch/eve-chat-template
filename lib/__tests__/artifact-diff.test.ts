import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  appendBrowserClipToDocument,
  buildBrowserClipMarkdown,
  buildDocumentFromSlidesContent,
  buildMediaItemFromBrowserContent,
  buildSlideFromBrowserContent,
  computeArtifactDiff,
  formatSelectionChipLabel,
} from "../canvas/artifact-diff.ts";
import type {
  BoardCanvasContent,
  BrowserCanvasContent,
  DocumentCanvasContent,
  MediaCanvasContent,
  SheetCanvasContent,
  SlidesCanvasContent,
} from "../canvas/types.ts";

describe("computeArtifactDiff", () => {
  it("computes document line diffs", () => {
    const prev: DocumentCanvasContent = {
      kind: "document",
      markdown: "# Title\nOld line\nShared",
    };
    const next: DocumentCanvasContent = {
      kind: "document",
      markdown: "# Title\nNew line\nShared\nExtra",
    };
    const diff = computeArtifactDiff(prev, next);
    assert.equal(diff.kind, "document");
    if (diff.kind === "document") {
      assert.equal(diff.addedLines, 2);
      assert.equal(diff.removedLines, 1);
      assert.equal(diff.unchangedLines, 2);
    }
  });

  it("computes sheet changed cells and added sheets", () => {
    const prev: SheetCanvasContent = {
      kind: "sheet",
      sheets: [
        {
          id: "s1",
          name: "Sheet 1",
          columns: [],
          cells: { A1: { raw: "10" }, B1: { raw: "20" } },
        },
      ],
    };
    const next: SheetCanvasContent = {
      kind: "sheet",
      sheets: [
        {
          id: "s1",
          name: "Sheet 1",
          columns: [],
          cells: { A1: { raw: "15" }, B1: { raw: "20" }, C1: { raw: "=A1+B1", formula: "=A1+B1" } },
        },
        {
          id: "s2",
          name: "Summary",
          columns: [],
          cells: { A1: { raw: "Total" } },
        },
      ],
    };
    const diff = computeArtifactDiff(prev, next);
    assert.equal(diff.kind, "sheet");
    if (diff.kind === "sheet") {
      assert.deepEqual(diff.addedSheets, ["Summary"]);
      assert.equal(diff.changedCells.length, 3);
    }
  });

  it("computes slides, browser, board, and media diffs", () => {
    const prevSlides: SlidesCanvasContent = {
      kind: "slides",
      theme: { id: "clean-light" },
      slides: [{ id: "1", layout: "title", title: "Intro", blocks: [] }],
    };
    const nextSlides: SlidesCanvasContent = {
      kind: "slides",
      theme: { id: "executive-dark" },
      slides: [
        { id: "1", layout: "title", title: "Intro Updated", blocks: [] },
        { id: "2", layout: "content", title: "Agenda", blocks: [] },
      ],
    };
    const slideDiff = computeArtifactDiff(prevSlides, nextSlides);
    assert.equal(slideDiff.kind, "slides");
    if (slideDiff.kind === "slides") {
      assert.equal(slideDiff.themeChanged, true);
      assert.equal(slideDiff.slides.length, 2);
    }

    const prevBrowser: BrowserCanvasContent = {
      kind: "browser",
      mode: "snapshot",
      url: "https://a.example",
      history: [],
      historyIndex: -1,
      viewport: "desktop",
      snapshot: { capturedAt: "2026-01-01T00:00:00Z", excerptMarkdown: "Hello" },
    };
    const nextBrowser: BrowserCanvasContent = {
      ...prevBrowser,
      url: "https://b.example",
      snapshot: {
        capturedAt: "2026-01-01T00:01:00Z",
        screenshotDataUrl: "data:image/png;base64,iVBORw0KGgo=",
        excerptMarkdown: "Hello\nWorld",
      },
    };
    const browserDiff = computeArtifactDiff(prevBrowser, nextBrowser);
    assert.equal(browserDiff.kind, "browser");
    if (browserDiff.kind === "browser") {
      assert.equal(browserDiff.urlChanged, true);
      assert.equal(browserDiff.hasBeforeScreenshot, false);
      assert.equal(browserDiff.hasAfterScreenshot, true);
    }

    const prevBoard: BoardCanvasContent = {
      kind: "board",
      view: "kanban",
      columns: [],
      items: [{ id: "i1", columnId: "c1", title: "Task A" }],
    };
    const nextBoard: BoardCanvasContent = {
      kind: "board",
      view: "kanban",
      columns: [],
      items: [{ id: "i2", columnId: "c1", title: "Task B" }],
    };
    const boardDiff = computeArtifactDiff(prevBoard, nextBoard);
    assert.equal(boardDiff.kind, "board");
    if (boardDiff.kind === "board") {
      assert.deepEqual(boardDiff.addedItems, ["Task B"]);
      assert.deepEqual(boardDiff.removedItems, ["Task A"]);
    }

    const prevMedia: MediaCanvasContent = {
      kind: "media",
      mode: "gallery",
      activeItemId: null,
      items: [],
    };
    const nextMedia: MediaCanvasContent = {
      kind: "media",
      mode: "gallery",
      activeItemId: "m1",
      items: [
        {
          id: "m1",
          mediaType: "image",
          title: "Shot 1",
          src: "data:image/png;base64,abc",
          annotations: [
            {
              id: "an1",
              label: "Header",
              note: "Check contrast",
              author: "eve",
              createdAt: "2026-01-01T00:00:00Z",
            },
          ],
        },
      ],
    };
    const mediaDiff = computeArtifactDiff(prevMedia, nextMedia);
    assert.equal(mediaDiff.kind, "media");
    if (mediaDiff.kind === "media") {
      assert.deepEqual(mediaDiff.addedItems, ["Shot 1"]);
      assert.equal(mediaDiff.annotationDelta, 1);
    }
  });
});

describe("cross-artifact helpers", () => {
  it("clips browser snapshots with validated citations into documents", () => {
    const browser: BrowserCanvasContent = {
      kind: "browser",
      mode: "snapshot",
      url: "https://example.com/report",
      title: "Q1 Report",
      history: [],
      historyIndex: -1,
      viewport: "desktop",
      snapshot: {
        capturedAt: "2026-05-01T12:00:00Z",
        excerptMarkdown: "# Highlights\n\n- Revenue grew 18%",
      },
    };
    const clip = buildBrowserClipMarkdown(browser);
    assert.match(clip, /## Q1 Report/);
    assert.match(clip, /\[https:\/\/example\.com\/report\]/);

    const updated = appendBrowserClipToDocument(
      { kind: "document", markdown: "# Notes\n\nExisting paragraph." },
      browser,
    );
    assert.match(updated.markdown, /Existing paragraph\./);
    assert.match(updated.markdown, /Revenue grew 18%/);
  });

  it("drops unsafe image URLs when building slides or media items", () => {
    const unsafeBrowser: BrowserCanvasContent = {
      kind: "browser",
      mode: "snapshot",
      url: "https://example.com",
      title: "Unsafe",
      history: [],
      historyIndex: -1,
      viewport: "desktop",
      snapshot: {
        capturedAt: "2026-05-01T12:00:00Z",
        screenshotDataUrl: "javascript:alert(1)",
        excerptMarkdown: "- First point\n- Second point",
      },
    };
    const slide = buildSlideFromBrowserContent(unsafeBrowser, "s-unsafe");
    assert.equal(
      slide.blocks.some((b) => b.type === "image"),
      false,
    );
    assert.equal(buildMediaItemFromBrowserContent(unsafeBrowser), null);

    const safeBrowser: BrowserCanvasContent = {
      ...unsafeBrowser,
      snapshot: {
        capturedAt: "2026-05-01T12:00:00Z",
        screenshotDataUrl: "data:image/png;base64,iVBORw0KGgo=",
        excerptMarkdown: "- First point\n- Second point",
      },
    };
    const safeSlide = buildSlideFromBrowserContent(safeBrowser, "s-safe");
    assert.equal(
      safeSlide.blocks.some((b) => b.type === "image"),
      true,
    );
    const mediaItem = buildMediaItemFromBrowserContent(safeBrowser, "m-safe");
    assert.ok(mediaItem);
    assert.equal(mediaItem.src, "data:image/png;base64,iVBORw0KGgo=");
  });

  it("builds executive memo documents from slides and formats selection chips", () => {
    const deck: SlidesCanvasContent = {
      kind: "slides",
      theme: { id: "clean-light" },
      slides: [
        {
          id: "1",
          layout: "metrics",
          title: "KPIs",
          blocks: [
            {
              id: "b1",
              type: "metrics",
              items: [{ label: "ARR", value: "$1.2M", delta: "+22%" }],
            },
          ],
          speakerNotes: "Share context on enterprise growth.",
        },
      ],
    };
    const memo = buildDocumentFromSlidesContent(deck, "Board Deck");
    assert.match(memo.markdown, /# Board Deck/);
    assert.match(memo.markdown, /\*\*ARR\*\*: \$1\.2M \(\+22%\)/);
    assert.match(memo.markdown, /> Notes: Share context/);

    assert.equal(
      formatSelectionChipLabel("sheet", "Budget", { range: "A1:D10" }),
      "Sheet · A1:D10",
    );
    assert.equal(
      formatSelectionChipLabel("slides", "Deck", { slideIndex: 1 }),
      "Slides · Slide 2",
    );
    assert.equal(
      formatSelectionChipLabel("browser", "Docs", { url: "https://example.com/guide" }),
      "Browser · example.com",
    );
    assert.equal(
      formatSelectionChipLabel("document", "Plan", { text: "Assumptions" }),
      'Doc · "Assumptions"',
    );
  });
});
