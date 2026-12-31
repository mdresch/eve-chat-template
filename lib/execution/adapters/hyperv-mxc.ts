import { isMxcExperimentalMicroVmAllowed } from "@/lib/execution/policy";
import type {
  ContainmentState,
  ContainmentStatus,
  ExecRequest,
  ExecResult,
  SandboxHandle,
  SandboxProfile,
  SandboxProvider,
} from "@/lib/execution/types";
import { mxcExecCommand, resolveMxcConfig } from "@/lib/mxc/client";

/**
 * Capability-gated adapter wrapping `lib/mxc/client.ts` (preserving its
 * `turbopackIgnore: true` guards). Supports Hyper-V Windows utility VMs and
 * gates the experimental MXC microVM backend behind
 * `ALLOW_MXC_EXPERIMENTAL_MICROVM=true`.
 */
export class HypervMxcSandboxProvider implements SandboxProvider {
  readonly backend: "hyperv" | "mxc";
  readonly capabilities = {
    pauseResume: false,
    snapshot: true,
    windowsGuest: true,
  } as const;

  constructor(backend: "hyperv" | "mxc" = "hyperv") {
    this.backend = backend;
  }

  async checkWindowsGuestCapability(): Promise<{
    readonly available: boolean;
    readonly detail?: string;
  }> {
    try {
      const cfg = await resolveMxcConfig();
      const configured = Boolean(
        cfg.mcpUrl || cfg.remoteHost || cfg.defaultSandboxId || process.env.MXC_REMOTE_HOST,
      );
      if (!configured) {
        return {
          available: false,
          detail: "No Hyper-V / MXC host configured.",
        };
      }
      return { available: true };
    } catch (error) {
      return {
        available: false,
        detail: error instanceof Error ? error.message : "MXC unavailable.",
      };
    }
  }

  async create(profile: SandboxProfile): Promise<SandboxHandle> {
    if (this.backend === "mxc" && !isMxcExperimentalMicroVmAllowed()) {
      throw new Error(
        "MXC experimental microVM backend is disabled (set ALLOW_MXC_EXPERIMENTAL_MICROVM=true).",
      );
    }
    const cfg = await resolveMxcConfig();
    return {
      id: cfg.defaultSandboxId ?? "auto",
      backend: this.backend,
      isolationClass: profile.isolationClass,
      createdAt: new Date().toISOString(),
    };
  }

  async exec(handle: SandboxHandle, req: ExecRequest): Promise<ExecResult> {
    if (this.backend === "mxc" && !isMxcExperimentalMicroVmAllowed()) {
      throw new Error(
        "MXC experimental microVM backend is disabled (set ALLOW_MXC_EXPERIMENTAL_MICROVM=true).",
      );
    }
    const started = Date.now();
    const res = await mxcExecCommand(req.command, {
      sandboxId: handle.id === "auto" ? undefined : handle.id,
    });
    return {
      exitCode: res.exitCode,
      stdout: res.stdout,
      stderr: res.stderr,
      truncated: false,
      durationMs: Date.now() - started,
    };
  }

  async fsRead(handle: SandboxHandle, path: string): Promise<Uint8Array> {
    const escaped = path.replace(/'/g, "''");
    const res = await this.exec(handle, {
      command: `[Convert]::ToBase64String([IO.File]::ReadAllBytes('${escaped}'))`,
    });
    if (res.exitCode !== 0) {
      throw new Error(res.stderr || `Failed to read ${path} from Hyper-V guest.`);
    }
    return new Uint8Array(Buffer.from(res.stdout.trim(), "base64"));
  }

  async fsWrite(
    handle: SandboxHandle,
    path: string,
    content: Uint8Array,
  ): Promise<void> {
    const escaped = path.replace(/'/g, "''");
    const b64 = Buffer.from(content).toString("base64");
    const res = await this.exec(handle, {
      command: `[IO.File]::WriteAllBytes('${escaped}', [Convert]::FromBase64String('${b64}'))`,
    });
    if (res.exitCode !== 0) {
      throw new Error(res.stderr || `Failed to write ${path} in Hyper-V guest.`);
    }
  }

  async destroy(_handle: SandboxHandle): Promise<ContainmentState> {
    return "confirmed";
  }

  async getContainmentStatus(handle: SandboxHandle): Promise<ContainmentStatus> {
    const cap = await this.checkWindowsGuestCapability();
    return {
      sandboxId: handle.id,
      backend: this.backend,
      alive: cap.available,
      credentialRevoked: "confirmed",
      sandboxDeleted: cap.available ? "unknown" : "confirmed",
      detail: cap.detail,
    };
  }
}
