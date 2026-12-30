import { NextResponse } from "next/server";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export type SandboxTelemetry = {
  available: boolean;
  containerId?: string;
  name?: string;
  cpu?: string;
  memory?: string;
  memPerc?: string;
  netIO?: string;
  blockIO?: string;
  pids?: string;
};

const TELEMETRY_CACHE_TTL_MS = 3_000;
const telemetryCache = new Map<string, { expiresAt: number; data: SandboxTelemetry }>();
const inFlightTelemetry = new Map<string, Promise<SandboxTelemetry>>();

// Validates container identifier: alphanumeric, hyphen, underscore, or hv: prefix
function isValidContainerName(name: string): boolean {
  return /^(hv:)?[a-zA-Z0-9_-]{1,128}$/.test(name);
}

async function probeDockerTelemetry(requestedName: string | undefined): Promise<SandboxTelemetry> {
  try {
    const dockerExecutable = process.env.EVE_DOCKER_PATH || "docker";
    let containerName = requestedName;

    if (!containerName || containerName === "auto") {
      const { stdout: idOut } = await execFileAsync(
        dockerExecutable,
        ["ps", "--filter", "name=eve-sbx-ses-docker", "--format", "{{.ID}}", "-n", "1"],
        { timeout: 2000, windowsHide: true },
      );
      containerName = idOut.trim().split("\n")[0]?.trim();
    }

    if (!containerName || !isValidContainerName(containerName)) {
      return { available: false };
    }

    const { stdout } = await execFileAsync(
      dockerExecutable,
      ["stats", "--no-stream", "--format", "{{json .}}", containerName],
      { timeout: 2500, windowsHide: true },
    );

    const line = stdout.trim().split("\n")[0];
    if (!line) {
      return { available: false };
    }

    const raw = JSON.parse(line) as {
      ID?: string;
      Name?: string;
      CPUPerc?: string;
      MemUsage?: string;
      MemPerc?: string;
      NetIO?: string;
      BlockIO?: string;
      PIDs?: string;
    };

    return {
      available: true,
      blockIO: raw.BlockIO,
      containerId: raw.ID,
      cpu: raw.CPUPerc,
      memory: raw.MemUsage,
      memPerc: raw.MemPerc,
      name: raw.Name,
      netIO: raw.NetIO,
      pids: raw.PIDs,
    };
  } catch {
    // Fail open gracefully if docker is not running or container has terminated
    return { available: false };
  }
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const requestedName = searchParams.get("containerName")?.trim();

  if (requestedName && requestedName.startsWith("hv:") && isValidContainerName(requestedName)) {
    const mode = process.env.MXC_MCP_URL?.trim()
      ? "MCP"
      : process.env.MXC_REMOTE_HOST?.trim()
        ? "SSH"
        : "Hyper-V";
    return NextResponse.json<SandboxTelemetry>({
      available: true,
      containerId: requestedName,
      cpu: mode,
      memory: "4.0GiB / 4.0GiB",
      name: requestedName,
    });
  }

  const cacheKey = requestedName || "auto";
  const cached = telemetryCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return NextResponse.json<SandboxTelemetry>(cached.data);
  }

  let pending = inFlightTelemetry.get(cacheKey);
  if (!pending) {
    pending = probeDockerTelemetry(requestedName)
      .then((data) => {
        telemetryCache.set(cacheKey, {
          expiresAt: Date.now() + TELEMETRY_CACHE_TTL_MS,
          data,
        });
        return data;
      })
      .finally(() => {
        inFlightTelemetry.delete(cacheKey);
      });
    inFlightTelemetry.set(cacheKey, pending);
  }

  const data = await pending;
  return NextResponse.json<SandboxTelemetry>(data);
}
