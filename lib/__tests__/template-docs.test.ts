import assert from "node:assert/strict";
import test, { describe } from "node:test";
import {
  computeLineDiff,
  generateTemplatesDocumentation,
} from "../templates/docs.ts";

describe("lib/templates/docs", () => {
  test("returns helpful empty-state markdown when no templates are published", () => {
    const result = generateTemplatesDocumentation([]);
    assert.deepEqual(result.summaries, []);
    assert.match(result.markdown, /No published templates yet/i);
  });

  test("generates parameter table, detects undocumented variables, lists partials and tool calls", () => {
    const result = generateTemplatesDocumentation([
      {
        name: "Release Note",
        slug: "release-note",
        category: "engineering",
        description: "Drafts a release note from recent changes.",
        versionNumber: 2,
        body: [
          "Hello {{user.name}}, preparing release {{version}} for {{extra_flag}}.",
          "Chat: {{chat.title}} | Tool: {{tool_result.summary}}",
          "{{> file_changes_list}}",
        ].join("\n"),
        parametersSchema: [
          {
            name: "version",
            type: "string",
            required: true,
            default: "1.2.0",
            description: "Semantic version tag.",
          },
        ],
        toolCalls: [
          {
            toolName: "bash",
            description: "Collect git log",
            argsTemplate: { command: "git log -n 10" },
          },
        ],
      },
    ]);

    assert.equal(result.summaries.length, 1);
    const summary = result.summaries[0]!;
    assert.deepEqual(summary.undocumentedVariables, ["extra_flag"]);
    assert.deepEqual(summary.referencedPartials, ["file_changes_list"]);
    assert.deepEqual(summary.toolCallNames, ["bash"]);

    assert.match(summary.markdown, /\| `version` \| `string` \| yes \| `1\.2\.0` \| Semantic version tag\. \|/);
    assert.match(summary.markdown, /Undocumented variables detected.*`extra_flag`/);
    assert.match(summary.markdown, /### Partials Referenced/);
    assert.match(summary.markdown, /- `file_changes_list`/);
    assert.match(summary.markdown, /### Declared Tool Calls/);
    assert.match(summary.markdown, /- `bash` \(args: `command`\) — Collect git log/);
    assert.match(summary.markdown, /### Example Rendered Output/);
    assert.match(summary.markdown, /preparing release 1\.2\.0/);
  });
});

describe("computeLineDiff", () => {
  test("computes same, added, removed, and modified lines", () => {
    assert.deepEqual(computeLineDiff("a\nb", "a\nb"), [
      { kind: "same", text: "a" },
      { kind: "same", text: "b" },
    ]);

    assert.deepEqual(computeLineDiff("a\nb\nc", "a\nB\nc\nd"), [
      { kind: "same", text: "a" },
      { kind: "removed", text: "b" },
      { kind: "added", text: "B" },
      { kind: "same", text: "c" },
      { kind: "added", text: "d" },
    ]);
  });
});
