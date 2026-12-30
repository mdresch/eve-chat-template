import {
  normalizeFilePath,
  normalizeFolderPath,
  resolveCollisionFileName,
  splitExtension,
  type VfsFilePathResult,
} from "./vfs.ts";

export const MAX_IMPORT_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_TRANSFER_BATCH_FILES = 100;
export const MAX_ZIP_TOTAL_BYTES = 50 * 1024 * 1024;
export const DEFAULT_POSIX_SANDBOX_ROOT = "/workspace";
export const DEFAULT_WINDOWS_SANDBOX_ROOT = "C:\\workspace";

export type SandboxTransferBackend = "docker" | "hyperv" | "vercel-sandbox";

export type SandboxPathResult =
  | { readonly ok: true; readonly path: string }
  | { readonly ok: false; readonly error: string };

const CONTROL_CHARS = /[\x00-\x1f\x7f]/;

export function resolveSandboxTargetPath(
  rawSandboxPath: string,
  backend: SandboxTransferBackend,
): SandboxPathResult {
  if (typeof rawSandboxPath !== "string") {
    return { ok: false, error: "Sandbox path must be a string." };
  }
  if (rawSandboxPath.includes("\0") || CONTROL_CHARS.test(rawSandboxPath)) {
    return { ok: false, error: "Sandbox path contains invalid characters." };
  }
  const trimmed = rawSandboxPath.trim();
  if (!trimmed) {
    return { ok: false, error: "Sandbox path cannot be empty." };
  }

  if (backend === "hyperv") {
    if (trimmed.startsWith("\\\\")) {
      return { ok: false, error: "UNC paths are not allowed." };
    }
    const slashNormalized = trimmed.replace(/\//g, "\\");
    const rootPrefix = DEFAULT_WINDOWS_SANDBOX_ROOT;
    const isAbs = /^[a-zA-Z]:\\/.test(slashNormalized);
    const combined = isAbs
      ? slashNormalized
      : `${rootPrefix}\\${slashNormalized.replace(/^\\+/, "")}`;

    const segments = combined.split("\\");
    const drive = segments[0] ?? "";
    const rest = segments.slice(1).filter(Boolean);
    for (const seg of rest) {
      if (seg === "." || seg === "..") {
        return { ok: false, error: `Relative segment "${seg}" is not allowed.` };
      }
      if (/[:*?"<>|]/.test(seg)) {
        return { ok: false, error: `Segment "${seg}" contains invalid characters.` };
      }
    }
    const finalPath = `${drive}\\${rest.join("\\")}`;
    const lowerFinal = finalPath.toLowerCase();
    const lowerRoot = rootPrefix.toLowerCase();
    if (lowerFinal !== lowerRoot && !lowerFinal.startsWith(`${lowerRoot}\\`)) {
      return {
        ok: false,
        error: `Hyper-V sandbox paths must stay within ${rootPrefix}.`,
      };
    }
    return { ok: true, path: finalPath };
  }

  // POSIX (docker / vercel-sandbox)
  const posix = trimmed.replace(/\\/g, "/").replace(/\/+/g, "/");
  const isAbs = posix.startsWith("/");
  const combined = isAbs
    ? posix
    : `${DEFAULT_POSIX_SANDBOX_ROOT}/${posix.replace(/^\.\//, "")}`;
  const withoutTrailing =
    combined.length > 1 ? combined.replace(/\/+$/, "") : combined;

  const segments = withoutTrailing.split("/").filter(Boolean);
  for (const seg of segments) {
    if (seg === "." || seg === "..") {
      return { ok: false, error: `Relative segment "${seg}" is not allowed.` };
    }
  }
  const finalPath = `/${segments.join("/")}`;
  if (
    finalPath !== DEFAULT_POSIX_SANDBOX_ROOT &&
    !finalPath.startsWith(`${DEFAULT_POSIX_SANDBOX_ROOT}/`)
  ) {
    return {
      ok: false,
      error: `Sandbox paths must stay within ${DEFAULT_POSIX_SANDBOX_ROOT}.`,
    };
  }
  return { ok: true, path: finalPath };
}

export function mapLocalRelativePathToVfs(
  targetFolder: string,
  relativePath: string,
): VfsFilePathResult {
  const folderRes = normalizeFolderPath(targetFolder);
  if (!folderRes.ok) {
    return folderRes;
  }
  if (relativePath.includes("\0") || CONTROL_CHARS.test(relativePath)) {
    return { ok: false, error: "Relative path contains invalid characters." };
  }
  const cleaned = relativePath
    .trim()
    .replace(/\\/g, "/")
    .replace(/^(\.\/|\/)+/, "")
    .replace(/\/+/g, "/");
  if (!cleaned) {
    return { ok: false, error: "Uploaded file path is empty." };
  }
  const combined =
    folderRes.path === "/" ? `/${cleaned}` : `${folderRes.path}/${cleaned}`;
  return normalizeFilePath(combined);
}

export type PlannedExportEntry = {
  readonly id: string;
  readonly archivePath: string;
};

export function planFolderExportEntries(
  files: readonly {
    readonly id: string;
    readonly folderPath: string;
    readonly fileName: string;
    readonly sizeBytes: number;
  }[],
  rootFolder: string,
):
  | { readonly ok: true; readonly entries: readonly PlannedExportEntry[]; readonly totalBytes: number }
  | { readonly ok: false; readonly error: string } {
  if (files.length > MAX_TRANSFER_BATCH_FILES) {
    return {
      ok: false,
      error: `Export exceeds maximum batch size of ${MAX_TRANSFER_BATCH_FILES} files.`,
    };
  }
  const rootRes = normalizeFolderPath(rootFolder);
  if (!rootRes.ok) {
    return rootRes;
  }
  const root = rootRes.path;
  let totalBytes = 0;
  const usedPaths = new Set<string>();
  const entries: PlannedExportEntry[] = [];

  for (const file of files) {
    totalBytes += Math.max(0, file.sizeBytes);
    if (totalBytes > MAX_ZIP_TOTAL_BYTES) {
      return {
        ok: false,
        error: `Export exceeds maximum archive size of ${Math.round(MAX_ZIP_TOTAL_BYTES / (1024 * 1024))} MB.`,
      };
    }

    let relDir = "";
    if (root === "/") {
      relDir = file.folderPath === "/" ? "" : file.folderPath.slice(1);
    } else if (file.folderPath === root) {
      relDir = "";
    } else if (file.folderPath.startsWith(`${root}/`)) {
      relDir = file.folderPath.slice(root.length + 1);
    }

    const dirPrefix = relDir ? `${relDir}/` : "";
    let safeName = file.fileName;
    if (usedPaths.has(`${dirPrefix}${safeName}`.toLowerCase())) {
      const siblingSet = new Set<string>();
      for (const existing of usedPaths) {
        if (existing.startsWith(dirPrefix.toLowerCase())) {
          siblingSet.add(existing.slice(dirPrefix.length));
        }
      }
      safeName = resolveCollisionFileName(file.fileName, siblingSet);
    }
    const archivePath = `${dirPrefix}${safeName}`;
    usedPaths.add(archivePath.toLowerCase());
    entries.push({ id: file.id, archivePath });
  }

  return { ok: true, entries, totalBytes };
}

function escapePosixSingleQuoted(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

function escapePowerShellSingleQuoted(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

export function buildPosixWriteFileCommand(
  targetPath: string,
  base64Content: string,
): string {
  const lastSlash = targetPath.lastIndexOf("/");
  const parentDir = lastSlash <= 0 ? "/" : targetPath.slice(0, lastSlash);
  const safeDir = escapePosixSingleQuoted(parentDir);
  const safeFile = escapePosixSingleQuoted(targetPath);
  const safeB64 = escapePosixSingleQuoted(base64Content);
  return `mkdir -p ${safeDir} && printf '%s' ${safeB64} | base64 -d > ${safeFile}`;
}

export function buildPosixReadFileCommand(
  targetPath: string,
  maxBytes = MAX_IMPORT_FILE_BYTES,
): string {
  const safeFile = escapePosixSingleQuoted(targetPath);
  return [
    `if [ ! -f ${safeFile} ]; then echo "FILE_NOT_FOUND" >&2; exit 2; fi`,
    `SIZE=$(wc -c < ${safeFile} | tr -d ' ')`,
    `if [ "$SIZE" -gt ${Math.floor(maxBytes)} ]; then echo "FILE_TOO_LARGE:$SIZE" >&2; exit 3; fi`,
    `base64 < ${safeFile} | tr -d '\\n\\r'`,
  ].join("; ");
}

export function buildHypervWriteFileCommand(
  targetPath: string,
  base64Content: string,
): string {
  const lastSlash = targetPath.lastIndexOf("\\");
  const parentDir = lastSlash <= 0 ? DEFAULT_WINDOWS_SANDBOX_ROOT : targetPath.slice(0, lastSlash);
  const safeDir = escapePowerShellSingleQuoted(parentDir);
  const safeFile = escapePowerShellSingleQuoted(targetPath);
  const safeB64 = escapePowerShellSingleQuoted(base64Content);
  return `New-Item -ItemType Directory -Force -Path ${safeDir} | Out-Null; [System.IO.File]::WriteAllBytes(${safeFile}, [Convert]::FromBase64String(${safeB64}))`;
}

export function buildHypervReadFileCommand(
  targetPath: string,
  maxBytes = MAX_IMPORT_FILE_BYTES,
): string {
  const safeFile = escapePowerShellSingleQuoted(targetPath);
  return [
    `if (-not (Test-Path -LiteralPath ${safeFile} -PathType Leaf)) { throw 'FILE_NOT_FOUND' }`,
    `$len = (Get-Item -LiteralPath ${safeFile}).Length`,
    `if ($len -gt ${Math.floor(maxBytes)}) { throw "FILE_TOO_LARGE:$len" }`,
    `[Convert]::ToBase64String([System.IO.File]::ReadAllBytes(${safeFile}))`,
  ].join("; ");
}

export function buildDownloadContentDisposition(fileName: string): string {
  const { stem, ext } = splitExtension(fileName);
  const asciiStem = stem.replace(/[^a-zA-Z0-9._ -]/g, "_").trim() || "file";
  const asciiExt = ext.replace(/[^a-zA-Z0-9.]/g, "");
  const fallback = `${asciiStem}${asciiExt}`;
  return `attachment; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
}

// ============================================================================
// Pure zero-dependency PKZIP STORE writer (IEEE 802.3 CRC32 + UTF-8 flag)
// ============================================================================

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i += 1) {
    crc = CRC_TABLE[(crc ^ data[i]!) & 0xff]! ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export type ZipInputEntry = {
  readonly path: string;
  readonly data: Uint8Array;
};

export function createStoredZip(entries: readonly ZipInputEntry[]): Uint8Array {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const cleanPath = entry.path.replace(/^\/+/, "").replace(/\\/g, "/");
    const nameBytes = encoder.encode(cleanPath);
    const data = entry.data;
    const crc = crc32(data);

    // Local file header (30 bytes + name)
    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true); // signature
    lv.setUint16(4, 20, true); // version needed
    lv.setUint16(6, 0x0800, true); // UTF-8 filename flag
    lv.setUint16(8, 0, true); // method: STORE
    lv.setUint16(10, 0, true); // mod time
    lv.setUint16(12, 0, true); // mod date
    lv.setUint32(14, crc, true);
    lv.setUint32(18, data.length, true); // compressed size
    lv.setUint32(22, data.length, true); // uncompressed size
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true); // extra length
    localHeader.set(nameBytes, 30);

    // Central directory header (46 bytes + name)
    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(centralHeader.buffer);
    cv.setUint32(0, 0x02014b50, true); // signature
    cv.setUint16(4, 20, true); // version made by
    cv.setUint16(6, 20, true); // version needed
    cv.setUint16(8, 0x0800, true); // UTF-8 filename flag
    cv.setUint16(10, 0, true); // method: STORE
    cv.setUint16(12, 0, true); // mod time
    cv.setUint16(14, 0, true); // mod date
    cv.setUint32(16, crc, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true); // extra length
    cv.setUint16(32, 0, true); // comment length
    cv.setUint16(34, 0, true); // disk number start
    cv.setUint16(36, 0, true); // internal attrs
    cv.setUint32(38, 0, true); // external attrs
    cv.setUint32(42, offset, true); // local header offset
    centralHeader.set(nameBytes, 46);

    localParts.push(localHeader, data);
    centralParts.push(centralHeader);
    offset += localHeader.length + data.length;
  }

  let centralSize = 0;
  for (const part of centralParts) centralSize += part.length;

  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true); // signature
  ev.setUint16(4, 0, true); // disk number
  ev.setUint16(6, 0, true); // central dir disk
  ev.setUint16(8, entries.length, true); // entries on disk
  ev.setUint16(10, entries.length, true); // total entries
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true); // central dir offset
  ev.setUint16(20, 0, true); // comment length

  const totalSize = offset + centralSize + eocd.length;
  const output = new Uint8Array(totalSize);
  let cursor = 0;
  for (const part of localParts) {
    output.set(part, cursor);
    cursor += part.length;
  }
  for (const part of centralParts) {
    output.set(part, cursor);
    cursor += part.length;
  }
  output.set(eocd, cursor);
  return output;
}
