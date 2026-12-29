import assert from "node:assert/strict";
import test, { describe } from "node:test";
import {
  countDocumentWords,
  deriveDocumentTitleFromMarkdown,
  extractDocumentHeadings,
  htmlToDocumentMarkdown,
  markdownToDocumentHtml,
} from "../canvas/document-markdown.ts";

describe("lib/canvas/document-markdown", () => {
  test("converts headings, formatting, lists, tasks, tables, blockquotes, and code blocks", () => {
    const markdown = [
      "# Project Charter",
      "",
      "This has **bold**, *italic*, ~~strike~~, `code`, and [link](https://example.com).",
      "",
      "- [x] Done task",
      "- [ ] Open task",
      "",
      "- Bullet one",
      "- Bullet two",
      "",
      "1. First",
      "2. Second",
      "",
      "| Col A | Col B |",
      "| --- | --- |",
      "| 1 | 2 |",
      "",
      "> Important quote",
      "",
      "```ts",
      "const x = 1;",
      "```",
    ].join("\n");

    const html = markdownToDocumentHtml(markdown);
    assert.ok(html.includes("<h1>Project Charter</h1>"));
    assert.ok(html.includes("<strong>bold</strong>"));
    assert.ok(html.includes("<em>italic</em>"));
    assert.ok(html.includes("<s>strike</s>"));
    assert.ok(html.includes("<code>code</code>"));
    assert.ok(html.includes('<a href="https://example.com">link</a>'));
    assert.ok(html.includes('data-type="taskList"'));
    assert.ok(html.includes('data-checked="true"'));
    assert.ok(html.includes("<table>"));
    assert.ok(html.includes("<blockquote>"));
    assert.ok(html.includes('class="language-ts"'));

    const roundTrip = htmlToDocumentMarkdown(html);
    assert.ok(roundTrip.includes("# Project Charter"));
    assert.ok(roundTrip.includes("- [x] Done task"));
    assert.ok(roundTrip.includes("- [ ] Open task"));
    assert.ok(roundTrip.includes("| Col A | Col B |"));
    assert.ok(roundTrip.includes("```ts\nconst x = 1;\n```"));
  });

  test("escapes raw HTML and rejects unsafe link schemes", () => {
    const html = markdownToDocumentHtml(
      '<script>alert(1)</script> [bad](javascript:alert(1))',
    );
    assert.ok(!html.includes("<script>"));
    assert.ok(html.includes("&lt;script&gt;"));
    assert.ok(!html.includes("javascript:"));
  });

  test("extracts headings ignoring code fences, counts words, and derives title", () => {
    const md = [
      "# Main Title",
      "```md",
      "# Not a heading",
      "```",
      "## Section One",
      "Hello world from eve.",
    ].join("\n");

    const headings = extractDocumentHeadings(md);
    assert.deepEqual(
      headings.map((h) => ({ level: h.level, text: h.text })),
      [
        { level: 1, text: "Main Title" },
        { level: 2, text: "Section One" },
      ],
    );
    assert.equal(deriveDocumentTitleFromMarkdown(md), "Main Title");
    assert.equal(deriveDocumentTitleFromMarkdown("", "Fallback"), "Fallback");
    assert.ok(countDocumentWords(md).words >= 6);
  });
});
