import assert from "node:assert/strict";
import test from "node:test";
import {
  extractCitationsFromToolParts,
  injectInlineCitationLinks,
  parseCitationHref,
} from "../chat/citations.ts";
import { deriveSystemActivityState } from "../chat/activity-state.ts";
import {
  parseCanvasDragPayload,
  reconcileCanvasLayoutState,
  serializeCanvasDragPayload,
} from "../canvas/layout-state.ts";

test("extractCitationsFromToolParts extracts and deduplicates attachment_search and vfs_read results", () => {
  const sources = extractCitationsFromToolParts([
    {
      name: "attachment_search",
      state: "completed",
      output: {
        results: [
          {
            chunkId: "c1",
            attachmentId: "att-1",
            artifactId: "art-1",
            filename: "Q1-Report.pdf",
            content: "Revenue increased by 18% YoY in Q1.",
            pageOrRow: 4,
            sectionHeading: "Financial Summary",
            score: 0.91,
          },
          {
            // Duplicate excerpt from same attachment/page
            chunkId: "c1-dup",
            attachmentId: "att-1",
            artifactId: "art-1",
            filename: "Q1-Report.pdf",
            content: "Revenue increased by 18% YoY in Q1.",
            pageOrRow: 4,
          },
        ],
      },
    },
    {
      name: "vfs_read",
      state: "completed",
      output: {
        artifactId: "art-2",
        path: "/docs/roadmap.md",
        title: "Roadmap",
        versionNumber: 3,
        content: "# Roadmap\n\nLaunch Phase 1B in Q4.",
      },
    },
    {
      name: "attachment_search",
      state: "running",
      output: { results: [{ attachmentId: "ignored", content: "Not completed" }] },
    },
  ]);

  assert.equal(sources.length, 2);
  assert.equal(sources[0]?.index, 1);
  assert.equal(sources[0]?.title, "Q1-Report.pdf");
  assert.equal(sources[0]?.pageOrRow, 4);
  assert.equal(sources[1]?.index, 2);
  assert.equal(sources[1]?.artifactId, "art-2");
  assert.equal(sources[1]?.versionNumber, 3);
});

test("injectInlineCitationLinks rewrites valid prose markers and skips code and links", () => {
  const sources = extractCitationsFromToolParts([
    {
      name: "vfs_read",
      state: "completed",
      output: { artifactId: "a1", title: "Doc 1", content: "Fact one" },
    },
    {
      name: "vfs_read",
      state: "completed",
      output: { artifactId: "a2", title: "Doc 2", content: "Fact two" },
    },
  ]);

  const input = [
    "Revenue rose 18% [1] and costs dropped [source:2].",
    "Ignore out-of-range [9] and inline code `[1]`.",
    "Leave [1](https://example.com) alone.",
    "```ts",
    "const x = arr[1];",
    "```",
    "After fence [2].",
  ].join("\n");

  const output = injectInlineCitationLinks(input, sources);
  assert.match(output, /Revenue rose 18% \[1\]\(#eve-cite-1\) and costs dropped \[2\]\(#eve-cite-2\)\./);
  assert.match(output, /out-of-range \[9\]/);
  assert.match(output, /inline code `\[1\]`/);
  assert.match(output, /Leave \[1\]\(https:\/\/example\.com\) alone\./);
  assert.match(output, /const x = arr\[1\];/);
  assert.match(output, /After fence \[2\]\(#eve-cite-2\)\./);
  assert.equal(parseCitationHref("#eve-cite-2"), 2);
  assert.equal(parseCitationHref("https://example.com"), null);
});

test("deriveSystemActivityState honors precedence order", () => {
  assert.equal(
    deriveSystemActivityState({
      isWaitingForInput: true,
      hasErrorRecovery: true,
      isBusy: true,
    }),
    "waiting_approval",
  );
  assert.equal(
    deriveSystemActivityState({
      hasErrorRecovery: true,
      hasUploadingOrParsingAttachment: true,
    }),
    "recovering_error",
  );
  assert.equal(
    deriveSystemActivityState({
      hasUploadingOrParsingAttachment: true,
      canvasSaveState: "saving",
    }),
    "processing_attachment",
  );
  assert.equal(
    deriveSystemActivityState({
      canvasSaveState: "saving",
      activeToolNames: ["bash"],
    }),
    "saving_artifact",
  );
  assert.equal(
    deriveSystemActivityState({
      activeToolNames: ["attachment_search"],
      isBusy: true,
    }),
    "retrieving_evidence",
  );
  assert.equal(
    deriveSystemActivityState({
      activeToolNames: ["bash"],
      isBusy: true,
    }),
    "executing_tool",
  );
  assert.equal(deriveSystemActivityState({ isBusy: true }), "thinking");
  assert.equal(deriveSystemActivityState({}), "finished");
});

test("reconcileCanvasLayoutState and drag payload preserve layout invariants", () => {
  const reconciled = reconcileCanvasLayoutState(
    {
      openTabIds: ["a", "deleted", "a", "b"],
      primaryArtifactId: "a",
      secondaryArtifactId: "a",
      splitMode: "split-canvas",
    },
    ["a", "b", "c"],
  );
  assert.deepEqual(reconciled.openTabIds, ["a", "b"]);
  assert.equal(reconciled.primaryArtifactId, "a");
  assert.equal(reconciled.secondaryArtifactId, "b");
  assert.equal(reconciled.splitMode, "split-canvas");

  const collapsed = reconcileCanvasLayoutState(
    {
      openTabIds: ["a"],
      primaryArtifactId: "a",
      secondaryArtifactId: "b",
      splitMode: "split-canvas",
    },
    ["a"],
  );
  assert.equal(collapsed.splitMode, "single");
  assert.equal(collapsed.secondaryArtifactId, null);

  const raw = serializeCanvasDragPayload({
    artifactId: "art-9",
    kind: "document",
    title: "Spec",
    folderPath: "/docs",
    fileName: "spec.md",
    versionNumber: 4,
  });
  assert.deepEqual(parseCanvasDragPayload(raw), {
    artifactId: "art-9",
    kind: "document",
    title: "Spec",
    folderPath: "/docs",
    fileName: "spec.md",
    versionNumber: 4,
  });
  assert.equal(parseCanvasDragPayload("not-json"), null);
});
