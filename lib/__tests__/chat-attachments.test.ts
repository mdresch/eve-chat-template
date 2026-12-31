import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  ATTACHMENTS_CONTEXT_HEADER,
  MAX_ATTACHMENTS_PER_MESSAGE,
  MAX_ATTACHMENT_PREVIEW_CHARS,
  buildAttachmentsClientContext,
  buildTenantBlobPathname,
  dedupeAttachments,
  formatAttachmentSize,
  isAllowedAttachmentMimeType,
  sanitizeBlobFilename,
  type ComposerAttachment,
} from "../chat/attachments.ts";

function makeAtt(
  overrides: Partial<ComposerAttachment> & Pick<ComposerAttachment, "id" | "title">,
): ComposerAttachment {
  return {
    parseStatus: "ready",
    source: "upload",
    ...overrides,
  };
}

describe("chat/attachments", () => {
  it("formats attachment byte sizes accurately", () => {
    assert.equal(formatAttachmentSize(undefined), "");
    assert.equal(formatAttachmentSize(512), "512 B");
    assert.equal(formatAttachmentSize(2048), "2.0 KB");
    assert.equal(formatAttachmentSize(25 * 1024), "25 KB");
    assert.equal(formatAttachmentSize(4.5 * 1024 * 1024), "4.5 MB");
    assert.equal(formatAttachmentSize(50 * 1024 * 1024), "50 MB");
  });

  it("validates allowed MIME types and extensions", () => {
    assert.equal(isAllowedAttachmentMimeType("application/pdf"), true);
    assert.equal(isAllowedAttachmentMimeType("application/octet-stream", "deck.pptx"), true);
    assert.equal(isAllowedAttachmentMimeType("text/markdown"), true);
    assert.equal(isAllowedAttachmentMimeType("application/x-msdownload", "evil.exe"), false);
  });

  it("sanitizes blob filenames and builds tenant-scoped pathnames", () => {
    assert.equal(sanitizeBlobFilename("../../Q1 Report (final).PDF"), "Q1-Report-final.pdf");
    const pathname = buildTenantBlobPathname("user-1", "ws-2", "budget 2027.xlsx", "abc123");
    assert.equal(pathname, "attachments/user-1/ws-ws-2/abc123-budget-2027.xlsx");
    assert.equal(
      buildTenantBlobPathname("user-1", null, "notes.md", "xyz"),
      "attachments/user-1/personal/xyz-notes.md",
    );
  });

  it("deduplicates attachments preserving order and enforces MAX_ATTACHMENTS_PER_MESSAGE", () => {
    const items = [
      makeAtt({ id: "1", attachmentId: "att-1", title: "First" }),
      makeAtt({ id: "2", attachmentId: "att-1", title: "Duplicate" }),
      ...Array.from({ length: MAX_ATTACHMENTS_PER_MESSAGE + 5 }, (_, idx) =>
        makeAtt({ id: `n-${idx}`, artifactId: `art-${idx}`, title: `Art ${idx}` }),
      ),
    ];
    const result = dedupeAttachments(items);
    assert.equal(result.length, MAX_ATTACHMENTS_PER_MESSAGE);
    assert.equal(result[0]?.title, "First");
  });

  it("serializes [chat_attachments], skips uploading/failed items, and truncates previews", () => {
    assert.equal(buildAttachmentsClientContext([]), null);
    assert.equal(
      buildAttachmentsClientContext([
        makeAtt({ id: "u", title: "Uploading", parseStatus: "uploading" }),
        makeAtt({ id: "f", title: "Failed", parseStatus: "failed" }),
      ]),
      null,
    );

    const rendered = buildAttachmentsClientContext([
      makeAtt({
        id: "r1",
        attachmentId: "att-9",
        title: "Board Deck.pdf",
        sizeBytes: 12_500_000,
        pageOrRowCount: 42,
        parseStatus: "truncated",
        preview: "x".repeat(MAX_ATTACHMENT_PREVIEW_CHARS + 100),
      }),
    ]);
    assert.ok(rendered);
    assert.ok(rendered.startsWith(`${ATTACHMENTS_CONTEXT_HEADER}\n`));
    const parsed = JSON.parse(rendered.slice(ATTACHMENTS_CONTEXT_HEADER.length + 1));
    assert.equal(parsed.length, 1);
    assert.equal(parsed[0].parseStatus, "truncated");
    assert.equal(parsed[0].pageOrRowCount, 42);
    assert.equal(parsed[0].preview.length, MAX_ATTACHMENT_PREVIEW_CHARS);
  });
});
