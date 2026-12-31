import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  chunkMarkdownByHeadings,
  chunkPlainTextWithOverlap,
  chunkTabularRows,
  cosineSimilarity,
  evaluateParserChallengeSet,
  reciprocalRankFusion,
  scoreBm25Lexical,
} from "../attachments/chunking.ts";

describe("attachments/chunking", () => {
  it("preserves parent headings in Markdown chunk provenance metadata", () => {
    const md = `# Q1 Strategy\n\nOverview text.\n\n## Revenue\n\nARR grew 42% YoY.\n\n### Europe\n\nDACH led growth.`;
    const chunks = chunkMarkdownByHeadings(md, {
      documentTitle: "Q1 Plan",
      parserName: "markdown-headings",
    });
    assert.equal(chunks.length, 3);
    assert.deepEqual(chunks[0]?.metadata.parentHeadings, ["Q1 Strategy"]);
    assert.deepEqual(chunks[1]?.metadata.parentHeadings, ["Q1 Strategy", "Revenue"]);
    assert.deepEqual(chunks[2]?.metadata.parentHeadings, [
      "Q1 Strategy",
      "Revenue",
      "Europe",
    ]);
  });

  it("repeats table headers and computes numeric summary in tabular chunks", () => {
    const rows = Array.from({ length: 5 }, (_, idx) => [`Item ${idx + 1}`, (idx + 1) * 100]);
    const chunks = chunkTabularRows(
      { sheetName: "Forecast", headers: ["Item", "Amount"], rows },
      { documentTitle: "Budget.xlsx", parserName: "exceljs" },
      { rowsPerChunk: 2 },
    );
    assert.equal(chunks.length, 3);
    for (const chunk of chunks) {
      assert.ok(chunk.content.includes("| Item | Amount |"));
      assert.deepEqual(chunk.metadata.tableHeaders, ["Item", "Amount"]);
      assert.equal(chunk.metadata.sheetName, "Forecast");
    }
    const firstSummary = (chunks[0]?.structuredData?.numericSummary ?? {}) as Record<
      string,
      { sum: number; count: number }
    >;
    assert.equal(firstSummary.Amount?.sum, 300);
    assert.equal(firstSummary.Amount?.count, 2);
  });

  it("chunks plain text with overlap without losing tail content", () => {
    const text = Array.from({ length: 60 }, (_, i) => `Sentence number ${i} with details.`).join(
      " ",
    );
    const chunks = chunkPlainTextWithOverlap(
      text,
      { documentTitle: "Notes", parserName: "text" },
      { maxChars: 400, overlapRatio: 0.15 },
    );
    assert.ok(chunks.length > 3);
    assert.ok(chunks[chunks.length - 1]!.content.includes("Sentence number 59"));
  });

  it("scores BM25, cosine similarity, and RRF fusion", () => {
    assert.ok(
      scoreBm25Lexical("ifrs 18 revenue", "IFRS 18 revenue presentation changes") >
        scoreBm25Lexical("ifrs 18 revenue", "Unrelated holiday schedule"),
    );
    assert.ok(Math.abs(cosineSimilarity([1, 0], [1, 0]) - 1) < 1e-6);
    assert.equal(cosineSimilarity([1, 0], [0, 1]), 0);

    const fused = reciprocalRankFusion([
      [{ id: "a" }, { id: "b" }],
      [{ id: "b" }, { id: "c" }],
    ]);
    assert.ok((fused.get("b") ?? 0) > (fused.get("a") ?? 0));
    assert.ok((fused.get("a") ?? 0) > (fused.get("c") ?? 0));
  });

  it("evaluates internal parser challenge set across categories", () => {
    const report = evaluateParserChallengeSet("docling-local", [
      {
        id: "t1",
        category: "dense_table",
        expectedTerms: ["EBITDA", "2027", "EUR"],
        extractedText: "EBITDA margin 2027 in EUR",
        latencyMs: 420,
        costUsdPer1kPages: 0,
      },
      {
        id: "s1",
        category: "scan",
        expectedTerms: ["Signature", "Date"],
        extractedText: "Signed Date: 2026-12-31",
        latencyMs: 680,
        costUsdPer1kPages: 0,
      },
    ]);
    assert.equal(report.totalCases, 2);
    assert.equal(report.byCategory.dense_table, 1);
    assert.equal(report.byCategory.scan, 0.5);
    assert.equal(report.recallScore, 0.75);
  });
});
