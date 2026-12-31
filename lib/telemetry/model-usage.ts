export type ModelUsageKind = "llm" | "embedding";

export type ModelRateCard = {
  readonly inputPer1M: number;
  readonly outputPer1M: number;
  readonly cacheReadPer1M?: number;
};

export type ModelUsageEntry = {
  readonly modelId: string;
  readonly kind: ModelUsageKind;
  readonly promptTokens?: number;
  readonly completionTokens?: number;
  readonly reasoningTokens?: number;
  readonly cacheReadTokens?: number;
  readonly embeddingTokens?: number;
  readonly durationMs?: number;
  readonly userId?: string;
  readonly workspaceId?: string | null;
};

export type ModelCostSummary = {
  readonly modelId: string;
  readonly kind: ModelUsageKind;
  readonly calls: number;
  readonly promptTokens: number;
  readonly completionTokens: number;
  readonly reasoningTokens: number;
  readonly cacheReadTokens: number;
  readonly embeddingTokens: number;
  readonly totalDurationMs: number;
  readonly estimatedCostUsd: number;
  readonly rateMatched: boolean;
};

export type ReconciledUsageReport = {
  readonly byModel: readonly ModelCostSummary[];
  readonly totalLlmCostUsd: number;
  readonly totalEmbeddingCostUsd: number;
  readonly totalCostUsd: number;
  readonly unratedModelIds: readonly string[];
};

export const DEFAULT_MODEL_RATES_PER_1M: Readonly<Record<string, ModelRateCard>> = {
  "anthropic/claude-sonnet-5": { inputPer1M: 3.0, outputPer1M: 15.0, cacheReadPer1M: 0.3 },
  "claude-sonnet-5": { inputPer1M: 3.0, outputPer1M: 15.0, cacheReadPer1M: 0.3 },
  "google/gemini-2.5-flash": { inputPer1M: 0.3, outputPer1M: 2.5, cacheReadPer1M: 0.075 },
  "google/gemini-2.5-pro": { inputPer1M: 1.25, outputPer1M: 10.0, cacheReadPer1M: 0.3125 },
  "openai/text-embedding-3-small": { inputPer1M: 0.02, outputPer1M: 0 },
  "openai/text-embedding-3-large": { inputPer1M: 0.13, outputPer1M: 0 },
  "google/text-embedding-004": { inputPer1M: 0.02, outputPer1M: 0 },
};

/**
 * Reconciles mixed-model LLM and RAG embedding usage **per model ID** so a
 * single last-model rate is never extrapolated across heterogeneous calls.
 */
export function reconcilePerModelUsage(
  entries: readonly ModelUsageEntry[],
  customRates?: Readonly<Record<string, ModelRateCard>>,
): ReconciledUsageReport {
  const rateBook: Record<string, ModelRateCard> = {
    ...DEFAULT_MODEL_RATES_PER_1M,
    ...(customRates ?? {}),
  };

  const map = new Map<
    string,
    {
      modelId: string;
      kind: ModelUsageKind;
      calls: number;
      promptTokens: number;
      completionTokens: number;
      reasoningTokens: number;
      cacheReadTokens: number;
      embeddingTokens: number;
      totalDurationMs: number;
      estimatedCostUsd: number;
      rateMatched: boolean;
    }
  >();

  for (const entry of entries) {
    const key = `${entry.kind}:${entry.modelId}`;
    const bucket = map.get(key) ?? {
      modelId: entry.modelId,
      kind: entry.kind,
      calls: 0,
      promptTokens: 0,
      completionTokens: 0,
      reasoningTokens: 0,
      cacheReadTokens: 0,
      embeddingTokens: 0,
      totalDurationMs: 0,
      estimatedCostUsd: 0,
      rateMatched: Boolean(rateBook[entry.modelId]),
    };

    const prompt = entry.promptTokens ?? 0;
    const completion = entry.completionTokens ?? 0;
    const reasoning = entry.reasoningTokens ?? 0;
    const cacheRead = entry.cacheReadTokens ?? 0;
    const embedding = entry.embeddingTokens ?? 0;

    bucket.calls += 1;
    bucket.promptTokens += prompt;
    bucket.completionTokens += completion;
    bucket.reasoningTokens += reasoning;
    bucket.cacheReadTokens += cacheRead;
    bucket.embeddingTokens += embedding;
    bucket.totalDurationMs += entry.durationMs ?? 0;

    const rate = rateBook[entry.modelId];
    if (rate) {
      if (entry.kind === "embedding") {
        bucket.estimatedCostUsd += (embedding / 1_000_000) * rate.inputPer1M;
      } else {
        const billableInput = Math.max(0, prompt - cacheRead);
        const cacheRate = rate.cacheReadPer1M ?? rate.inputPer1M;
        bucket.estimatedCostUsd +=
          (billableInput / 1_000_000) * rate.inputPer1M +
          (cacheRead / 1_000_000) * cacheRate +
          ((completion + reasoning) / 1_000_000) * rate.outputPer1M;
      }
    }

    map.set(key, bucket);
  }

  const byModel: ModelCostSummary[] = [];
  let totalLlmCostUsd = 0;
  let totalEmbeddingCostUsd = 0;
  const unratedModelIds: string[] = [];

  for (const bucket of map.values()) {
    const rounded = Number(bucket.estimatedCostUsd.toFixed(6));
    byModel.push({ ...bucket, estimatedCostUsd: rounded });
    if (bucket.kind === "embedding") {
      totalEmbeddingCostUsd += bucket.estimatedCostUsd;
    } else {
      totalLlmCostUsd += bucket.estimatedCostUsd;
    }
    if (!bucket.rateMatched) {
      unratedModelIds.push(bucket.modelId);
    }
  }

  byModel.sort((a, b) => a.modelId.localeCompare(b.modelId));

  return {
    byModel,
    totalLlmCostUsd: Number(totalLlmCostUsd.toFixed(6)),
    totalEmbeddingCostUsd: Number(totalEmbeddingCostUsd.toFixed(6)),
    totalCostUsd: Number((totalLlmCostUsd + totalEmbeddingCostUsd).toFixed(6)),
    unratedModelIds: [...new Set(unratedModelIds)],
  };
}
