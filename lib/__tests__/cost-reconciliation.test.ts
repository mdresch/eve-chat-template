import assert from "node:assert/strict";
import test from "node:test";
import {
  SingleFlightCache,
  buildPromptCacheKey,
  buildRfc3161AnchorReceipt,
  checkRunBudget,
  reconcileGatewayBilling,
  selectModelForTaskTier,
} from "../telemetry/cost-reconciliation.ts";

test("selectModelForTaskTier routes lightweight tasks to fast tier", () => {
  assert.equal(
    selectModelForTaskTier("classification"),
    "google/gemini-2.5-flash",
  );
  assert.equal(
    selectModelForTaskTier("summarization"),
    "google/gemini-2.5-flash",
  );
  assert.equal(
    selectModelForTaskTier("coding"),
    "anthropic/claude-sonnet-5",
  );
  assert.equal(
    selectModelForTaskTier("reasoning", { defaultModel: "google/gemini-2.5-pro" }),
    "google/gemini-2.5-pro",
  );
});

test("checkRunBudget reconciles mixed-model LLM and embedding spend and enforces caps", () => {
  const entries = [
    {
      modelId: "anthropic/claude-sonnet-5",
      kind: "llm" as const,
      promptTokens: 100_000,
      cacheReadTokens: 50_000,
      completionTokens: 10_000,
      reasoningTokens: 5_000,
    },
    {
      modelId: "openai/text-embedding-3-small",
      kind: "embedding" as const,
      embeddingTokens: 200_000,
    },
  ];

  const under = checkRunBudget(entries, { maxTokens: 500_000, maxCostUsd: 1.0 });
  assert.equal(under.allowed, true);
  assert.ok(under.report.totalLlmCostUsd > 0);
  assert.ok(under.report.totalEmbeddingCostUsd > 0);

  const over = checkRunBudget(entries, { maxTokens: 100_000, maxCostUsd: 0.05 });
  assert.equal(over.allowed, false);
  assert.equal(over.exceededReasons.length, 2);
});

test("SingleFlightCache deduplicates concurrent calls sharing a prompt cache key", async () => {
  const cache = new SingleFlightCache<string>();
  const key = buildPromptCacheKey({
    systemPrompt: "sys",
    instructionsMd: "rules",
    toolSchemasDigest: "v1",
  });
  let calls = 0;

  const [a, b, c] = await Promise.all([
    cache.run(key, async () => {
      calls += 1;
      await new Promise((r) => setTimeout(r, 20));
      return "ok";
    }, 5_000),
    cache.run(key, async () => {
      calls += 1;
      return "should-not-run";
    }, 5_000),
    cache.run(key, async () => {
      calls += 1;
      return "should-not-run";
    }, 5_000),
  ]);

  assert.equal(calls, 1);
  assert.equal(a, "ok");
  assert.equal(b, "ok");
  assert.equal(c, "ok");
});

test("reconcileGatewayBilling and buildRfc3161AnchorReceipt produce exact variances and receipts", () => {
  const recon = reconcileGatewayBilling(
    [
      {
        modelId: "google/gemini-2.5-flash",
        kind: "llm",
        promptTokens: 1_000_000,
        completionTokens: 0,
      },
    ],
    [
      {
        modelId: "google/gemini-2.5-flash",
        kind: "llm",
        billedUsd: 0.32,
      },
    ],
  );
  assert.equal(recon.totalEstimatedUsd, 0.3);
  assert.equal(recon.totalBilledUsd, 0.32);
  assert.equal(recon.totalVarianceUsd, 0.02);

  const receipt = buildRfc3161AnchorReceipt({
    tenantId: "u1",
    headSeq: 42,
    headEventHash: "abc123",
    tsaUrl: "https://tsa.example.com",
    tstDigestHex: "deadbeef",
  });
  assert.equal(receipt.standard, "RFC3161");
  assert.equal(receipt.headSeq, 42);
  assert.ok(typeof receipt.serialNumber === "string" && receipt.serialNumber.length > 0);
});
