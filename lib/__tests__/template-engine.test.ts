import assert from "node:assert/strict";
import test, { describe } from "node:test";
import type { SessionStreamEvent } from "eve/client";
import {
  BUILTIN_TEMPLATE_BLOCKS,
  buildTemplateContext,
  mergeTemplatePartials,
  parseTemplate,
  renderTemplate,
} from "../templates/index.ts";

describe("lib/templates/engine", () => {
  test("interpolates variables, dotted paths, array indexes, and ignores comments", () => {
    const result = renderTemplate(
      "{{! greeting }}Hello {{user.name}}, first item is {{items.0.title}}.",
      {
        user: { name: "Ada" },
        items: [{ title: "Write tests" }],
      },
    );

    assert.equal(result.output, "Hello Ada, first item is Write tests.");
    assert.deepEqual(result.diagnostics, []);
    assert.deepEqual(result.referencedVariables, ["user.name", "items.0.title"]);
    assert.deepEqual(result.referencedPartials, []);
  });

  test("blocks prototype-pollution segments in all modes", () => {
    const cases = [
      "{{user.__proto__.polluted}}",
      "{{constructor.prototype.x}}",
      "{{#if __proto__}}bad{{/if}}",
      "{{#each constructor.items}}bad{{/each}}",
    ];

    for (const template of cases) {
      const lenient = renderTemplate(template, { user: {} }, { mode: "lenient" });
      assert.ok(
        lenient.diagnostics.some(
          (d) => d.code === "FORBIDDEN_PATH" && d.severity === "error",
        ),
        `Expected FORBIDDEN_PATH error for ${template}`,
      );
      assert.equal(lenient.output, "");
    }
  });

  test("applies filters, chained pipelines, and quoted args containing delimiters", () => {
    const result = renderTemplate(
      [
        "{{name | trim | upper}}",
        "{{name | trim | lower}}",
        "{{bio | truncate:5}}",
        '{{missing | default:"fallback | }} value"}}',
        '{{tags | join:" / "}}',
      ].join("\n"),
      {
        name: "  Eve  ",
        bio: "hello world",
        tags: ["ts", "eve", "next"],
      },
      { mode: "strict" },
    );

    assert.equal(
      result.output,
      "EVE\neve\nhello…\nfallback | }} value\nts / eve / next",
    );
    assert.deepEqual(result.diagnostics, []);
  });

  test("reports invalid truncate argument and unknown filter severity by mode", () => {
    const invalidTruncate = renderTemplate("{{text | truncate:abc}}", {
      text: "hello",
    });
    assert.ok(
      invalidTruncate.diagnostics.some(
        (d) => d.code === "SYNTAX_ERROR" && d.severity === "error",
      ),
    );

    const lenient = renderTemplate(
      "{{text | mystery}}",
      { text: "hello" },
      { mode: "lenient" },
    );
    assert.equal(lenient.output, "hello");
    assert.equal(lenient.diagnostics[0]?.code, "UNKNOWN_FILTER");
    assert.equal(lenient.diagnostics[0]?.severity, "warning");

    const strict = renderTemplate(
      "{{text | mystery}}",
      { text: "hello" },
      { mode: "strict" },
    );
    assert.equal(strict.diagnostics[0]?.code, "UNKNOWN_FILTER");
    assert.equal(strict.diagnostics[0]?.severity, "error");
  });

  test("evaluates #if, else, and #unless with expected truthiness rules", () => {
    const source = [
      "{{#if flag}}yes{{else}}no{{/if}}",
      "{{#if blank}}yes{{else}}blank-falsy{{/if}}",
      "{{#if emptyArr}}yes{{else}}empty-falsy{{/if}}",
      "{{#unless missing}}absent{{/unless}}",
      "{{#if nested}}{{#if inner}}both{{/if}}{{/if}}",
    ].join("|");

    const result = renderTemplate(
      source,
      { flag: true, blank: "   ", emptyArr: [], nested: true, inner: 1 },
      { mode: "strict" },
    );

    assert.equal(result.output, "yes|blank-falsy|empty-falsy|absent|both");
    assert.deepEqual(result.diagnostics, []);
  });

  test("iterates #each with this, @index, @first, @last, outer scope, and else branch", () => {
    const source =
      "{{#each files}}{{@index}}:{{user}}:{{this.path}}{{#if @first}}(first){{/if}}{{#if @last}}(last){{/if}};{{else}}none{{/each}}";

    const populated = renderTemplate(source, {
      user: "ada",
      files: [{ path: "a.ts" }, { path: "b.ts" }],
    });
    assert.equal(populated.output, "0:ada:a.ts(first);1:ada:b.ts(last);");
    assert.deepEqual(populated.referencedVariables, ["files", "user"]);

    const empty = renderTemplate(source, { user: "ada", files: [] });
    assert.equal(empty.output, "none");
  });

  test("enforces maxIterations guard on #each loops", () => {
    const items = [1, 2, 3, 4, 5];
    const lenient = renderTemplate(
      "{{#each items}}{{this}}{{/each}}",
      { items },
      { maxIterations: 3, mode: "lenient" },
    );
    assert.equal(lenient.output, "123");
    assert.ok(
      lenient.diagnostics.some(
        (d) => d.code === "MAX_ITERATIONS_EXCEEDED" && d.severity === "warning",
      ),
    );

    const strict = renderTemplate(
      "{{#each items}}{{this}}{{/each}}",
      { items },
      { maxIterations: 3, mode: "strict" },
    );
    assert.ok(
      strict.diagnostics.some(
        (d) => d.code === "MAX_ITERATIONS_EXCEEDED" && d.severity === "error",
      ),
    );
  });

  test("renders partials with arguments, built-in blocks, and detects cycles and max depth", () => {
    const partials = mergeTemplatePartials({
      greeting: "Hi {{who}} ({{> badge label=\"ok\"}})",
      badge: "[{{label}}]",
      cycle_a: "{{> cycle_b}}",
      cycle_b: "{{> cycle_a}}",
    });

    const ok = renderTemplate(
      '{{> greeting who=user.name}}\n{{> file_changes_list}}',
      {
        user: { name: "Grace" },
        files: [{ path: "lib/templates/engine.ts", status: "added" }],
      },
      { partials },
    );

    assert.equal(
      ok.output,
      "Hi Grace ([ok])\n### File Changes\n- `lib/templates/engine.ts` (added)",
    );
    assert.ok(ok.referencedPartials.includes("greeting"));
    assert.ok(ok.referencedPartials.includes("badge"));
    assert.ok(ok.referencedPartials.includes("file_changes_list"));

    const cycle = renderTemplate("{{> cycle_a}}", {}, { partials });
    assert.ok(
      cycle.diagnostics.some(
        (d) => d.code === "PARTIAL_CYCLE_DETECTED" && d.severity === "error",
      ),
    );

    const depth = renderTemplate(
      "{{> greeting who=\"x\"}}",
      {},
      { partials, maxPartialDepth: 1 },
    );
    assert.ok(
      depth.diagnostics.some(
        (d) => d.code === "PARTIAL_CYCLE_DETECTED" && d.severity === "error",
      ),
    );

    const unknown = renderTemplate("{{> does_not_exist}}", {}, { partials });
    assert.ok(
      unknown.diagnostics.some(
        (d) => d.code === "UNKNOWN_PARTIAL" && d.severity === "warning",
      ),
    );

    const builtinNames = Object.keys(BUILTIN_TEMPLATE_BLOCKS);
    assert.ok(builtinNames.includes("tool_usage_instructions"));
    assert.ok(builtinNames.includes("error_summary"));
    assert.ok(builtinNames.includes("file_changes_list"));
    assert.ok(builtinNames.includes("next_steps_hint"));
  });

  test("mergeTemplatePartials ignores forbidden keys and overrides built-ins cleanly", () => {
    const evil = JSON.parse('{"__proto__":"bad","error_summary":"custom"}') as Record<
      string,
      string
    >;
    const merged = mergeTemplatePartials(evil);
    assert.equal(merged.error_summary, "custom");
    assert.equal(Object.prototype.hasOwnProperty.call(merged, "__proto__"), false);
  });

  test("reports syntax errors and unclosed blocks with accurate line and column", () => {
    const unclosedBlock = parseTemplate("line1\n  {{#if ok}}\nhello");
    const diag = unclosedBlock.diagnostics.find((d) => d.code === "UNCLOSED_BLOCK");
    assert.ok(diag);
    assert.equal(diag.line, 2);
    assert.equal(diag.column, 3);

    const mismatched = parseTemplate("{{#if ok}}hi{{/each}}");
    assert.ok(mismatched.diagnostics.some((d) => d.code === "SYNTAX_ERROR"));

    const unclosedTag = parseTemplate("a\nb {{foo");
    const tagDiag = unclosedTag.diagnostics.find((d) => d.code === "SYNTAX_ERROR");
    assert.ok(tagDiag);
    assert.equal(tagDiag.line, 2);
    assert.equal(tagDiag.column, 3);
  });

  test("distinguishes lenient vs strict diagnostics for missing variables", () => {
    const lenient = renderTemplate("Hi {{user.name}}", {}, { mode: "lenient" });
    assert.equal(lenient.output, "Hi ");
    assert.equal(lenient.diagnostics[0]?.code, "UNKNOWN_VARIABLE");
    assert.equal(lenient.diagnostics[0]?.severity, "warning");

    const strict = renderTemplate("Hi {{user.name}}", {}, { mode: "strict" });
    assert.equal(strict.diagnostics[0]?.code, "UNKNOWN_VARIABLE");
    assert.equal(strict.diagnostics[0]?.severity, "error");
  });
});

describe("lib/templates/context", () => {
  test("builds context from viewer, chat, events, connections, and strips forbidden param keys", () => {
    const longOutput = "x".repeat(600);
    const events = [
      {
        type: "delivery.consumed",
        data: {
          deliveryId: "d1",
          turnId: "t1",
          parts: [{ kind: "text", text: "Check status" }],
        },
        meta: { at: "2026-12-30T00:00:00.000Z", position: { line: 0, index: 0 } },
      },
      {
        type: "call.requested",
        data: {
          callId: "c1",
          owner: { runId: "r1" },
          capability: { kind: "tool", name: "bash" },
          input: {},
        },
        meta: { at: "2026-12-30T00:00:00.000Z", position: { line: 1, index: 0 } },
      },
      {
        type: "call.settled",
        data: {
          callId: "c1",
          outcome: "completed",
          output: longOutput,
        },
        meta: { at: "2026-12-30T00:00:00.000Z", position: { line: 2, index: 0 } },
      },
      {
        type: "call.requested",
        data: {
          callId: "c2",
          owner: { runId: "r1" },
          capability: { kind: "skill", name: "deploy_guide" },
          input: {},
        },
        meta: { at: "2026-12-30T00:00:00.000Z", position: { line: 3, index: 0 } },
      },
      {
        type: "call.settled",
        data: {
          callId: "c2",
          outcome: "failed",
          error: { code: "ERR", message: "Skill missing" },
        },
        meta: { at: "2026-12-30T00:00:00.000Z", position: { line: 4, index: 0 } },
      },
      {
        type: "content.completed",
        data: {
          partId: "p1",
          kind: "text",
          phase: "reply",
          value: "Completed check.",
        },
        meta: { at: "2026-12-30T00:00:00.000Z", position: { line: 5, index: 0 } },
      },
    ] as SessionStreamEvent[];

    const params = JSON.parse(
      '{"target":"staging","__proto__":"evil","constructor":"evil"}',
    ) as Record<string, unknown>;

    const ctx = buildTemplateContext({
      viewer: { name: "Menno", email: "menno@example.com" },
      chat: { id: "chat-1", title: "Release prep" },
      events,
      enabledConnections: ["linear", "notion"],
      params,
    });

    assert.deepEqual(ctx.user, { name: "Menno", email: "menno@example.com" });
    assert.deepEqual(ctx.chat, { id: "chat-1", title: "Release prep" });
    assert.deepEqual(ctx.turn, {
      lastAssistantText: "Completed check.",
      messageCount: 2,
    });
    assert.deepEqual(ctx.tool_result, {
      summary: "Skill missing",
      lastToolName: "deploy_guide",
      status: "failed",
    });
    assert.deepEqual(ctx.connections, { enabled: ["linear", "notion"] });
    assert.equal(ctx.params.target, "staging");
    assert.equal(Object.prototype.hasOwnProperty.call(ctx.params, "__proto__"), false);
    assert.equal(
      Object.prototype.hasOwnProperty.call(ctx.params, "constructor"),
      false,
    );

    const truncatedCtx = buildTemplateContext({
      events: events.slice(0, 3),
    });
    assert.equal(truncatedCtx.tool_result.summary.length, 501);
    assert.ok(truncatedCtx.tool_result.summary.endsWith("…"));
    assert.equal(truncatedCtx.tool_result.lastToolName, "bash");
    assert.equal(truncatedCtx.tool_result.status, "completed");
  });
});
