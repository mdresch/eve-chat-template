import { createHash } from "node:crypto";
import {
  DEFAULT_MODEL_RATES_PER_1M,
  reconcilePerModelUsage,
  type ModelRateCard,
  type ModelUsageEntry,
  type ModelUsageKind,
  type ReconciledUsageReport,
} from "./model-usage.ts";

export { DEFAULT_MODEL_RATES_PER_1M, reconcilePerModelUsage };

export type TaskTierKind =
  | "classification"
  | "extraction"
  | "summarization"
  | "reasoning"
  | "coding";

export type WorkspaceModelPolicyLike = {
  readonly defaultModel?: string;
  readonly fastModel?: string;
  readonly maxTokensPerTurn?: number;
};

export function selectModelForTaskTier(
  taskKind: TaskTierKind,
  workspacePolicy?: WorkspaceModelPolicyLike | null,
): string {
  const fastModel = workspacePolicy?.fastModel?.trim() || "google/gemini-2.5-flash";
  const defaultModel =
    workspacePolicy?.defaultModel?.trim() || "anthropic/claude-sonnet-5";

  switch (taskKind) {
    case "classification":
    case "extraction":
    case "summarization":
      return fastModel;
    case "reasoning":
    case "coding":
      return defaultModel;
  }
}

export type RunBudgetCheckResult = {
  readonly allowed: boolean;
  readonly totalTokens: number;
  readonly totalCostUsd: number;
  readonly exceededReasons: readonly string[];
  readonly report: ReconciledUsageReport;
};

export function checkRunBudget(
  entries: readonly ModelUsageEntry[],
  limits: {
    readonly maxTokens: number;
    readonly maxCostUsd: number;
  },
  customRates?: Readonly<Record<string, ModelRateCard>>,
): RunBudgetCheckResult {
  const report = reconcilePerModelUsage(entries, customRates);
  let totalTokens = 0;
  for (const row of report.byModel) {
    totalTokens +=
      row.promptTokens +
      row.completionTokens +
      row.reasoningTokens +
      row.embeddingTokens;
  }

  const exceededReasons: string[] = [];
  if (totalTokens > limits.maxTokens) {
    exceededReasons.push(
      `Token cap exceeded: ${totalTokens} > ${limits.maxTokens}.`,
    );
  }
  if (report.totalCostUsd > limits.maxCostUsd) {
    exceededReasons.push(
      `Cost cap exceeded: $${report.totalCostUsd.toFixed(6)} > $${limits.maxCostUsd.toFixed(6)}.`,
    );
  }

  return {
    allowed: exceededReasons.length === 0,
    totalTokens,
    totalCostUsd: report.totalCostUsd,
    exceededReasons,
    report,
  };
}

export function buildPromptCacheKey(input: {
  readonly systemPrompt: string;
  readonly instructionsMd?: string | null;
  readonly toolSchemasDigest?: string | null;
}): string {
  const canonical = JSON.stringify({
    systemPrompt: input.systemPrompt,
    instructionsMd: input.instructionsMd ?? "",
    toolSchemasDigest: input.toolSchemasDigest ?? "",
  });
  return `pcache_${createHash("sha256").update(canonical).digest("hex").slice(0, 32)}`;
}

/**
 * Deduplicates concurrent in-flight calls sharing the same cache key and
 * optionally caches settled values for `ttlMs`.
 */
export class SingleFlightCache<T> {
  private readonly inflight = new Map<string, Promise<T>>();
  private readonly values = new Map<string, { value: T; expiresAt: number }>();

  async run(key: string, fn: () => Promise<T>, ttlMs = 0): Promise<T> {
    if (ttlMs > 0) {
      const hit = this.values.get(key);
      if (hit && hit.expiresAt > Date.now()) {
        return hit.value;
      }
    }
    const existing = this.inflight.get(key);
    if (existing) {
      return existing;
    }

    const promise = fn()
      .then((value) => {
        if (ttlMs > 0) {
          this.values.set(key, { value, expiresAt: Date.now() + ttlMs });
        }
        return value;
      })
      .finally(() => {
        this.inflight.delete(key);
      });

    this.inflight.set(key, promise);
    return promise;
  }
}

export type GatewayBillingLine = {
  readonly modelId: string;
  readonly kind: ModelUsageKind;
  readonly billedUsd: number;
};

export type GatewayReconciliationRow = {
  readonly modelId: string;
  readonly kind: ModelUsageKind;
  readonly estimatedUsd: number;
  readonly billedUsd: number;
  readonly varianceUsd: number;
};

export function reconcileGatewayBilling(
  localEntries: readonly ModelUsageEntry[],
  gatewayLines: readonly GatewayBillingLine[],
  customRates?: Readonly<Record<string, ModelRateCard>>,
): {
  readonly rows: readonly GatewayReconciliationRow[];
  readonly totalEstimatedUsd: number;
  readonly totalBilledUsd: number;
  readonly totalVarianceUsd: number;
  readonly unratedModelIds: readonly string[];
} {
  const report = reconcilePerModelUsage(localEntries, customRates);
  const keys = new Map<string, { modelId: string; kind: ModelUsageKind; estimated: number; billed: number }>();

  for (const row of report.byModel) {
    const key = `${row.kind}:${row.modelId}`;
    keys.set(key, {
      modelId: row.modelId,
      kind: row.kind,
      estimated: row.estimatedCostUsd,
      billed: 0,
    });
  }

  for (const line of gatewayLines) {
    const key = `${line.kind}:${line.modelId}`;
    const bucket = keys.get(key) ?? {
      modelId: line.modelId,
      kind: line.kind,
      estimated: 0,
      billed: 0,
    };
    bucket.billed += line.billedUsd;
    keys.set(key, bucket);
  }

  const rows: GatewayReconciliationRow[] = [];
  let totalEstimatedUsd = 0;
  let totalBilledUsd = 0;

  for (const bucket of keys.values()) {
    const estimatedUsd = Number(bucket.estimated.toFixed(6));
    const billedUsd = Number(bucket.billed.toFixed(6));
    const varianceUsd = Number((billedUsd - estimatedUsd).toFixed(6));
    totalEstimatedUsd += estimatedUsd;
    totalBilledUsd += billedUsd;
    rows.push({
      modelId: bucket.modelId,
      kind: bucket.kind,
      estimatedUsd,
      billedUsd,
      varianceUsd,
    });
  }

  rows.sort((a, b) => a.modelId.localeCompare(b.modelId));
  return {
    rows,
    totalEstimatedUsd: Number(totalEstimatedUsd.toFixed(6)),
    totalBilledUsd: Number(totalBilledUsd.toFixed(6)),
    totalVarianceUsd: Number((totalBilledUsd - totalEstimatedUsd).toFixed(6)),
    unratedModelIds: report.unratedModelIds,
  };
}

export function buildRfc3161AnchorReceipt(input: {
  readonly tenantId: string;
  readonly headSeq: number;
  readonly headEventHash: string;
  readonly tsaUrl: string;
  readonly tstDigestHex: string;
  readonly serialNumber?: string;
  readonly genTime?: string;
}): Readonly<Record<string, unknown>> {
  return {
    standard: "RFC3161",
    tenantId: input.tenantId,
    headSeq: input.headSeq,
    headEventHash: input.headEventHash,
    tsaUrl: input.tsaUrl,
    tstDigestHex: input.tstDigestHex,
    serialNumber:
      input.serialNumber ??
      createHash("sha256")
        .update(`${input.tenantId}:${input.headSeq}:${input.headEventHash}`)
        .digest("hex")
        .slice(0, 24),
    genTime: input.genTime ?? new Date().toISOString(),
  };
}
