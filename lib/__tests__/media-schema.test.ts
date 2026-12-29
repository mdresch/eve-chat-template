import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  applyMediaPatches,
  buildMediaCitationMarkdown,
  isSafeMediaSrc,
  summarizeMediaSelection,
} from "../canvas/media-schema.ts";
import type { MediaCanvasContent } from "../canvas/types.ts";

describe("isSafeMediaSrc", () => {
  it("accepts https, app-scoped media routes, and bounded PNG/JPEG/WEBP data URLs", () => {
    assert.equal(isSafeMediaSrc("https://example.com/photo.png"), true);
    assert.equal(isSafeMediaSrc("/api/canvas/media/abc-123.png"), true);
    assert.equal(isSafeMediaSrc("data:image/png;base64,iVBORw0KGgo="), true);
    assert.equal(isSafeMediaSrc("data:image/jpeg;base64,/9j/4AAQ"), true);
    assert.equal(isSafeMediaSrc("data:image/webp;base64,UklGRg=="), true);
  });

  it("blocks SVG XSS, unsafe schemes, traversal, and oversized inline images", () => {
    assert.equal(
      isSafeMediaSrc("data:image/svg+xml;base64,PHN2Zz48L3N2Zz4="),
      false,
    );
    assert.equal(isSafeMediaSrc("javascript:alert(1)"), false);
    assert.equal(isSafeMediaSrc("file:///etc/passwd"), false);
    assert.equal(isSafeMediaSrc("blob:https://example.com/123"), false);
    assert.equal(isSafeMediaSrc("http://example.com/a.png"), false);
    assert.equal(isSafeMediaSrc("/api/canvas/media/../secret"), false);
    assert.equal(
      isSafeMediaSrc("data:image/png;base64,iVBORw0KGgo=", { maxInlineBytes: 4 }),
      false,
    );
  });
});

describe("media patches and selection safety", () => {
  it("clamps annotation bounds, updates active/compare fallback on remove, and omits base64 in context", () => {
    const base: MediaCanvasContent = {
      kind: "media",
      mode: "gallery",
      activeItemId: null,
      compareItemId: null,
      items: [],
    };

    const withTwo = applyMediaPatches(base, [
      {
        op: "addItem",
        item: {
          id: "m1",
          mediaType: "image",
          title: "Before",
          src: "data:image/png;base64,iVBORw0KGgo=",
          sandboxId: "hv:demo",
        },
      },
      {
        op: "addItem",
        item: {
          id: "m2",
          mediaType: "image",
          title: "After",
          src: "data:image/png;base64,iVBORw0KGgo=",
        },
      },
      {
        op: "addAnnotation",
        itemId: "m1",
        annotation: {
          id: "a1",
          label: "Header shift",
          note: "Aligned 4px lower",
          author: "eve",
          x: 1.5,
          y: -0.2,
          pageNumber: 0,
          createdAt: "2026-06-01T00:00:00Z",
        },
      },
      { op: "setMode", mode: "compare" },
    ]);

    assert.equal(withTwo.activeItemId, "m1");
    assert.equal(withTwo.compareItemId, "m2");
    const ann = withTwo.items[0]?.annotations?.[0];
    assert.equal(ann?.x, 1);
    assert.equal(ann?.y, 0);
    assert.equal(ann?.pageNumber, 1);

    const ctx = summarizeMediaSelection(withTwo, "a1");
    assert.match(ctx.summary ?? "", /Before vs After/);
    assert.doesNotMatch(ctx.text ?? "", /base64/i);

    const citation = buildMediaCitationMarkdown(withTwo.items[0]!, ann);
    assert.match(citation, /Header shift/);
    assert.doesNotMatch(citation, /base64/i);

    const afterRemove = applyMediaPatches(withTwo, [
      { op: "removeItem", itemId: "m1" },
    ]);
    assert.equal(afterRemove.activeItemId, "m2");
    assert.equal(afterRemove.compareItemId, null);

    assert.throws(() =>
      applyMediaPatches(base, [
        {
          op: "addItem",
          item: {
            id: "bad",
            mediaType: "image",
            title: "XSS",
            src: "data:image/svg+xml;base64,PHN2Zz4=",
          },
        },
      ]),
    );
  });
});
