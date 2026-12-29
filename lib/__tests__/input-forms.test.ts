import assert from "node:assert/strict";
import test, { describe } from "node:test";
import {
  getInitialInputFormValues,
  parseInputFormResponseSummary,
  parseInputFormSpec,
  serializeInputFormResponse,
  validateInputFormValues,
} from "../chat/input-forms.ts";

describe("lib/chat/input-forms", () => {
  test("parses fenced eve-form block and strips it from promptText", () => {
    const prompt = [
      "Please configure the deployment:",
      "```eve-form",
      JSON.stringify({
        fields: [
          {
            kind: "text",
            name: "service",
            label: "Service Name",
            required: true,
            minLength: 3,
            maxLength: 20,
            pattern: "^[a-z0-9-]+$",
          },
          {
            kind: "number",
            name: "replicas",
            label: "Replicas",
            required: true,
            min: 1,
            max: 10,
            step: 1,
          },
          {
            kind: "multi-select",
            name: "regions",
            label: "Regions",
            required: true,
            options: [
              { id: "iad", label: "US East (iad1)" },
              { id: "fra", label: "EU Central (fra1)" },
            ],
          },
        ],
      }),
      "```",
    ].join("\n");

    const parsed = parseInputFormSpec(prompt);
    assert.ok(parsed);
    assert.equal(parsed.promptText, "Please configure the deployment:");
    assert.equal(parsed.spec.fields.length, 3);

    const initial = getInitialInputFormValues(parsed.spec.fields);
    assert.deepEqual(initial, { service: "", replicas: "", regions: [] });

    const invalid = validateInputFormValues(parsed.spec.fields, initial);
    assert.equal(invalid.valid, false);
    assert.ok(invalid.errors.service);
    assert.ok(invalid.errors.replicas);
    assert.ok(invalid.errors.regions);

    const badValues = validateInputFormValues(parsed.spec.fields, {
      service: "BAD_NAME",
      replicas: "1.5",
      regions: ["unknown-region"],
    });
    assert.equal(badValues.valid, false);
    assert.match(badValues.errors.service!, /format/);
    assert.match(badValues.errors.replicas!, /increments of 1/);
    assert.match(badValues.errors.regions!, /Invalid option/);

    const goodValues = {
      service: "api-prod",
      replicas: "3",
      regions: ["iad", "fra"],
    };
    const valid = validateInputFormValues(parsed.spec.fields, goodValues);
    assert.equal(valid.valid, true);
    assert.deepEqual(valid.errors, {});

    const serialized = serializeInputFormResponse(parsed.spec.fields, goodValues);
    assert.deepEqual(JSON.parse(serialized), {
      service: "api-prod",
      replicas: 3,
      regions: ["iad", "fra"],
    });

    const summary = parseInputFormResponseSummary(parsed.spec.fields, serialized);
    assert.deepEqual(summary, [
      { label: "Service Name", displayValue: "api-prod" },
      { label: "Replicas", displayValue: "3" },
      { label: "Regions", displayValue: "US East (iad1), EU Central (fra1)" },
    ]);
  });

  test("parses raw JSON form spec and falls back to null on plain prompts or forbidden keys", () => {
    const rawJson = JSON.stringify({
      prompt: "Pick count",
      form: {
        fields: [{ kind: "number", name: "count", label: "Count", min: 0 }],
      },
    });
    const parsed = parseInputFormSpec(rawJson);
    assert.ok(parsed);
    assert.equal(parsed.promptText, "Pick count");

    assert.equal(parseInputFormSpec("Just a plain question?"), null);
    assert.equal(
      parseInputFormSpec(
        JSON.stringify({
          fields: [{ kind: "text", name: "__proto__", label: "Bad" }],
        }),
      ),
      null,
    );
  });

  test("handles invalid regex pattern safely without throwing", () => {
    const res = validateInputFormValues(
      [
        {
          kind: "text",
          name: "code",
          label: "Code",
          pattern: "[unclosed",
        },
      ],
      { code: "abc" },
    );
    assert.equal(res.valid, false);
    assert.match(res.errors.code!, /invalid validation pattern/i);
  });
});
