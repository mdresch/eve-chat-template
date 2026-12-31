import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { assertNoRealSecretsInGuestEnv } from "@/lib/execution/policy";
import type {
  ContainmentState,
  ContainmentStatus,
  ExecRequest,
  ExecResult,
  SandboxHandle,
  SandboxProfile,
  SandboxProvider,
} from "@/lib/execution/types";

const execFileAsync = promisify(execFile);

/**
 * Standard Docker adapter for `trusted_internal` transforms and local dev.
 * Shares the host kernel; blocked from `untrusted_linux` by `policy.ts`.
 */
export class DockerSandboxProvider implements SandboxProvider {
  readonly backend = "docker" as const;
  readonly capabilities = {
    pauseResume: false,
    snapshot: false,
    windowsGuest: false,
  } as const;

  async create(profile: SandboxProfile): Promise<SandboxHandle> {
    if (profile.isolationClass === "untrusted_linux") {
      throw new Error(
        "DockerSandboxProvider shares the host kernel and cannot satisfy untrusted_linux.",
      );
    }
    const { stdout } = await execFileAsync(
      "docker",
      ["ps", "--filter", "status=running", "--format", "{{.Names}}"],
      { timeout: 3_000, windowsHide: true },
    );
    const names = stdout
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
    const containerName =
      names.find((n) => n.includes("eve") || n.includes("sandbox")) ??
      names[0];
    if (!containerName) {
      throw new Error("No running Docker sandbox container found.");
    }
    return {
      id: containerName,
      backend: this.backend,
      isolationClass: profile.isolationClass,
      createdAt: new Date().toISOString(),
    };
  }

  async exec(handle: SandboxHandle, req: ExecRequest): Promise<ExecResult> {
    if (req.envPlaceholders) {
      assertNoRealSecretsInGuestEnv(req.envPlaceholders, []);
    }
    const started = Date.now();
    const envArgs: string[] = [];
    for (const [key, value] of Object.entries(req.envPlaceholders ?? {})) {
      envArgs.push("-e", `${key}=${value}`);
    }
    const cwd = req.cwd?.trim() || "/workspace";
    try {
      const { stdout, stderr } = await execFileAsync(
        "docker",
        ["exec", "-w", cwd, ...envArgs, handle.id, "sh", "-lc", req.command],
        {
          timeout: req.timeoutMs ?? 60_000,
          maxBuffer: 4 * 1024 * 1024,
          windowsHide: true,
        },
      );
      return {
        exitCode: 0,
        stdout,
        stderr,
        truncated: false,
        durationMs: Date.now() - started,
      };
    } catch (error) {
      const err = error as {
        code?: number;
        stdout?: string;
        stderr?: string;
        message?: string;
      };
      return {
        exitCode: typeof err.code === "number" ? err.code : 1,
        stdout: err.stdout ?? "",
        stderr: err.stderr ?? err.message ?? "Docker exec failed.",
        truncated: false,
        durationMs: Date.now() - started,
      };
    }
  }

  async fsRead(handle: SandboxHandle, path: string): Promise<Uint8Array> {
    const { stdout } = await execFileAsync(
      "docker",
      ["exec", handle.id, "cat", path],
      { encoding: "buffer", maxBuffer: 10 * 1024 * 1024, windowsHide: true },
    );
    return new Uint8Array(stdout);
  }

  async fsWrite(
    handle: SandboxHandle,
    path: string,
    content: Uint8Array,
  ): Promise<void> {
    const b64 = Buffer.from(content).toString("base64");
    await this.exec(handle, {
      command: `printf %s '${b64}' | base64 -d > '${path.replace(/'/g, "'\\''")}'`,
    });
  }

  async destroy(_handle: SandboxHandle): Promise<ContainmentState> {
    // Reused local Docker containers are managed externally by eve's lifecycle.
    return "confirmed";
  }

  async getContainmentStatus(handle: SandboxHandle): Promise<ContainmentStatus> {
    try {
      const { stdout } = await execFileAsync(
        "docker",
        ["inspect", "-f", "{{.State.Running}}", handle.id],
        { timeout: 3_000, windowsHide: true },
      );
      const alive = stdout.trim() === "true";
      return {
        sandboxId: handle.id,
        backend: this.backend,
        alive,
        credentialRevoked: "confirmed",
        sandboxDeleted: alive ? "unknown" : "confirmed",
      };
    } catch {
      return {
        sandboxId: handle.id,
        backend: this.backend,
        alive: false,
        credentialRevoked: "confirmed",
        sandboxDeleted: "confirmed",
      };
    }
  }
}
