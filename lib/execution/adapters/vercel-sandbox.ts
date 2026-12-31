import type {
  ContainmentState,
  ContainmentStatus,
  ExecRequest,
  ExecResult,
  SandboxHandle,
  SandboxProfile,
  SandboxProvider,
} from "@/lib/execution/types";

/**
 * Adapter representing Vercel Sandbox (Firecracker microVM, dedicated Linux
 * kernel) used for `untrusted_linux` execution. Actual command execution in
 * `eve` turns delegates to `ctx.getSandbox()` / `bash.execute(...)` so the
 * durable session owns the microVM lifecycle.
 */
export class VercelSandboxProvider implements SandboxProvider {
  readonly backend = "vercel-sandbox" as const;
  readonly capabilities = {
    pauseResume: false,
    snapshot: false,
    windowsGuest: false,
  } as const;

  async create(profile: SandboxProfile): Promise<SandboxHandle> {
    if (profile.isolationClass === "untrusted_windows") {
      throw new Error(
        "Vercel Sandbox runs Linux Firecracker microVMs and cannot boot Windows guests.",
      );
    }
    return {
      id: `vercel-sandbox:${profile.workspaceId ?? "session"}`,
      backend: this.backend,
      isolationClass: profile.isolationClass,
      createdAt: new Date().toISOString(),
    };
  }

  async exec(_handle: SandboxHandle, _req: ExecRequest): Promise<ExecResult> {
    throw new Error(
      "Direct exec on VercelSandboxProvider requires an active eve session runner; pass runner to executeGoverned().",
    );
  }

  async fsRead(_handle: SandboxHandle, _path: string): Promise<Uint8Array> {
    throw new Error(
      "Direct fsRead on VercelSandboxProvider requires an active eve session sandbox handle.",
    );
  }

  async fsWrite(
    _handle: SandboxHandle,
    _path: string,
    _content: Uint8Array,
  ): Promise<void> {
    throw new Error(
      "Direct fsWrite on VercelSandboxProvider requires an active eve session sandbox handle.",
    );
  }

  async destroy(_handle: SandboxHandle): Promise<ContainmentState> {
    return "confirmed";
  }

  async getContainmentStatus(handle: SandboxHandle): Promise<ContainmentStatus> {
    return {
      sandboxId: handle.id,
      backend: this.backend,
      alive: false,
      credentialRevoked: "confirmed",
      sandboxDeleted: "confirmed",
      detail: "Lifecycle governed by eve durable Vercel Sandbox runtime.",
    };
  }
}
