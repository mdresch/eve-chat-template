import assert from "node:assert/strict";
import test from "node:test";
import {
  computeDeterministicIdempotencyKey,
  computeNextCronRunAt,
  evaluateCancellationContainment,
  executeCheckpointedJobSteps,
  mapJobStatusToActivityState,
  validateCronExpression,
  validateRunContract,
} from "../jobs/types.ts";

test("validateRunContract enforces positive bounds and defaults", () => {
  const valid = validateRunContract({
    workspaceScope: "ws-1",
    allowedConnections: ["Linear", "linear", "notion"],
    isolationClass: "untrusted_linux",
    maxTokens: 25_000,
    maxCostUsd: 1.5,
    maxIterations: 8,
  });
  assert.equal(valid.ok, true);
  if (valid.ok) {
    assert.deepEqual(valid.contract.allowedConnections, ["linear", "notion"]);
    assert.deepEqual(valid.contract.approvalGates, ["external_write", "publish"]);
  }

  assert.equal(validateRunContract({ maxCostUsd: -1 }).ok, false);
  assert.equal(validateRunContract({ maxTokens: 0 }).ok, false);
  assert.equal(validateRunContract({ maxIterations: 999 }).ok, false);
});

test("mapJobStatusToActivityState uses canonical SystemActivityState", () => {
  assert.equal(mapJobStatusToActivityState("queued"), "thinking");
  assert.equal(mapJobStatusToActivityState("running"), "executing_tool");
  assert.equal(mapJobStatusToActivityState("waiting_approval"), "waiting_approval");
  assert.equal(mapJobStatusToActivityState("failed", "transient_retry"), "recovering_error");
  assert.equal(mapJobStatusToActivityState("succeeded"), "finished");
  assert.equal(mapJobStatusToActivityState("cancelled"), "finished");
});

test("validateCronExpression and computeNextCronRunAt compute deterministic UTC times", () => {
  assert.equal(validateCronExpression("0 9 * * 1-5").ok, true);
  assert.equal(validateCronExpression("*/15 * * * *").ok, true);
  assert.equal(validateCronExpression("invalid cron").ok, false);
  assert.equal(validateCronExpression("60 9 * * *").ok, false);

  const next = computeNextCronRunAt("*/15 * * * *", new Date("2026-12-31T09:03:00Z"));
  assert.ok(next);
  assert.equal(next.toISOString(), "2026-12-31T09:15:00.000Z");
});

test("simulated mid-run crash resumes without re-billing completed LLM steps", async () => {
  let llmCalls = 0;
  const steps = [
    { stepKey: "draft", label: "Draft memo", kind: "llm" as const },
    { stepKey: "review", label: "Review memo", kind: "llm" as const },
  ];

  // First attempt completes step 1 then crashes on step 2.
  let savedCheckpoints: Awaited<ReturnType<typeof executeCheckpointedJobSteps>>["checkpoints"] = [];
  await assert.rejects(
    async () => {
      await executeCheckpointedJobSteps(
        { tenantId: "u1", jobId: "j1" },
        steps,
        async (step) => {
          llmCalls += 1;
          if (step.stepKey === "review") {
            throw new Error("Simulated transient crash");
          }
          savedCheckpoints = [
            {
              stepKey: step.stepKey,
              label: step.label,
              kind: step.kind,
              status: "completed",
              output: "draft v1",
              tokensBilled: 1200,
              costUsd: 0.015,
              completedAt: new Date().toISOString(),
            },
          ];
          return { output: "draft v1", tokensBilled: 1200, costUsd: 0.015 };
        },
      );
    },
    /Simulated transient crash/,
  );
  assert.equal(llmCalls, 2);

  // Resume from saved checkpoint: step 1 MUST be skipped (zero re-billed LLM calls).
  const resumed = await executeCheckpointedJobSteps(
    { tenantId: "u1", jobId: "j1" },
    steps,
    async (step) => {
      llmCalls += 1;
      return { output: `done:${step.stepKey}`, tokensBilled: 800, costUsd: 0.01 };
    },
    savedCheckpoints,
  );

  assert.equal(llmCalls, 3);
  assert.deepEqual(resumed.skippedStepKeys, ["draft"]);
  assert.deepEqual(resumed.newlyExecutedStepKeys, ["review"]);
  assert.equal(resumed.totalTokensBilled, 800);
  assert.equal(resumed.totalCostUsd, 0.01);
});

test("interrupted external-write reuses deterministic idempotency_key with zero duplicates", async () => {
  const remoteStore = new Map<string, { externalId: string }>();
  let crashedOnce = false;
  let remoteAttempts = 0;

  const steps = [
    {
      stepKey: "publish_pr",
      label: "Publish GitHub PR",
      kind: "external_write" as const,
      targetSystem: "github",
      actionDigest: "sha256:abc123",
    },
  ];

  const writeWithIdempotency = async (idempotencyKey: string) => {
    remoteAttempts += 1;
    if (!remoteStore.has(idempotencyKey)) {
      remoteStore.set(idempotencyKey, { externalId: `pr-${remoteStore.size + 1}` });
    }
    if (!crashedOnce) {
      crashedOnce = true;
      throw new Error("Network drop after remote commit");
    }
    return remoteStore.get(idempotencyKey)!;
  };

  await assert.rejects(async () => {
    await executeCheckpointedJobSteps({ tenantId: "u1", jobId: "j-pub" }, steps, async (_step, meta) => {
      assert.ok(meta.idempotencyKey);
      return { output: await writeWithIdempotency(meta.idempotencyKey) };
    });
  });

  const resumed = await executeCheckpointedJobSteps(
    { tenantId: "u1", jobId: "j-pub" },
    steps,
    async (_step, meta) => {
      assert.ok(meta.idempotencyKey);
      return { output: await writeWithIdempotency(meta.idempotencyKey) };
    },
  );

  const expectedKey = computeDeterministicIdempotencyKey({
    tenantId: "u1",
    jobId: "j-pub",
    stepKey: "publish_pr",
    targetSystem: "github",
    actionDigest: "sha256:abc123",
  });
  assert.equal(remoteAttempts, 2);
  assert.equal(remoteStore.size, 1);
  assert.equal(resumed.checkpoints[0]?.idempotencyKey, expectedKey);
});

test("evaluateCancellationContainment flags alerts on failed or unknown states", () => {
  const clean = evaluateCancellationContainment({
    credentialRevoked: "confirmed",
    sandboxDeleted: "confirmed",
  });
  assert.equal(clean.fullyContained, true);
  assert.equal(clean.alertRequired, false);

  const leaked = evaluateCancellationContainment({
    credentialRevoked: "failed",
    sandboxDeleted: "unknown",
  });
  assert.equal(leaked.fullyContained, false);
  assert.equal(leaked.alertRequired, true);
  assert.match(leaked.alertMessage ?? "", /credential_revoked=failed/);
  assert.match(leaked.alertMessage ?? "", /sandbox_deleted=unknown/);
});
