import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  VFS_MAX_DEPTH,
  getAncestorFolderPaths,
  inferArtifactKindFromFileName,
  isDescendantFolderPath,
  joinVfsPath,
  normalizeFilePath,
  normalizeFolderPath,
  parseFileToArtifactContent,
  redactArtifactContentForPrompt,
  resolveCollisionFileName,
  rewriteFolderPrefix,
  serializeArtifactForFile,
  slugifyFileName,
  splitExtension,
} from "../canvas/vfs.ts";
import { createDefaultArtifactContent } from "../canvas/types.ts";

describe("vfs path normalization", () => {
  it("normalizes folder paths, backslashes, duplicate slashes, and trailing slashes", () => {
    assert.deepEqual(normalizeFolderPath(""), { ok: true, path: "/" });
    assert.deepEqual(normalizeFolderPath("/"), { ok: true, path: "/" });
    assert.deepEqual(normalizeFolderPath("projects\\apollo//drafts/"), {
      ok: true,
      path: "/projects/apollo/drafts",
    });
  });

  it("rejects traversal, null bytes, invalid chars, and excessive nesting", () => {
    assert.equal(normalizeFolderPath("/projects/../secret").ok, false);
    assert.equal(normalizeFolderPath("/projects/./a").ok, false);
    assert.equal(normalizeFolderPath("/projects/\0bad").ok, false);
    assert.equal(normalizeFolderPath("/projects/bad:name").ok, false);
    assert.equal(
      normalizeFolderPath(`/${Array(VFS_MAX_DEPTH + 1).fill("d").join("/")}`).ok,
      false,
    );
  });

  it("normalizes file paths and rejects directory-only paths", () => {
    assert.deepEqual(normalizeFilePath("projects\\apollo\\charter.md"), {
      ok: true,
      folderPath: "/projects/apollo",
      fileName: "charter.md",
      fullPath: "/projects/apollo/charter.md",
    });
    assert.deepEqual(normalizeFilePath("/note.md"), {
      ok: true,
      folderPath: "/",
      fileName: "note.md",
      fullPath: "/note.md",
    });
    assert.equal(normalizeFilePath("/").ok, false);
    assert.equal(normalizeFilePath("/projects/").ok, false);
    assert.equal(normalizeFilePath("/projects/../secret.md").ok, false);
    assert.equal(joinVfsPath("/", "note.md"), "/note.md");
    assert.equal(joinVfsPath("/a/b", "note.md"), "/a/b/note.md");
  });

  it("computes ancestors, descendants, and rewrites folder prefixes", () => {
    assert.deepEqual(getAncestorFolderPaths("/"), []);
    assert.deepEqual(getAncestorFolderPaths("/projects/apollo/drafts"), [
      "/projects",
      "/projects/apollo",
      "/projects/apollo/drafts",
    ]);
    assert.equal(isDescendantFolderPath("/projects/apollo", "/projects"), true);
    assert.equal(isDescendantFolderPath("/projects-2", "/projects"), false);
    assert.equal(isDescendantFolderPath("/projects", "/projects"), true);
    assert.equal(
      rewriteFolderPrefix("/projects/apollo/specs", "/projects", "/archive"),
      "/archive/apollo/specs",
    );
    assert.equal(
      rewriteFolderPrefix("/projects", "/projects", "/archive"),
      "/archive",
    );
  });
});

describe("vfs filenames and collision resolution", () => {
  it("handles single and multi-part extensions and resolves collisions cleanly", () => {
    assert.deepEqual(splitExtension("budget.sheet.json"), {
      stem: "budget",
      ext: ".sheet.json",
    });
    assert.deepEqual(splitExtension("charter.md"), {
      stem: "charter",
      ext: ".md",
    });
    assert.equal(slugifyFileName("Q4 Budget Review!", "sheet"), "q4-budget-review.sheet.json");
    assert.equal(slugifyFileName("   ", "document"), "untitled.md");

    assert.equal(
      resolveCollisionFileName("charter.md", new Set(["other.md"])),
      "charter.md",
    );
    assert.equal(
      resolveCollisionFileName(
        "budget.sheet.json",
        new Set(["budget.sheet.json", "budget (2).sheet.json"]),
      ),
      "budget (3).sheet.json",
    );
  });

  it("infers artifact kinds from file extensions", () => {
    assert.equal(inferArtifactKindFromFileName("notes.md"), "document");
    assert.equal(inferArtifactKindFromFileName("readme.txt"), "document");
    assert.equal(inferArtifactKindFromFileName("data.csv"), "sheet");
    assert.equal(inferArtifactKindFromFileName("model.sheet.json"), "sheet");
    assert.equal(inferArtifactKindFromFileName("deck.slides.json"), "slides");
    assert.equal(inferArtifactKindFromFileName("risks.board.json"), "board");
    assert.equal(inferArtifactKindFromFileName("shot.png"), "media");
    assert.equal(inferArtifactKindFromFileName("doc.pdf"), "media");
    assert.equal(inferArtifactKindFromFileName("page.browser.json"), "browser");
    assert.equal(inferArtifactKindFromFileName("archive.bin"), null);
  });
});

describe("vfs serialization and parsing", () => {
  it("round-trips all 6 canvas kinds through serializeArtifactForFile and parseFileToArtifactContent", () => {
    const kinds = [
      "document",
      "sheet",
      "slides",
      "board",
      "media",
      "browser",
    ] as const;

    for (const kind of kinds) {
      const content = createDefaultArtifactContent(kind, `Sample ${kind}`);
      const serialized = serializeArtifactForFile(`Sample ${kind}`, content);
      const parsed = parseFileToArtifactContent(serialized.fileName, serialized.text);
      assert.equal(parsed.ok, true, `Failed round-trip for ${kind}`);
      if (parsed.ok) {
        assert.equal(parsed.kind, kind);
        assert.deepEqual(parsed.content, content);
      }
    }
  });

  it("parses CSV into sheet and rejects unsafe media SVG sources", () => {
    const csvRes = parseFileToArtifactContent("pricing.csv", "Plan,Price\nPro,29\n");
    assert.equal(csvRes.ok, true);
    if (csvRes.ok && csvRes.content.kind === "sheet") {
      assert.equal(csvRes.content.sheets[0]?.cells.A1?.raw, "Plan");
      assert.equal(csvRes.content.sheets[0]?.cells.B2?.raw, "29");
    }

    const unsafeMedia = JSON.stringify({
      kind: "media",
      mode: "gallery",
      activeItemId: "1",
      items: [
        {
          id: "1",
          mediaType: "image",
          title: "Bad SVG",
          src: "data:image/svg+xml;base64,PHN2Zz4=",
        },
      ],
    });
    assert.equal(
      parseFileToArtifactContent("bad.media.json", unsafeMedia).ok,
      false,
    );
  });
});

describe("redactArtifactContentForPrompt", () => {
  it("strips inline base64 media and browser screenshots while preserving metadata and https URLs", () => {
    const media = redactArtifactContentForPrompt({
      kind: "media",
      mode: "gallery",
      activeItemId: "m1",
      items: [
        {
          id: "m1",
          mediaType: "image",
          title: "Chart",
          src: "data:image/png;base64,iVBORw0KGgo=",
          sandboxId: "sb-1",
          sourceUrl: "https://example.com/chart",
          caption: "Q4 revenue",
          annotations: [
            {
              id: "a1",
              label: "Peak",
              note: "Record high",
              author: "user",
              createdAt: "2026-01-01T00:00:00.000Z",
            },
          ],
        },
        {
          id: "m2",
          mediaType: "image",
          title: "External",
          src: "https://cdn.example.com/img.png",
        },
      ],
    });
    assert.equal(media.kind, "media");
    if (media.kind === "media") {
      assert.equal(media.items[0]?.src, "[inline-image-omitted]");
      assert.equal(media.items[0]?.title, "Chart");
      assert.equal(media.items[0]?.sandboxId, "sb-1");
      assert.equal(media.items[0]?.sourceUrl, "https://example.com/chart");
      assert.equal(media.items[0]?.caption, "Q4 revenue");
      assert.equal(media.items[0]?.annotations?.length, 1);
      assert.equal(media.items[1]?.src, "https://cdn.example.com/img.png");
    }

    const browser = redactArtifactContentForPrompt({
      kind: "browser",
      mode: "snapshot",
      url: "https://example.com",
      title: "Example",
      history: ["https://example.com"],
      historyIndex: 0,
      viewport: "desktop",
      snapshot: {
        capturedAt: "2026-01-01T00:00:00.000Z",
        screenshotDataUrl: "data:image/png;base64,AAAA",
        excerptMarkdown: "# Example",
        consoleErrors: ["boom"],
      },
    });
    assert.equal(browser.kind, "browser");
    if (browser.kind === "browser") {
      assert.equal(
        browser.snapshot?.screenshotDataUrl,
        "[inline-screenshot-omitted]",
      );
      assert.equal(browser.snapshot?.excerptMarkdown, "# Example");
      assert.deepEqual(browser.snapshot?.consoleErrors, ["boom"]);
      assert.equal(browser.url, "https://example.com");
      assert.equal(browser.title, "Example");
    }

    const doc = createDefaultArtifactContent("document", "Notes");
    assert.equal(redactArtifactContentForPrompt(doc), doc);
  });
});
