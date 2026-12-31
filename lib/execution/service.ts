import {
  appendExecutionAuditEvent,
  isAuditSchemaMissingError,
} from "@/lib/db/audit";
import { HypervMxcSandboxProvider } from "@/lib/execution/adapters/hyperv-mxc";
import {
  assertNoRealSecretsInGuestEnv,
  evaluateExecutionPolicy,
  isMxcExperimentalMicroVmAllowed,
  redactSecrets,
  resolveBackendForIsolationClass,
} from "@/lib/execution/policy";
import type {
  ContainmentState,
  ExecutionBackend,
  IsolationClass,
} from "@/lib/execution/types";

export type GovernedExecutionContext = {
  readonly tenantId: string;
  readonly workspaceId?: string | null;
  readonly runId?: string | null;
  readonly actorType: "human" | "agent" | "workflow" | "sync";
  readonly actorId: string;
  readonly agentId?: string | null;
  readonly retrievalDocIds?: readonly string[];
  readonly realSecretValues?: readonly string[];
};

export type GovernedExecutionRequest = {
  readonly eventName: string;
  readonly command: string;
  readonly target?: string | null;
  readonly isolationClass: IsolationClass;
  readonly preferredBackend?: ExecutionBackend;
  readonly guestEnv?: Readonly<Record<string, string>>;
  readonly disposable?: boolean;
  readonly approvedDigest?: string | null;
  readonly approvalId?: string | null;
  readonly approverId?: string | null;
  readonly run: () => Promise<{
    readonly exitCode: number;
    readonly stdout: string;
    readonly stderr: string;
    readonly provider?: ExecutionBackend;
    readonly sandboxDeleted?: ContainmentState;
    readonly credentialRevoked?: ContainmentState;
  }>;
};

export async function getExecutionProviderCapabilities(): Promise<{
  readonly untrustedLinux: { readonly available: true; readonly backend: "vercel-sandbox" };
  readonly untrustedWindows: { readonly available: boolean; readonly backend: "hyperv"; readonly detail?: string };
  readonly mxcExperimentalMicroVm: { readonly enabled: boolean };
}> {
  const hyperv = new HypervMxcSandboxProvider("hyperv");
  const windows = await hyperv.checkWindowsGuestCapability();
  return {
    untrustedLinux: { available: true, backend: "vercel-sandbox" },
    untrustedWindows: {
      available: windows.available,
      backend: "hyperv",
      ...(windows.detail ? { detail: windows.detail } : {}),
    },
    mxcExperimentalMicroVm: {
      enabled: isMxcExperimentalMicroVmAllowed(),
    },
  };
}

async function safeAppendAudit(
  input: Parameters<typeof appendExecutionAuditEvent>[0],
): Promise<void> {
  try {
    await appendExecutionAuditEvent(input);
  } catch (error) {
    if (isAuditSchemaMissingError(error)) {
      return;
    }
    console.warn("Failed to record execution audit receipt:", error);
  }
}

/**
 * Single governed execution seam enforcing isolation-class selection,
 * placeholder-only guest env checks, command policy verdicts, secret
 * redaction, and tamper-evident audit receipts.
 */
export async function executeGoverned(
  ctx: GovernedExecutionContext,
  req: GovernedExecutionRequest,
): Promise<{
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
  readonly verdict: "allow";
  readonly actionDigest: string;
  readonly backend: ExecutionBackend;
}> {
  const mxcAllowed = isMxcExperimentalMicroVmAllowed();
  const decision = evaluateExecutionPolicy({
    command: req.command,
    isolationClass: req.isolationClass,
    preferredBackend: req.preferredBackend,
    disposable: req.disposable,
    allowMxcExperimentalMicroVm: mxcAllowed,
    target: req.target ?? null,
    approvedDigest: req.approvedDigest ?? null,
  });

  if (req.guestEnv && ctx.realSecretValues) {
    assertNoRealSecretsInGuestEnv(req.guestEnv, ctx.realSecretValues);
  }

  const backendRes = resolveBackendForIsolationClass(req.isolationClass, {
    preferredBackend: req.preferredBackend,
    isVercelRuntime: Boolean(process.env.VERCEL),
    allowMxcExperimentalMicroVm: mxcAllowed,
  });

  if (decision.verdict === "deny" || decision.verdict === "challenge" || !backendRes.ok) {
    const reason = !backendRes.ok ? backendRes.reason : decision.reason;
    const verdict = !backendRes.ok ? "deny" : decision.verdict;
    await safeAppendAudit({
      tenantId: ctx.tenantId,
      workspaceId: ctx.workspaceId ?? null,
      runId: ctx.runId ?? null,
      eventName: req.eventName,
      actorType: ctx.actorType,
      actorId: ctx.actorId,
      agentId: ctx.agentId ?? null,
      policyId: decision.policyId,
      policyVersion: decision.policyVersion,
      verdict,
      riskClass: decision.riskClass,
      actionDigest: decision.actionDigest,
      provider: req.preferredBackend ?? "policy",
      isolationClass: req.isolationClass,
      retrievalDocIds: ctx.retrievalDocIds ?? [],
      toolOrCmd: redactSecrets(req.command),
      target: req.target ?? null,
      status: verdict === "deny" ? "denied" : "challenge_required",
      terminationReason: reason,
      credentialRevoked: "confirmed",
      sandboxDeleted: "confirmed",
    });
    throw new Error(reason);
  }

  const started = Date.now();
  try {
    const result = await req.run();
    const durationMs = Date.now() - started;
    await safeAppendAudit({
      tenantId: ctx.tenantId,
      workspaceId: ctx.workspaceId ?? null,
      runId: ctx.runId ?? null,
      eventName: req.eventName,
      actorType: ctx.actorType,
      actorId: ctx.actorId,
      agentId: ctx.agentId ?? null,
      policyId: decision.policyId,
      policyVersion: decision.policyVersion,
      verdict: "allow",
      riskClass: decision.riskClass,
      approvalId: req.approvalId ?? null,
      approverId: req.approverId ?? null,
      actionDigest: decision.actionDigest,
      provider: result.provider ?? backendRes.backend,
      isolationClass: req.isolationClass,
      retrievalDocIds: ctx.retrievalDocIds ?? [],
      toolOrCmd: redactSecrets(req.command),
      target: req.target ?? null,
      exitCode: result.exitCode,
      durationMs,
      status: result.exitCode === 0 ? "succeeded" : "failed",
      credentialRevoked: result.credentialRevoked ?? "confirmed",
      sandboxDeleted: result.sandboxDeleted ?? "unknown",
    });

    return {
      exitCode: result.exitCode,
      stdout: result.stdout,
      stderr: result.stderr,
      verdict: "allow",
      actionDigest: decision.actionDigest,
      backend: result.provider ?? backendRes.backend,
    };
  } catch (error) {
    const durationMs = Date.now() - started;
    await safeAppendAudit({
      tenantId: ctx.tenantId,
      workspaceId: ctx.workspaceId ?? null,
      runId: ctx.runId ?? null,
      eventName: req.eventName,
      actorType: ctx.actorType,
      actorId: ctx.actorId,
      agentId: ctx.agentId ?? null,
      policyId: decision.policyId,
      policyVersion: decision.policyVersion,
      verdict: "allow",
      riskClass: decision.riskClass,
      actionDigest: decision.actionDigest,
      provider: backendRes.backend,
      isolationClass: req.isolationClass,
      retrievalDocIds: ctx.retrievalDocIds ?? [],
      toolOrCmd: redactSecrets(req.command),
      target: req.target ?? null,
      durationMs,
      errorClass: error instanceof Error ? error.name : "Error",
      status: "error",
      terminationReason:
        error instanceof Error ? redactSecrets(error.message).slice(0, 500) : "Execution error",
      credentialRevoked: "confirmed",
      sandboxDeleted: "unknown",
    });
    throw error;
  }
}
