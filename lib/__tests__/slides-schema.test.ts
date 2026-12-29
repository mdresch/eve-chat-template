import assert from "node:assert/strict";
import test, { describe } from "node:test";
import {
  SLIDE_LAYOUTS,
  applySlidesPatches,
  createDefaultSlide,
  isSafeSlideImageSrc,
} from "../canvas/slides-schema.ts";
import type { SlidesCanvasContent } from "../canvas/types.ts";

describe("lib/canvas/slides-schema", () => {
  test("creates valid default slides for all 6 layouts", () => {
    assert.deepEqual(SLIDE_LAYOUTS, [
      "title",
      "content",
      "two-column",
      "metrics",
      "table",
      "quote",
    ]);
    for (const layout of SLIDE_LAYOUTS) {
      const slide = createDefaultSlide(layout, 2);
      assert.equal(slide.layout, layout);
      assert.ok(slide.id.length > 0);
      assert.ok(slide.title.length > 0);
    }
  });

  test("applies add, update, duplicate, reorder, theme, and delete patches safely", () => {
    const base: SlidesCanvasContent = {
      kind: "slides",
      theme: { id: "clean-light" },
      slides: [
        {
          id: "s1",
          layout: "title",
          title: "Opening",
          blocks: [],
        },
        {
          id: "s2",
          layout: "content",
          title: "Agenda",
          blocks: [{ id: "b1", type: "bullets", items: ["One"] }],
        },
      ],
    };

    const updated = applySlidesPatches(base, [
      {
        op: "addSlide",
        afterIndex: 0,
        slide: {
          id: "s-mid",
          layout: "metrics",
          title: "Metrics",
          blocks: [
            {
              id: "img-xss",
              type: "image",
              src: "javascript:alert(1)",
            },
          ],
        },
      },
      {
        op: "updateSlide",
        slideId: "s2",
        patch: { title: "Updated Agenda" },
      },
      {
        op: "duplicateSlide",
        slideId: "s1",
      },
      {
        op: "setTheme",
        theme: { id: "executive-dark" },
      },
    ]);

    assert.equal(updated.theme.id, "executive-dark");
    assert.equal(updated.slides.length, 4);
    assert.equal(updated.slides[0]?.id, "s1");
    assert.ok(updated.slides[1]?.title.includes("Copy"));
    assert.equal(updated.slides[2]?.id, "s-mid");
    const sanitizedImg = updated.slides[2]?.blocks[0];
    assert.equal(sanitizedImg?.type === "image" ? sanitizedImg.src : "fail", "");
    assert.equal(updated.slides[3]?.title, "Updated Agenda");

    const reordered = applySlidesPatches(updated, [
      { op: "reorderSlides", slideIds: ["s2", "unknown-id", "s-mid"] },
    ]);
    assert.equal(reordered.slides[0]?.id, "s2");
    assert.equal(reordered.slides[1]?.id, "s-mid");
    assert.equal(reordered.slides.length, 4);

    const emptied = applySlidesPatches(
      { kind: "slides", theme: { id: "clean-light" }, slides: [base.slides[0]!] },
      [{ op: "deleteSlide", slideId: "s1" }],
    );
    assert.equal(emptied.slides.length, 1);
    assert.equal(emptied.slides[0]?.layout, "title");
  });

  test("validates safe slide image sources and rejects SVG XSS / unsafe schemes", () => {
    assert.equal(isSafeSlideImageSrc("https://example.com/chart.png"), true);
    assert.equal(
      isSafeSlideImageSrc("data:image/png;base64,iVBORw0KGgo="),
      true,
    );
    assert.equal(
      isSafeSlideImageSrc("data:image/jpeg;base64,/9j/4AAQ="),
      true,
    );
    assert.equal(isSafeSlideImageSrc("data:image/svg+xml,<svg/>"), false);
    assert.equal(isSafeSlideImageSrc("javascript:alert(1)"), false);
    assert.equal(isSafeSlideImageSrc("file:///etc/passwd"), false);
    assert.equal(isSafeSlideImageSrc(""), false);
  });
});
