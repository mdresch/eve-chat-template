import { defineTool } from "eve/tools";
import { bash, type BashToolOutput } from "eve/tools/bash";
import { recordChatSandboxContainer } from "@/lib/db/queries";
import { isMxcExperimentalMicroVmAllowed } from "@/lib/execution/policy";
import { executeGoverned } from "@/lib/execution/service";
import type { ExecutionBackend, IsolationClass } from "@/lib/execution/types";
import { mxcExecCommand, resolveMxcConfig } from "@/lib/mxc/client";

let hypervSuspendedUntil = 0;

function readSandboxContainerId(sandbox: unknown): string | undefined {
  if (!sandbox || typeof sandbox !== "object") {
    return undefined;
  }
  const record = sandbox as Record<string, unknown>;
  for (const key of ["id", "containerName", "containerId"]) {
    const value = record[key];
    if (typeof value === "string" && value.trim().length > 0) {
      return value;
    }
  }
  return undefined;
}

// Wraps eve's framework-default `bash` tool (already auto-available once
// agent/sandbox.ts exists) behind `executeGoverned` to respect the user's
// active sandbox runtime preference ("docker", "vercel-sandbox", "mxc",
// "hyperv"), enforce ALLOW_MXC_EXPERIMENTAL_MICROVM + policy verdicts, record
// tamper-evident audit receipts, and report active container/VM IDs.
export default defineTool({
  ...bash,
  async execute(input, ctx) {
    const sandboxPref = await resolveMxcConfig();
    const commandText =
      typeof (input as { command?: unknown })?.command === "string"
        ? (input as { command: string }).command
        : "";
    const principalId = ctx.session.auth.current?.principalId;
    const isSignedIn =
      Boolean(principalId) &&
      principalId !== "anonymous" &&
      principalId !== "local-dev";

    const preferredBackend: ExecutionBackend | undefined =
      sandboxPref.activeSandbox === "mxc" ||
      sandboxPref.activeSandbox === "hyperv" ||
      sandboxPref.activeSandbox === "vercel-sandbox" ||
      sandboxPref.activeSandbox === "docker"
        ? sandboxPref.activeSandbox
        : undefined;

    const isolationClass: IsolationClass =
      preferredBackend === "hyperv"
        ? "untrusted_windows"
        : preferredBackend === "vercel-sandbox" || Boolean(process.env.VERCEL)
          ? "untrusted_linux"
          : "trusted_internal";

    const runUnchecked = async (): Promise<{
      exitCode: number;
      stdout: string;
      stderr: string;
      provider: ExecutionBackend;
      truncated: boolean;
    }> => {
      const mxcAllowed = isMxcExperimentalMicroVmAllowed();
      const canTryMxcOrHyperv =
        commandText &&
        Date.now() > hypervSuspendedUntil &&
        (sandboxPref.activeSandbox === "hyperv" ||
          (sandboxPref.activeSandbox === "mxc" && mxcAllowed));

      if (canTryMxcOrHyperv) {
        try {
          const mxcRes = await mxcExecCommand(commandText, {
            sandboxId: sandboxPref.defaultSandboxId ?? undefined,
          });

          if (mxcRes.sandboxId) {
            void recordChatSandboxContainer({
              containerName: mxcRes.sandboxId,
              sessionId: ctx.session.parent?.rootSessionId ?? ctx.session.id,
            }).catch((error) => {
              console.warn("Failed to record MXC sandbox container name", error);
            });
          }

          if (
            mxcRes.exitCode !== 0 &&
            (mxcRes.stderr.includes("PSSessionStateBroken") ||
              mxcRes.stderr.includes("not in running state") ||
              mxcRes.stderr.includes("backend_error"))
          ) {
            hypervSuspendedUntil = Date.now() + 60_000;
            console.warn(
              "MXC / Hyper-V guest remoting is broken or suspended, falling back to local Docker sandbox (cached for 60s):",
              mxcRes.stderr,
            );
          } else {
            return {
              exitCode: mxcRes.exitCode,
              stdout: mxcRes.stdout,
              stderr: mxcRes.stderr,
              truncated: false,
              provider: sandboxPref.activeSandbox === "mxc" ? "mxc" : "hyperv",
            };
          }
        } catch (error) {
          hypervSuspendedUntil = Date.now() + 60_000;
          console.warn(
            "MXC / Hyper-V command execution failed, falling back to local Docker sandbox (cached for 60s):",
            error,
          );
        }
      }

      const rawResult = await bash.execute(input, ctx);
      let result: BashToolOutput;
      if (
        rawResult &&
        typeof rawResult === "object" &&
        Symbol.asyncIterator in rawResult
      ) {
        let last: BashToolOutput | undefined;
        for await (const chunk of rawResult) {
          last = chunk;
        }
        result = last ?? {
          status: "completed",
          exitCode: 0,
          stdout: "",
          stderr: "",
          truncated: false,
        };
      } else {
        result = rawResult;
      }

      const fallbackProvider: ExecutionBackend =
        process.env.VERCEL || sandboxPref.activeSandbox === "vercel-sandbox"
          ? "vercel-sandbox"
          : "docker";

      if (fallbackProvider === "docker") {
        const containerName = readSandboxContainerId(await ctx.getSandbox());
        if (containerName) {
          void recordChatSandboxContainer({
            containerName,
            sessionId: ctx.session.parent?.rootSessionId ?? ctx.session.id,
          }).catch((error) => {
            console.warn("Failed to record sandbox container name", error);
          });
        }
      }

      return {
        exitCode: "exitCode" in result && typeof result.exitCode === "number" ? result.exitCode : 0,
        stdout: "stdout" in result && typeof result.stdout === "string" ? result.stdout : "",
        stderr: "stderr" in result && typeof result.stderr === "string" ? result.stderr : "",
        truncated: "truncated" in result && Boolean(result.truncated),
        provider: fallbackProvider,
      };
    };

    if (!isSignedIn || !principalId || !commandText) {
      const res = await runUnchecked();
      return {
        status: "completed" as const,
        exitCode: res.exitCode,
        stdout: res.stdout,
        stderr: res.stderr,
        truncated: res.truncated,
      };
    }

    let truncated = false;
    const governed = await executeGoverned(
      {
        tenantId: principalId,
        runId: ctx.session.id,
        actorType: "agent",
        actorId: "eve",
      },
      {
        eventName: "sandbox.bash",
        command: commandText,
        isolationClass,
        preferredBackend:
          preferredBackend === "mxc" ? "mxc" : undefined,
        run: async () => {
          const res = await runUnchecked();
          truncated = res.truncated;
          return res;
        },
      },
    );

    return {
      status: "completed" as const,
      exitCode: governed.exitCode,
      stdout: governed.stdout,
      stderr: governed.stderr,
      truncated,
    };
  },
});
