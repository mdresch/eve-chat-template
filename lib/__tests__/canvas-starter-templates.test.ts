import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { evaluateWorkbook } from "../canvas/sheet-engine.ts";
import {
  CANVAS_STARTER_TEMPLATES,
  getCanvasStarterTemplateById,
  getCanvasStarterTemplatesByKind,
} from "../canvas/starter-templates.ts";
import { isValidArtifactContent } from "../canvas/types.ts";

describe("lib/canvas/starter-templates", () => {
  it("provides 3 templates each for document, sheet, and slides with unique IDs", () => {
    const ids = CANVAS_STARTER_TEMPLATES.map((tpl) => tpl.id);
    assert.equal(new Set(ids).size, ids.length, "Duplicate template ID found");

    assert.equal(getCanvasStarterTemplatesByKind("document").length, 3);
    assert.equal(getCanvasStarterTemplatesByKind("sheet").length, 3);
    assert.equal(getCanvasStarterTemplatesByKind("slides").length, 3);
    assert.equal(getCanvasStarterTemplateById("missing-id"), null);
    assert.equal(
      getCanvasStarterTemplateById("doc-project-brief")?.kind,
      "document",
    );
  });

  it("produces valid non-empty content for every starter template", () => {
    for (const template of CANVAS_STARTER_TEMPLATES) {
      const content = template.createContent();
      assert.equal(
        isValidArtifactContent(content, template.kind),
        true,
        `Invalid content for template "${template.id}"`,
      );
      if (content.kind === "document") {
        assert.ok(content.markdown.trim().length > 100);
      } else if (content.kind === "sheet") {
        assert.ok(content.sheets.length >= 1);
      } else if (content.kind === "slides") {
        assert.ok(content.slides.length >= 4);
        const slideIds = content.slides.map((s) => s.id);
        assert.equal(
          new Set(slideIds).size,
          slideIds.length,
          `Duplicate slide ID in "${template.id}"`,
        );
      }
    }
  });

  it("evaluates every sheet starter template with zero formula errors", () => {
    const sheetTemplates = getCanvasStarterTemplatesByKind("sheet");
    for (const template of sheetTemplates) {
      const content = template.createContent();
      assert.equal(content.kind, "sheet");
      if (content.kind !== "sheet") continue;

      const evaluated = evaluateWorkbook(content);
      for (const sheet of content.sheets) {
        const sheetEval = evaluated[sheet.id] ?? {};
        for (const [ref, cell] of Object.entries(sheet.cells)) {
          if (cell.formula) {
            const result = sheetEval[ref];
            assert.ok(
              result,
              `Missing evaluation for ${template.id}:${sheet.name}!${ref}`,
            );
            assert.equal(
              result.error,
              undefined,
              `Formula error in ${template.id}:${sheet.name}!${ref} (${cell.formula}): ${result.error}`,
            );
          }
        }
      }
    }
  });
});
