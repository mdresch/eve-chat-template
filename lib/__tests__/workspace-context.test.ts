import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  MAX_WORKSPACE_INSTRUCTIONS_CHARS,
  MAX_WORKSPACE_PINNED_ARTIFACTS,
  WORKSPACE_CONTEXT_HEADER,
  buildWorkspaceClientContext,
  normalizeMemoryKey,
  selectMemoryItemsForBudget,
  slugifyWorkspaceName,
} from "../chat/workspace-context.ts";

describe("workspace-context", () => {
  it("slugifies workspace names safely", () => {
    assert.equal(slugifyWorkspaceName("Project Apollo Q1!"), "project-apollo-q1");
    assert.equal(slugifyWorkspaceName("Café & Résumé"), "cafe-resume");
    assert.equal(slugifyWorkspaceName("   ---   "), "workspace");
    assert.equal(slugifyWorkspaceName("a".repeat(100)).length, 64);
  });

  it("normalizes memory keys deterministically", () => {
    assert.equal(normalizeMemoryKey("  Target Release! "), "target_release");
    assert.equal(normalizeMemoryKey("ifrs.18-effective_date"), "ifrs.18-effective_date");
    assert.equal(normalizeMemoryKey("!!!"), "item");
  });

  it("prioritizes constraints and decisions when budgeting memory items", () => {
    const selected = selectMemoryItemsForBudget(
      [
        {
          id: "1",
          store: "episodic",
          kind: "event",
          key: "kickoff",
          value: "x".repeat(120),
          updatedAt: "2026-12-30T10:00:00.000Z",
        },
        {
          id: "2",
          store: "semantic",
          kind: "decision",
          key: "target_db",
          value: "Neon Postgres",
          updatedAt: "2026-12-20T10:00:00.000Z",
        },
        {
          id: "3",
          store: "semantic",
          kind: "constraint",
          key: "budget_cap",
          value: "EUR 50k",
          updatedAt: "2026-12-10T10:00:00.000Z",
        },
      ],
      160,
    );

    assert.deepEqual(
      selected.map((item) => item.key),
      ["budget_cap", "target_db"],
    );
  });

  it("returns null when workspace input is absent", () => {
    assert.equal(buildWorkspaceClientContext(null), null);
    assert.equal(buildWorkspaceClientContext(undefined), null);
  });

  it("emits bounded [workspace_context] JSON payload", () => {
    const pinnedArtifacts = Array.from(
      { length: MAX_WORKSPACE_PINNED_ARTIFACTS + 5 },
      (_, idx) => ({
        id: `art-${idx}`,
        kind: "document",
        title: `Doc ${idx}`,
        fullPath: `/apollo/doc-${idx}.md`,
      }),
    );

    const rendered = buildWorkspaceClientContext({
      workspace: {
        id: "ws-1",
        slug: "apollo",
        name: "Project Apollo",
        rootFolderPath: "/projects/apollo",
        instructionsMd: "x".repeat(MAX_WORKSPACE_INSTRUCTIONS_CHARS + 50),
        instructionsVersion: 3,
        excludeAccountMemory: true,
      },
      pinnedArtifacts,
      memory: [
        {
          id: "m-1",
          store: "semantic",
          kind: "constraint",
          key: "no_pii",
          value: "Never store raw PII in slides.",
          updatedAt: "2026-12-30T12:00:00.000Z",
        },
      ],
    });

    assert.ok(rendered);
    assert.ok(rendered.startsWith(`${WORKSPACE_CONTEXT_HEADER}\n`));
    const parsed = JSON.parse(
      rendered.slice(WORKSPACE_CONTEXT_HEADER.length + 1),
    );
    assert.equal(parsed.workspaceId, "ws-1");
    assert.equal(parsed.excludeAccountMemory, true);
    assert.equal(parsed.instructionsVersion, 3);
    assert.equal(parsed.instructionsMd.length, MAX_WORKSPACE_INSTRUCTIONS_CHARS);
    assert.equal(parsed.pinnedArtifacts.length, MAX_WORKSPACE_PINNED_ARTIFACTS);
    assert.equal(parsed.memory[0].key, "no_pii");
  });
});
