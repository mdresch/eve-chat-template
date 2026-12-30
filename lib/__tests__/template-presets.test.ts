import assert from "node:assert/strict";
import test, { describe } from "node:test";
import { BUILTIN_TEMPLATE_BLOCKS } from "../templates/blocks.ts";
import { renderTemplate } from "../templates/engine.ts";
import { selectTemplateVersionForRun } from "../templates/execution.ts";
import {
  STARTER_TEMPLATE_PRESETS,
  matchesTemplateQuery,
  mergePublishedAndStarterTemplates,
  parseParametersSchemaJson,
  presetToTemplateDto,
  serializeParametersSchemaJson,
} from "../templates/presets.ts";

describe("lib/templates/presets", () => {
  test("every starter preset renders cleanly in strict mode with zero errors", () => {
    assert.ok(STARTER_TEMPLATE_PRESETS.length >= 2);
    for (const preset of STARTER_TEMPLATE_PRESETS) {
      const rendered = renderTemplate(
        preset.body,
        {
          user: { name: "Ada" },
          ...preset.sampleValues,
        },
        {
          mode: "strict",
          partials: BUILTIN_TEMPLATE_BLOCKS,
        },
      );
      const errors = rendered.diagnostics.filter((d) => d.severity === "error");
      assert.deepEqual(
        errors,
        [],
        `Preset "${preset.id}" produced strict errors: ${JSON.stringify(errors)}`,
      );
      assert.ok(rendered.output.trim().length > 0);
    }
  });

  test("parseParametersSchemaJson parses Ideation Document schema preserving labels and enum options", () => {
    const raw = JSON.stringify([
      {
        name: "project_name",
        label: "Project / Initiative Name",
        type: "string",
        required: true,
        description: "Short working title for the idea",
      },
      {
        name: "raw_idea",
        label: "Raw Idea",
        type: "string",
        required: true,
        description: "Describe the problem or opportunity in your own words",
      },
      {
        name: "target_users",
        label: "Target Users",
        type: "string",
        required: false,
        description: "Who benefits or is affected",
      },
      {
        name: "constraints",
        label: "Constraints / Assumptions",
        type: "string",
        required: false,
        description: "Budget, timeline, compliance, or technical limits",
      },
      {
        name: "destination",
        label: "Publish Destination",
        type: "enum",
        required: false,
        default: "Notion",
        options: ["Notion", "Linear", "Shortcut"],
        description: "Where pmbok-specialist should publish deliverables",
      },
    ]);

    const parsed = parseParametersSchemaJson(raw);
    assert.equal(parsed.ok, true);
    if (!parsed.ok) return;

    assert.equal(parsed.parameters.length, 5);
    assert.equal(parsed.parameters[0]?.label, "Project / Initiative Name");
    assert.equal(parsed.parameters[4]?.type, "enum");
    assert.equal(parsed.parameters[4]?.default, "Notion");
    assert.deepEqual(parsed.parameters[4]?.options, [
      "Notion",
      "Linear",
      "Shortcut",
    ]);

    const roundTrip = parseParametersSchemaJson(
      serializeParametersSchemaJson(parsed.parameters),
    );
    assert.deepEqual(roundTrip, parsed);
  });

  test("parseParametersSchemaJson supports wrapper objects and defaults type to string", () => {
    const wrapped = parseParametersSchemaJson(
      JSON.stringify({
        parameters: [{ name: "topic", description: "Main topic" }],
      }),
    );
    assert.equal(wrapped.ok, true);
    if (!wrapped.ok) return;
    assert.deepEqual(wrapped.parameters, [
      {
        name: "topic",
        type: "string",
        required: false,
        description: "Main topic",
      },
    ]);

    const schemaWrapped = parseParametersSchemaJson(
      JSON.stringify({
        parametersSchema: [{ name: "retries", type: "number", default: "3" }],
      }),
    );
    assert.equal(schemaWrapped.ok, true);
    if (!schemaWrapped.ok) return;
    assert.equal(schemaWrapped.parameters[0]?.default, 3);
  });

  test("parseParametersSchemaJson rejects malformed and invalid parameter definitions", () => {
    assert.equal(parseParametersSchemaJson("").ok, false);
    assert.equal(parseParametersSchemaJson("{bad json").ok, false);
    assert.equal(parseParametersSchemaJson('"hello"').ok, false);
    assert.equal(
      parseParametersSchemaJson(JSON.stringify([{ name: "__proto__" }])).ok,
      false,
    );
    assert.equal(
      parseParametersSchemaJson(JSON.stringify([{ name: "1invalid" }])).ok,
      false,
    );
    assert.equal(
      parseParametersSchemaJson(
        JSON.stringify([{ name: "dup" }, { name: "dup" }]),
      ).ok,
      false,
    );
    assert.equal(
      parseParametersSchemaJson(
        JSON.stringify([{ name: "kind", type: "object" }]),
      ).ok,
      false,
    );
    assert.equal(
      parseParametersSchemaJson(
        JSON.stringify([{ name: "dest", type: "enum", options: [] }]),
      ).ok,
      false,
    );
    assert.equal(
      parseParametersSchemaJson(
        JSON.stringify([{ name: "count", type: "number", default: "abc" }]),
      ).ok,
      false,
    );
  });

  test("presetToTemplateDto produces a runnable published template DTO", () => {
    const preset = STARTER_TEMPLATE_PRESETS[0]!;
    const dto = presetToTemplateDto(preset);
    assert.equal(dto.slug, "ideation-document");
    const picked = selectTemplateVersionForRun(dto);
    assert.ok(picked);
    assert.equal(picked.variant, "active");
    assert.equal(picked.version.status, "published");
    assert.equal(picked.version.parametersSchema.length, preset.parametersSchema.length);
  });

  test("starter presets include document, sheet, and slides categories", () => {
    const categories = new Set(STARTER_TEMPLATE_PRESETS.map((p) => p.category));
    assert.equal(categories.has("document"), true);
    assert.equal(categories.has("sheet"), true);
    assert.equal(categories.has("slides"), true);
  });

  test("mergePublishedAndStarterTemplates lets published templates override starters by slug", () => {
    const customIdeation = {
      ...presetToTemplateDto(STARTER_TEMPLATE_PRESETS[0]!),
      id: "db-1",
      userId: "user-1",
      name: "My Custom Ideation",
    };
    const merged = mergePublishedAndStarterTemplates([customIdeation]);
    assert.equal(merged.published.length, 1);
    assert.equal(merged.published[0]?.name, "My Custom Ideation");
    assert.deepEqual(
      merged.starters.map((s) => s.slug),
      STARTER_TEMPLATE_PRESETS.slice(1).map((p) => p.slug),
    );
  });

  test("matchesTemplateQuery matches single and multi-word queries across fields", () => {
    const fields = ["Ideation Document", "ideation-document", "pmbok"];
    assert.equal(matchesTemplateQuery("", fields), true);
    assert.equal(matchesTemplateQuery("ideation", fields), true);
    assert.equal(matchesTemplateQuery("pmbok doc", fields), true);
    assert.equal(matchesTemplateQuery("spark", fields), false);
  });
});
