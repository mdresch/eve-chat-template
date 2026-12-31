import {
  evaluateMultiAgentGraduation,
  summarizeEvalRun,
  type EvalCaseResult,
} from "../lib/evals/benchmark.ts";

export function runWorkspaceResearchBenchmark() {
  const singleCases: EvalCaseResult[] = [
    {
      caseId: "multi-source-q1-brief",
      qualityScore: 0.74,
      firstPassSuccess: true,
      requiredManualIntervention: false,
      durationMs: 14_200,
      usageEntries: [
        {
          modelId: "anthropic/claude-sonnet-5",
          kind: "llm",
          promptTokens: 18_000,
          completionTokens: 2_400,
          cacheReadTokens: 6_000,
        },
        {
          modelId: "openai/text-embedding-3-small",
          kind: "embedding",
          embeddingTokens: 24_000,
        },
      ],
    },
    {
      caseId: "vendor-comparison-matrix",
      qualityScore: 0.68,
      firstPassSuccess: false,
      requiredManualIntervention: true,
      durationMs: 19_500,
      usageEntries: [
        {
          modelId: "anthropic/claude-sonnet-5",
          kind: "llm",
          promptTokens: 22_000,
          completionTokens: 3_100,
        },
        {
          modelId: "openai/text-embedding-3-small",
          kind: "embedding",
          embeddingTokens: 30_000,
        },
      ],
    },
    {
      caseId: "policy-compliance-cross-check",
      qualityScore: 0.72,
      firstPassSuccess: true,
      requiredManualIntervention: true,
      durationMs: 16_800,
      usageEntries: [
        {
          modelId: "anthropic/claude-sonnet-5",
          kind: "llm",
          promptTokens: 19_500,
          completionTokens: 2_600,
        },
        {
          modelId: "openai/text-embedding-3-small",
          kind: "embedding",
          embeddingTokens: 20_000,
        },
      ],
    },
  ];

  // Context-boundary parallel subagents route breadth-first source synthesis to
  // fast-tier gemini-2.5-flash and keep final synthesis on claude-sonnet-5.
  const parallelCases: EvalCaseResult[] = [
    {
      caseId: "multi-source-q1-brief",
      qualityScore: 0.89,
      firstPassSuccess: true,
      requiredManualIntervention: false,
      durationMs: 8_900,
      usageEntries: [
        {
          modelId: "google/gemini-2.5-flash",
          kind: "llm",
          promptTokens: 36_000,
          completionTokens: 4_500,
        },
        {
          modelId: "anthropic/claude-sonnet-5",
          kind: "llm",
          promptTokens: 14_000,
          completionTokens: 2_800,
          cacheReadTokens: 8_000,
        },
        {
          modelId: "openai/text-embedding-3-small",
          kind: "embedding",
          embeddingTokens: 40_000,
        },
      ],
    },
    {
      caseId: "vendor-comparison-matrix",
      qualityScore: 0.86,
      firstPassSuccess: true,
      requiredManualIntervention: false,
      durationMs: 10_400,
      usageEntries: [
        {
          modelId: "google/gemini-2.5-flash",
          kind: "llm",
          promptTokens: 44_000,
          completionTokens: 5_200,
        },
        {
          modelId: "anthropic/claude-sonnet-5",
          kind: "llm",
          promptTokens: 16_000,
          completionTokens: 3_100,
          cacheReadTokens: 9_000,
        },
        {
          modelId: "openai/text-embedding-3-small",
          kind: "embedding",
          embeddingTokens: 52_000,
        },
      ],
    },
    {
      caseId: "policy-compliance-cross-check",
      qualityScore: 0.88,
      firstPassSuccess: true,
      requiredManualIntervention: false,
      durationMs: 9_600,
      usageEntries: [
        {
          modelId: "google/gemini-2.5-flash",
          kind: "llm",
          promptTokens: 38_000,
          completionTokens: 4_100,
        },
        {
          modelId: "anthropic/claude-sonnet-5",
          kind: "llm",
          promptTokens: 15_000,
          completionTokens: 2_900,
          cacheReadTokens: 8_000,
        },
        {
          modelId: "openai/text-embedding-3-small",
          kind: "embedding",
          embeddingTokens: 36_000,
        },
      ],
    },
  ];

  const suiteName = "workspace-research-v1";
  const singleBaseline = summarizeEvalRun(suiteName, "single", singleCases);
  const multiAgentCandidate = summarizeEvalRun(
    suiteName,
    "parallel_subagents",
    parallelCases,
  );
  const graduation = evaluateMultiAgentGraduation({
    singleBaseline,
    multiAgentCandidate,
  });

  return {
    suiteName,
    singleBaseline,
    multiAgentCandidate,
    graduation,
  };
}
