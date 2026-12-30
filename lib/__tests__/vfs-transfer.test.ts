import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  MAX_TRANSFER_BATCH_FILES,
  MAX_ZIP_TOTAL_BYTES,
  buildDownloadContentDisposition,
  buildHypervReadFileCommand,
  buildHypervWriteFileCommand,
  buildPosixReadFileCommand,
  buildPosixWriteFileCommand,
  createStoredZip,
  mapLocalRelativePathToVfs,
  planFolderExportEntries,
  resolveSandboxTargetPath,
} from "../canvas/vfs-transfer.ts";

describe("sandbox path guards", () => {
  it("allows paths inside /workspace and C:\\workspace and rejects escapes", () => {
    assert.deepEqual(resolveSandboxTargetPath("apollo/charter.md", "docker"), {
      ok: true,
      path: "/workspace/apollo/charter.md",
    });
    assert.deepEqual(resolveSandboxTargetPath("/workspace/out.csv", "vercel-sandbox"), {
      ok: true,
      path: "/workspace/out.csv",
    });
    assert.equal(resolveSandboxTargetPath("/etc/passwd", "docker").ok, false);
    assert.equal(resolveSandboxTargetPath("../secret.txt", "docker").ok, false);
    assert.equal(resolveSandboxTargetPath("/workspace/a\0b", "docker").ok, false);

    assert.deepEqual(resolveSandboxTargetPath("apollo/charter.md", "hyperv"), {
      ok: true,
      path: "C:\\workspace\\apollo\\charter.md",
    });
    assert.equal(resolveSandboxTargetPath("C:\\Windows\\System32\\cmd.exe", "hyperv").ok, false);
    assert.equal(resolveSandboxTargetPath("\\\\server\\share\\x", "hyperv").ok, false);
    assert.equal(resolveSandboxTargetPath("C:\\workspace\\..\\x", "hyperv").ok, false);
  });

  it("maps local relative paths preserving nested subfolders", () => {
    assert.deepEqual(
      mapLocalRelativePathToVfs("/projects", "apollo\\specs\\plan.md"),
      {
        ok: true,
        folderPath: "/projects/apollo/specs",
        fileName: "plan.md",
        fullPath: "/projects/apollo/specs/plan.md",
      },
    );
    assert.equal(mapLocalRelativePathToVfs("/projects", "../evil.md").ok, false);
  });
});

describe("export planning and zip writer", () => {
  it("strips root prefix, resolves collisions, and enforces batch/byte caps", () => {
    const planned = planFolderExportEntries(
      [
        { id: "1", folderPath: "/projects/apollo", fileName: "charter.md", sizeBytes: 120 },
        { id: "2", folderPath: "/projects/apollo/sub", fileName: "notes.md", sizeBytes: 80 },
      ],
      "/projects/apollo",
    );
    assert.equal(planned.ok, true);
    if (planned.ok) {
      assert.deepEqual(planned.entries, [
        { id: "1", archivePath: "charter.md" },
        { id: "2", archivePath: "sub/notes.md" },
      ]);
      assert.equal(planned.totalBytes, 200);
    }

    const tooMany = Array.from({ length: MAX_TRANSFER_BATCH_FILES + 1 }, (_, i) => ({
      id: `${i}`,
      folderPath: "/",
      fileName: `f-${i}.md`,
      sizeBytes: 1,
    }));
    assert.equal(planFolderExportEntries(tooMany, "/").ok, false);

    assert.equal(
      planFolderExportEntries(
        [{ id: "big", folderPath: "/", fileName: "huge.bin", sizeBytes: MAX_ZIP_TOTAL_BYTES + 1 }],
        "/",
      ).ok,
      false,
    );
  });

  it("escapes shell and PowerShell commands safely", () => {
    const posixWrite = buildPosixWriteFileCommand("/workspace/it's a file.md", "SGk=");
    assert.match(posixWrite, /'\/workspace\/it'\\''s a file\.md'/);
    assert.match(buildPosixReadFileCommand("/workspace/a'b.md"), /base64/);

    const hvWrite = buildHypervWriteFileCommand("C:\\workspace\\it's.md", "SGk=");
    assert.match(hvWrite, /'C:\\workspace\\it''s\.md'/);
    assert.match(buildHypervReadFileCommand("C:\\workspace\\a'b.md"), /ToBase64String/);

    assert.match(buildDownloadContentDisposition("my report.md"), /attachment; filename=/);
  });

  it("creates a valid PKZIP STORE archive with local header, CD, and EOCD signatures", () => {
    const payload = new TextEncoder().encode("Hello Library ZIP!");
    const zip = createStoredZip([{ path: "apollo/hello.md", data: payload }]);
    const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);

    // Local file header signature
    assert.equal(view.getUint32(0, true), 0x04034b50);
    // UTF-8 flag
    assert.equal(view.getUint16(6, true), 0x0800);
    // Uncompressed size
    assert.equal(view.getUint32(22, true), payload.length);

    // Verify filename + payload bytes appear right after 30-byte header
    const nameLen = view.getUint16(26, true);
    const name = new TextDecoder().decode(zip.subarray(30, 30 + nameLen));
    assert.equal(name, "apollo/hello.md");
    const body = new TextDecoder().decode(
      zip.subarray(30 + nameLen, 30 + nameLen + payload.length),
    );
    assert.equal(body, "Hello Library ZIP!");

    // Central directory signature immediately after body
    const cdOffset = 30 + nameLen + payload.length;
    assert.equal(view.getUint32(cdOffset, true), 0x02014b50);

    // EOCD signature at end - 22
    const eocdOffset = zip.length - 22;
    assert.equal(view.getUint32(eocdOffset, true), 0x06054b50);
    assert.equal(view.getUint16(eocdOffset + 10, true), 1);
  });
});
