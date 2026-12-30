"use client";

import {
  SLIDE_THEMES,
  isSafeSlideImageSrc,
  normalizeSlidesCanvasContent,
} from "@/lib/canvas/slides-schema";
import type { SlideBlock, SlidesCanvasContent } from "@/lib/canvas/types";

export async function exportDeckToPptxBlob(
  deckTitle: string,
  content: SlidesCanvasContent,
): Promise<Blob> {
  const PptxGenJS = (await import("pptxgenjs")).default;
  const pptx = new PptxGenJS();
  pptx.layout = "LAYOUT_16x9";
  pptx.title = deckTitle;

  const normalized = normalizeSlidesCanvasContent(content);
  const theme = SLIDE_THEMES[normalized.theme.id] ?? SLIDE_THEMES["clean-light"];

  const renderBlock = (
    slide: ReturnType<typeof pptx.addSlide>,
    block: SlideBlock,
    box: { x: number; y: number; w: number; h: number },
  ) => {
    switch (block.type) {
      case "text":
        slide.addText(block.markdown, {
          x: box.x,
          y: box.y,
          w: box.w,
          h: box.h,
          fontSize: 14,
          color: theme.textHex,
          valign: "top",
          wrap: true,
        });
        break;
      case "bullets":
        slide.addText(
          block.items.map((item) => ({
            text: item,
            options: { bullet: true, breakLine: true },
          })),
          {
            x: box.x,
            y: box.y,
            w: box.w,
            h: box.h,
            fontSize: 15,
            color: theme.textHex,
            valign: "top",
            paraSpaceAfter: 8,
          },
        );
        break;
      case "metrics": {
        const count = Math.max(1, block.items.length);
        const gap = 0.25;
        const cardW = (box.w - gap * (count - 1)) / count;
        block.items.forEach((metric, idx) => {
          const cx = box.x + idx * (cardW + gap);
          slide.addShape(pptx.ShapeType.roundRect, {
            x: cx,
            y: box.y + 0.2,
            w: cardW,
            h: Math.min(box.h - 0.4, 2.0),
            fill: { color: theme.surfaceHex },
            line: { color: theme.borderHex, pt: 1 },
          });
          slide.addText(metric.label, {
            x: cx + 0.2,
            y: box.y + 0.45,
            w: cardW - 0.4,
            h: 0.4,
            fontSize: 12,
            color: theme.mutedHex,
          });
          slide.addText(metric.value, {
            x: cx + 0.2,
            y: box.y + 0.9,
            w: cardW - 0.4,
            h: 0.65,
            fontSize: 28,
            bold: true,
            color: theme.accentHex,
          });
          if (metric.delta) {
            slide.addText(metric.delta, {
              x: cx + 0.2,
              y: box.y + 1.55,
              w: cardW - 0.4,
              h: 0.35,
              fontSize: 12,
              color: theme.mutedHex,
            });
          }
        });
        break;
      }
      case "table": {
        const rows = [
          block.headers.map((h) => ({
            text: h,
            options: {
              bold: true,
              fill: { color: theme.surfaceHex },
              color: theme.textHex,
            },
          })),
          ...block.rows.map((row) =>
            row.map((cell) => ({
              text: cell,
              options: { color: theme.textHex },
            })),
          ),
        ];
        slide.addTable(rows, {
          x: box.x,
          y: box.y,
          w: box.w,
          fontSize: 12,
          border: { type: "solid", color: theme.borderHex, pt: 0.75 },
        });
        break;
      }
      case "image": {
        if (isSafeSlideImageSrc(block.src)) {
          if (block.src.startsWith("data:image/")) {
            slide.addImage({
              data: block.src,
              x: box.x,
              y: box.y,
              w: box.w,
              h: Math.min(box.h, 3.2),
              sizing: { type: "contain", w: box.w, h: Math.min(box.h, 3.2) },
            });
          } else {
            slide.addImage({
              path: block.src,
              x: box.x,
              y: box.y,
              w: box.w,
              h: Math.min(box.h, 3.2),
              sizing: { type: "contain", w: box.w, h: Math.min(box.h, 3.2) },
            });
          }
        }
        break;
      }
    }
  };

  for (const item of normalized.slides) {
    const slide = pptx.addSlide();
    slide.background = { color: theme.bgHex };

    if (item.layout === "title") {
      slide.addText(item.title, {
        x: 0.8,
        y: 1.9,
        w: 8.4,
        h: 1.2,
        fontSize: 36,
        bold: true,
        align: "center",
        color: theme.textHex,
      });
      if (item.subtitle) {
        slide.addText(item.subtitle, {
          x: 1.0,
          y: 3.15,
          w: 8.0,
          h: 0.65,
          fontSize: 18,
          align: "center",
          color: theme.mutedHex,
        });
      }
    } else if (item.layout === "quote") {
      slide.addText(item.title, {
        x: 1.0,
        y: 1.8,
        w: 8.0,
        h: 1.8,
        fontSize: 26,
        italic: true,
        align: "center",
        color: theme.textHex,
      });
      if (item.subtitle) {
        slide.addText(`— ${item.subtitle}`, {
          x: 1.0,
          y: 3.7,
          w: 8.0,
          h: 0.5,
          fontSize: 14,
          align: "center",
          color: theme.mutedHex,
        });
      }
    } else {
      slide.addText(item.title, {
        x: 0.6,
        y: 0.4,
        w: 8.8,
        h: 0.65,
        fontSize: 24,
        bold: true,
        color: theme.textHex,
      });
      if (item.subtitle) {
        slide.addText(item.subtitle, {
          x: 0.6,
          y: 1.05,
          w: 8.8,
          h: 0.4,
          fontSize: 13,
          color: theme.mutedHex,
        });
      }

      const contentTop = item.subtitle ? 1.55 : 1.2;
      const contentH = 5.2 - contentTop;

      if (item.layout === "two-column" && item.blocks.length >= 2) {
        renderBlock(slide, item.blocks[0]!, {
          x: 0.6,
          y: contentTop,
          w: 4.2,
          h: contentH,
        });
        renderBlock(slide, item.blocks[1]!, {
          x: 5.2,
          y: contentTop,
          w: 4.2,
          h: contentH,
        });
      } else {
        const blockCount = Math.max(1, item.blocks.length);
        const perBlockH = contentH / blockCount;
        item.blocks.forEach((blk, idx) => {
          renderBlock(slide, blk, {
            x: 0.6,
            y: contentTop + idx * perBlockH,
            w: 8.8,
            h: perBlockH - 0.1,
          });
        });
      }
    }

    if (item.speakerNotes?.trim()) {
      slide.addNotes(item.speakerNotes.trim());
    }
  }

  const output = await pptx.write({ outputType: "blob" });
  return output as Blob;
}
