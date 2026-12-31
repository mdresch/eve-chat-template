import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { reconcilePerModelUsage } from "../telemetry/model-usage.ts";

describe("telemetry/model-usage", () => {
  it("reconciles mixed-model LLM and embedding costs separately per model ID", () => {
    const report = reconcilePerModelUsage([
      {
        modelId: "anthropic/claude-sonnet-5",
        kind: "llm",
        promptTokens: 1_000_000,
        cacheReadTokens: 500_000,
        completionTokens: 100_000,
        reasoningTokens: 50_000,
        durationMs: 1200,
      },
      {
        modelId: "google/gemini-2.5-flash",
        kind: "llm",
        promptTokens: 1_000_000,
        completionTokens: 200_000,
        durationMs: 400,
      },
      {
        modelId: "openai/text-embedding-3-small",
        kind: "embedding",
        embeddingTokens: 2_000_000,
        durationMs: 150,
      },
      {
        modelId: "custom/unknown-model",
        kind: "llm",
        promptTokens: 10_000,
      },
    ]);

    // Sonnet: 0.5M * $3 + 0.5M * $0.3 + 0.15M * $15 = 1.5 + 0.15 + 2.25 = $3.90
    // Flash: 1M * $0.3 + 0.2M * $2.5 = 0.3 + 0.5 = $0.80
    // Embedding: 2M * $0.02 = $0.04
    assert.equal(report.totalLlmCostUsd, 4.7);
    assert.equal(report.totalEmbeddingCostUsd, 0.04);
    assert.equal(report.totalCostUsd, 4.74);
    assert.deepEqual(report.unratedModelIds, ["custom/unknown-model"]);
    assert.equal(report.byModel.length, 4);
  });
});
