# Phase 3: Copy from & copy to local computer and sandboxes

**Goal:** Move virtual files and entire folder trees cleanly between **Postgres Library** and (a) the user's **local computer**, and (b) the active **isolated sandbox** (`Docker`, `Hyper-V MXC`, or `Vercel Sandbox`).

## 1. Pure transfer & path guard module (`lib/canvas/vfs-transfer.ts`)

Use **relative `.ts` imports only** (no `@/` aliases, no React, no Node FS/network imports) so `node --test` can execute tests directly.

### Constants

- `MAX_IMPORT_FILE_BYTES = 10 * 1024 * 1024` (10 MB per uploaded file)
- `MAX_TRANSFER_BATCH_FILES = 100`
- `MAX_ZIP_TOTAL_BYTES = 50 * 1024 * 1024` (50 MB total archive payload)
- `DEFAULT_POSIX_SANDBOX_ROOT = "/workspace"`
- `DEFAULT_WINDOWS_SANDBOX_ROOT = "C:\\workspace"`

### Exported helpers

- `resolveSandboxTargetPath(rawSandboxPath: string, backend: "docker" | "hyperv" | "vercel-sandbox")`:
  - Rejects `..` traversal, NUL bytes, and paths escaping the sandbox workspace root (`/workspace` for POSIX, `C:\workspace` for Hyper-V Windows).
  - Returns normalized absolute path inside the sandbox root.
- `mapLocalRelativePathToVfs(targetFolder: string, relativePath: string)`:
  - Preserves subfolder hierarchy from `File.webkitRelativePath` (strips the top-level dropped directory if desired or preserves cleanly inside `targetFolder`).
  - Validates via `normalizeFilePath` from `./vfs.ts`.
- `planFolderExportEntries(files)`:
  - Produces unique archive-relative paths (`projects/apollo/charter.md`) with format conversion metadata and enforces `MAX_TRANSFER_BATCH_FILES` / `MAX_ZIP_TOTAL_BYTES`.
- `buildPosixWriteFileCommand(targetPath: string, base64Content: string)`:
  - Single-quote-escaped shell command creating parent directories (`mkdir -p`) and decoding base64 safely (prevents shell injection on filenames or file contents).
- `buildHypervWriteFileCommand(targetPath: string, base64Content: string)`:
  - PowerShell-escaped command creating parent directories (`New-Item -ItemType Directory -Force`) and writing decoded bytes via `[IO.File]::WriteAllBytes`.
- `buildPosixReadFileCommand(targetPath: string)` / `buildHypervReadFileCommand(targetPath: string)`:
  - Emits bounded base64 output with size check before printing so large binary files never flood memory.

## 2. Local computer ↔ Postgres Library

### Copy FROM local (`POST /api/library/import`)
- Accepts `multipart/form-data` with `targetFolder` and one or more files (plus optional `relativePaths[]` preserving dropped folder trees via `webkitRelativePath`).
- Validates authenticated `viewer.id`, `MAX_TRANSFER_BATCH_FILES`, and `MAX_IMPORT_FILE_BYTES`.
- Auto-maps uploaded files into native canvas kinds:
  - `.md`, `.markdown`, `.txt` → `document` (UTF-8 Markdown)
  - `.csv` → `sheet` (via `parseCsvToSheet` in [sheet-engine.ts](../../lib/canvas/sheet-engine.ts))
  - `.xlsx` → `sheet` (via `importXlsxBufferToWorkbook` in [sheet-xlsx.ts](../../lib/canvas/sheet-xlsx.ts))
  - `.png`, `.jpg`, `.jpeg`, `.webp` → `media` (inline base64 checked via `isSafeMediaSrc`, max 5 MB)
  - `.sheet.json`, `.slides.json`, `.board.json`, `.media.json`, `.browser.json` → parsed and validated via `isValidArtifactContent`
- Creates missing subfolders automatically and resolves filename collisions cleanly (or overwrites when `conflict=overwrite` is selected).
- Returns `{ imported, skipped, errors }`.

### Copy TO local (`GET /api/library/export`)
- Supports two query modes:
  - **Single file** (`?artifactId=<id>&format=native|md|docx|csv|xlsx|pptx|json`): streams the file with safe `Content-Disposition: attachment` header.
  - **Folder subtree `.zip`** (`?path=/projects/apollo`): streams a zip archive preserving the exact virtual folder hierarchy (documents as `.md`, sheets as `.xlsx`/`.csv`, slides as `.pptx`, boards as `.csv`/`.json`, media items as extracted images + manifest).
- Reuses existing exporters: `document-docx.ts`, `sheet-xlsx.ts`, `slides-pptx.ts`, `board-schema.ts` (`boardToCsv`).
- Note: install `jszip` (small MIT package) or implement a minimal stored-zip builder if avoiding extra dependencies.

### UI triggers in `components/library/library-workspace.tsx`
- **Import files / Import folder** button (hidden `<input multiple>` and `<input webkitdirectory>`) plus drag-and-drop overlay onto the file list.
- **Export folder (.zip)** button in the breadcrumb toolbar.

## 3. Sandbox (`Docker` / `Hyper-V MXC` / `Vercel Sandbox`) ↔ Postgres Library

### Copy TO sandbox (`POST /api/library/copy-to-sandbox`)
Request body:
```ts
{
  fromPath: string;       // virtual file OR folder path (e.g. "/projects/apollo")
  sandboxPath?: string;   // defaults to "/workspace/<name>" or "C:\workspace\<name>"
  chatId?: string;        // optional chat whose active sandbox is targeted
  recursive?: boolean;    // default true for folders
}
```
Execution flow:
1. Authenticate `viewer.id` and load matching artifact(s) from `lib/db/vfs.ts`.
2. Resolve the active sandbox runtime (`hyperv` / `mxc` via [client.ts](../../lib/mxc/client.ts), or `docker` / `vercel-sandbox`).
3. Validate every destination path with `resolveSandboxTargetPath`.
4. Serialize each artifact (`serializeArtifactForFile`; optionally emit companion `.csv` for `sheet`/`board` and decoded images for `media`) and transfer via safe base64 commands.
5. Return `{ backend, sandboxId, written: [{ vfsPath, sandboxPath, bytes }] }`.

### Copy FROM sandbox (`POST /api/library/copy-from-sandbox`)
Request body:
```ts
{
  sandboxPath: string;    // e.g. "/workspace/out/summary.md"
  toPath: string;         // target VFS path e.g. "/reports/2026/summary.md"
  chatId?: string;
  kind?: WorkspaceArtifactKind;
  conflict?: "rename" | "overwrite";
}
```
Execution flow:
1. Authenticate `viewer.id` and validate both `sandboxPath` and `toPath`.
2. Read file bytes via bounded base64 command from the active sandbox.
3. Convert via `parseFileToArtifactContent` (or CSV/XLSX/image converter matching extension).
4. Save/checkpoint as a versioned Postgres artifact (`author: "user"` when triggered from UI, `"eve"` when triggered from agent tool).
5. Return the created/updated artifact DTO so the UI opens it immediately.

## Verification

- Add **`lib/__tests__/vfs-transfer.test.ts`** testing:
  - `resolveSandboxTargetPath` allowing paths under `/workspace` and `C:\workspace` while rejecting `..` traversal, absolute escapes (`/etc/passwd`, `C:\Windows`), and NUL bytes.
  - `mapLocalRelativePathToVfs` preserving nested subfolders and rejecting unsafe segments.
  - `planFolderExportEntries` collision avoidance and batch/byte limits.
  - Shell/PowerShell command escaping for quotes, spaces, and special characters.
- Manually test:
  - Drag a local folder containing `.md`, `.csv`, and `.png` files into `/library` → confirm tree and editors open cleanly.
  - Export `/projects/apollo` as `.zip` → verify folder hierarchy and readable files.
  - Round-trip a file to the active sandbox, modify it there, and copy it back into Postgres as a new version checkpoint.
- Run `node --test lib/__tests__/*.test.ts`, `pnpm typecheck`, and `pnpm build`.
