import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { and, eq } from "drizzle-orm";
import { isSafeMediaSrc } from "@/lib/canvas/media-schema";
import { importXlsxBufferToWorkbook } from "@/lib/canvas/sheet-xlsx";
import type {
  WorkspaceArtifactAuthor,
  WorkspaceArtifactContent,
  WorkspaceArtifactKind,
  WorkspaceArtifactWithVersionsDto,
} from "@/lib/canvas/types";
import {
  joinVfsPath,
  normalizeFilePath,
  normalizeFolderPath,
  parseFileToArtifactContent,
  serializeArtifactForFile,
  slugifyFileName,
} from "@/lib/canvas/vfs";
import {
  DEFAULT_POSIX_SANDBOX_ROOT,
  DEFAULT_WINDOWS_SANDBOX_ROOT,
  MAX_IMPORT_FILE_BYTES,
  MAX_TRANSFER_BATCH_FILES,
  buildHypervReadFileCommand,
  buildHypervWriteFileCommand,
  buildPosixReadFileCommand,
  buildPosixWriteFileCommand,
  resolveSandboxTargetPath,
  type SandboxTransferBackend,
} from "@/lib/canvas/vfs-transfer";
import {
  checkpointArtifactVersion,
  createArtifact,
  getArtifactWithVersions,
} from "@/lib/db/artifacts";
import {
  appendExecutionAuditEvent,
  isAuditSchemaMissingError,
} from "@/lib/db/audit";
import { db } from "@/lib/db/client";
import {
  evaluateExecutionPolicy,
  redactSecrets,
} from "@/lib/execution/policy";
import { getUserSandboxPreference } from "@/lib/db/queries";
import { chat } from "@/lib/db/schema";
import {
  ensureFolderPath,
  getArtifactByPath,
  listVfsTree,
} from "@/lib/db/vfs";
import { mxcExecCommand } from "@/lib/mxc/client";

const execFileAsync = promisify(execFile);

export type ActiveSandboxTarget = {
  readonly backend: SandboxTransferBackend;
  readonly sandboxId: string;
};

async function findRunningDockerContainer(): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync(
      "docker",
      ["ps", "--filter", "status=running", "--format", "{{.Names}}"],
      { timeout: 3_000, windowsHide: true },
    );
    const names = stdout
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
    return (
      names.find((n) => n.includes("eve") || n.includes("sandbox")) ??
      names[0] ??
      null
    );
  } catch {
    return null;
  }
}

export async function resolveActiveSandboxTarget(
  userId: string,
  chatId?: string,
): Promise<ActiveSandboxTarget> {
  const pref = await getUserSandboxPreference(userId);
  let containerName: string | null = null;

  if (chatId) {
    const [row] = await db
      .select({ sandboxContainerName: chat.sandboxContainerName })
      .from(chat)
      .where(and(eq(chat.id, chatId), eq(chat.userId, userId)))
      .limit(1);
    containerName = row?.sandboxContainerName ?? null;
  }

  if (containerName?.startsWith("hv:")) {
    return { backend: "hyperv", sandboxId: containerName };
  }

  if (pref.activeSandbox === "hyperv" || pref.activeSandbox === "mxc") {
    return {
      backend: "hyperv",
      sandboxId: pref.defaultSandboxId ?? "auto",
    };
  }

  if (containerName) {
    return { backend: "docker", sandboxId: containerName };
  }

  const runningDocker = await findRunningDockerContainer();
  if (runningDocker) {
    return { backend: "docker", sandboxId: runningDocker };
  }

  throw new Error(
    "No running Docker or Hyper-V MXC sandbox found. Start a chat command or Docker container first.",
  );
}

async function execInSandbox(
  target: ActiveSandboxTarget,
  command: string,
  audit?: {
    readonly userId: string;
    readonly eventName: "vfs.transfer_in" | "vfs.transfer_out";
    readonly targetPath: string;
  },
): Promise<{ readonly stdout: string; readonly stderr: string; readonly exitCode: number }> {
  const isolationClass =
    target.backend === "hyperv" ? "untrusted_windows" : "trusted_internal";
  const decision = evaluateExecutionPolicy({
    command: audit ? `${audit.eventName} ${audit.targetPath}` : command,
    isolationClass,
    target: audit?.targetPath ?? null,
  });

  if (decision.verdict === "deny") {
    if (audit) {
      await appendExecutionAuditEvent({
        tenantId: audit.userId,
        eventName: audit.eventName,
        actorType: "human",
        actorId: audit.userId,
        policyId: decision.policyId,
        policyVersion: decision.policyVersion,
        verdict: "deny",
        riskClass: decision.riskClass,
        actionDigest: decision.actionDigest,
        provider: target.backend,
        isolationClass,
        toolOrCmd: redactSecrets(`${audit.eventName} ${audit.targetPath}`),
        target: audit.targetPath,
        status: "denied",
        terminationReason: decision.reason,
        credentialRevoked: "confirmed",
        sandboxDeleted: "confirmed",
      }).catch((err) => {
        if (!isAuditSchemaMissingError(err)) {
          console.warn("Failed to append VFS audit receipt:", err);
        }
      });
    }
    throw new Error(decision.reason);
  }

  const started = Date.now();
  let result: { readonly stdout: string; readonly stderr: string; readonly exitCode: number };

  if (target.backend === "hyperv") {
    const res = await mxcExecCommand(command, {
      sandboxId: target.sandboxId === "auto" ? undefined : target.sandboxId,
    });
    result = {
      stdout: res.stdout,
      stderr: res.stderr,
      exitCode: res.exitCode,
    };
  } else {
    try {
      const { stdout, stderr } = await execFileAsync(
        "docker",
        ["exec", target.sandboxId, "sh", "-c", command],
        { timeout: 25_000, maxBuffer: 20 * 1024 * 1024, windowsHide: true },
      );
      result = { stdout: stdout.trim(), stderr: stderr.trim(), exitCode: 0 };
    } catch (error) {
      const err = error as { code?: number; stdout?: string; stderr?: string; message?: string };
      result = {
        stdout: typeof err.stdout === "string" ? err.stdout.trim() : "",
        stderr:
          typeof err.stderr === "string" && err.stderr.trim()
            ? err.stderr.trim()
            : (err.message ?? "Docker exec failed"),
        exitCode: typeof err.code === "number" ? err.code : 1,
      };
    }
  }

  if (audit) {
    await appendExecutionAuditEvent({
      tenantId: audit.userId,
      eventName: audit.eventName,
      actorType: "human",
      actorId: audit.userId,
      policyId: decision.policyId,
      policyVersion: decision.policyVersion,
      verdict: "allow",
      riskClass: "workspace_write",
      actionDigest: decision.actionDigest,
      provider: target.backend,
      isolationClass,
      toolOrCmd: redactSecrets(`${audit.eventName} ${audit.targetPath}`),
      target: audit.targetPath,
      exitCode: result.exitCode,
      durationMs: Date.now() - started,
      status: result.exitCode === 0 ? "succeeded" : "failed",
      credentialRevoked: "confirmed",
      sandboxDeleted: "unknown",
    }).catch((err) => {
      if (!isAuditSchemaMissingError(err)) {
        console.warn("Failed to append VFS audit receipt:", err);
      }
    });
  }

  return result;
}

export async function copyVfsToSandbox(params: {
  readonly userId: string;
  readonly fromPath: string;
  readonly sandboxPath?: string;
  readonly chatId?: string;
  readonly recursive?: boolean;
}): Promise<{
  readonly backend: SandboxTransferBackend;
  readonly sandboxId: string;
  readonly written: readonly {
    readonly vfsPath: string;
    readonly sandboxPath: string;
    readonly bytes: number;
  }[];
}> {
  const target = await resolveActiveSandboxTarget(params.userId, params.chatId);
  const rootDefault =
    target.backend === "hyperv"
      ? DEFAULT_WINDOWS_SANDBOX_ROOT
      : DEFAULT_POSIX_SANDBOX_ROOT;
  const sep = target.backend === "hyperv" ? "\\" : "/";

  const rawFrom = params.fromPath.trim();
  let singleArtifact: WorkspaceArtifactWithVersionsDto | null = null;
  const fileCheck = normalizeFilePath(rawFrom);
  if (fileCheck.ok) {
    singleArtifact = await getArtifactByPath(params.userId, fileCheck.fullPath);
  }

  const artifactsToCopy: Array<{
    readonly artifact: WorkspaceArtifactWithVersionsDto;
    readonly relativePath: string;
  }> = [];

  if (singleArtifact) {
    const name =
      singleArtifact.fileName ??
      slugifyFileName(singleArtifact.title, singleArtifact.kind);
    artifactsToCopy.push({ artifact: singleArtifact, relativePath: name });
  } else {
    const folderCheck = normalizeFolderPath(rawFrom);
    if (!folderCheck.ok) {
      throw new Error(folderCheck.error);
    }
    const tree = await listVfsTree(params.userId, {
      folderPath: folderCheck.path,
      recursive: params.recursive ?? true,
    });
    if (tree.files.length === 0) {
      throw new Error(`No files found at "${rawFrom}".`);
    }
    if (tree.files.length > MAX_TRANSFER_BATCH_FILES) {
      throw new Error(
        `Folder contains more than ${MAX_TRANSFER_BATCH_FILES} files.`,
      );
    }
    for (const file of tree.files) {
      const loaded = await getArtifactWithVersions(params.userId, file.id);
      if (!loaded) continue;
      let rel = file.fullPath.slice(1);
      if (folderCheck.path !== "/") {
        const prefix = `${folderCheck.path}/`;
        rel = file.fullPath.startsWith(prefix)
          ? file.fullPath.slice(prefix.length)
          : file.fileName;
      }
      artifactsToCopy.push({ artifact: loaded, relativePath: rel });
    }
  }

  const baseSandboxRaw = params.sandboxPath?.trim() || rootDefault;
  const written: Array<{ vfsPath: string; sandboxPath: string; bytes: number }> = [];

  for (const { artifact, relativePath } of artifactsToCopy) {
    const activeVer =
      artifact.versions.find((v) => v.id === artifact.activeVersionId) ??
      artifact.versions[0];
    if (!activeVer) continue;

    const serialized = serializeArtifactForFile(
      artifact.title,
      activeVer.content,
      artifact.fileName,
    );
    const rawDest =
      singleArtifact && params.sandboxPath?.trim()
        ? baseSandboxRaw
        : `${baseSandboxRaw}${baseSandboxRaw.endsWith(sep) ? "" : sep}${relativePath.replace(/\//g, sep)}`;

    const destCheck = resolveSandboxTargetPath(rawDest, target.backend);
    if (!destCheck.ok) {
      throw new Error(destCheck.error);
    }

    const bytes = Buffer.from(serialized.text, "utf8");
    const base64 = bytes.toString("base64");
    const cmd =
      target.backend === "hyperv"
        ? buildHypervWriteFileCommand(destCheck.path, base64)
        : buildPosixWriteFileCommand(destCheck.path, base64);

    const execRes = await execInSandbox(target, cmd, {
      userId: params.userId,
      eventName: "vfs.transfer_out",
      targetPath: destCheck.path,
    });
    if (execRes.exitCode !== 0) {
      throw new Error(
        `Failed writing "${destCheck.path}" to ${target.backend}: ${execRes.stderr || `exit ${execRes.exitCode}`}`,
      );
    }

    written.push({
      vfsPath: joinVfsPath(
        artifact.folderPath ?? "/",
        artifact.fileName ?? serialized.fileName,
      ),
      sandboxPath: destCheck.path,
      bytes: bytes.byteLength,
    });
  }

  return {
    backend: target.backend,
    sandboxId: target.sandboxId,
    written,
  };
}

export async function copySandboxFileToVfs(params: {
  readonly userId: string;
  readonly sandboxPath: string;
  readonly toPath: string;
  readonly chatId?: string;
  readonly kind?: WorkspaceArtifactKind;
  readonly conflict?: "rename" | "overwrite";
  readonly author?: WorkspaceArtifactAuthor;
  readonly summary?: string;
}): Promise<WorkspaceArtifactWithVersionsDto> {
  const target = await resolveActiveSandboxTarget(params.userId, params.chatId);
  const srcCheck = resolveSandboxTargetPath(params.sandboxPath, target.backend);
  if (!srcCheck.ok) {
    throw new Error(srcCheck.error);
  }
  const destCheck = normalizeFilePath(params.toPath);
  if (!destCheck.ok) {
    throw new Error(destCheck.error);
  }

  const readCmd =
    target.backend === "hyperv"
      ? buildHypervReadFileCommand(srcCheck.path, MAX_IMPORT_FILE_BYTES)
      : buildPosixReadFileCommand(srcCheck.path, MAX_IMPORT_FILE_BYTES);

  const execRes = await execInSandbox(target, readCmd, {
    userId: params.userId,
    eventName: "vfs.transfer_in",
    targetPath: srcCheck.path,
  });
  if (execRes.exitCode !== 0) {
    throw new Error(
      `Failed reading "${srcCheck.path}" from ${target.backend}: ${execRes.stderr || `exit ${execRes.exitCode}`}`,
    );
  }

  const b64 = execRes.stdout.replace(/\s+/g, "");
  const bytes = Buffer.from(b64, "base64");
  const lower = destCheck.fileName.toLowerCase();

  let kind: WorkspaceArtifactKind;
  let title = destCheck.fileName.replace(/\.[^.]+$/, "") || "Imported File";
  let content: WorkspaceArtifactContent;

  if (
    lower.endsWith(".png") ||
    lower.endsWith(".jpg") ||
    lower.endsWith(".jpeg") ||
    lower.endsWith(".webp")
  ) {
    const mime = lower.endsWith(".png")
      ? "image/png"
      : lower.endsWith(".webp")
        ? "image/webp"
        : "image/jpeg";
    const dataUrl = `data:${mime};base64,${bytes.toString("base64")}`;
    if (!isSafeMediaSrc(dataUrl)) {
      throw new Error("Image from sandbox exceeds inline safety limit (5 MB).");
    }
    kind = "media";
    const itemId = `sb-${Date.now()}`;
    content = {
      kind: "media",
      mode: "gallery",
      activeItemId: itemId,
      compareItemId: null,
      items: [
        {
          id: itemId,
          mediaType: "image",
          title,
          src: dataUrl,
          sandboxId: target.sandboxId,
          capturedAt: new Date().toISOString(),
        },
      ],
    };
  } else if (lower.endsWith(".xlsx")) {
    const arrayBuffer = bytes.buffer.slice(
      bytes.byteOffset,
      bytes.byteOffset + bytes.byteLength,
    );
    content = await importXlsxBufferToWorkbook(arrayBuffer);
    kind = "sheet";
  } else {
    const text = bytes.toString("utf8");
    const parsed = parseFileToArtifactContent(destCheck.fileName, text);
    if (!parsed.ok) {
      if (params.kind === "document") {
        kind = "document";
        content = { kind: "document", markdown: text };
      } else {
        throw new Error(parsed.error);
      }
    } else {
      kind = parsed.kind;
      title = parsed.title;
      content = parsed.content;
    }
  }

  const conflict = params.conflict ?? "rename";
  if (conflict === "overwrite") {
    const existing = await getArtifactByPath(params.userId, destCheck.fullPath);
    if (existing) {
      if (existing.kind !== kind) {
        throw new Error(
          `Cannot overwrite "${destCheck.fullPath}" (${existing.kind}) with "${kind}".`,
        );
      }
      return checkpointArtifactVersion(params.userId, {
        artifactId: existing.id,
        content,
        author: params.author ?? "user",
        summary: params.summary ?? `Imported from sandbox ${srcCheck.path}`,
      });
    }
  }

  await ensureFolderPath(params.userId, destCheck.folderPath);
  return createArtifact(params.userId, {
    chatId: params.chatId ?? null,
    folderPath: destCheck.folderPath,
    fileName: destCheck.fileName,
    kind,
    title,
    content,
    author: params.author ?? "user",
    summary: params.summary ?? `Imported from sandbox ${srcCheck.path}`,
  });
}
