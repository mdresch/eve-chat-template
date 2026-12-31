import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  INPUTS_HASH_PARITY_FIXTURES,
  LINEAGE_MAX_DEPTH,
  LINEAGE_NEIGHBORHOOD_MAX_NODES,
  buildLineageNeighborhood,
  canonicalizeJson,
  computeContentHash,
  computeInputsHash,
  isStrictHttpsUrl,
  toOpenLineageEvent,
  validateArtifactLinkInput,
  wouldCreateLineageCycle,
  type ArtifactLineageEdgeDto,
} from "../canvas/lineage.ts";

function makeEdge(
  overrides: Partial<ArtifactLineageEdgeDto> &
    Pick<ArtifactLineageEdgeDto, "id" | "sourceArtifactId" | "relationType">,
): ArtifactLineageEdgeDto {
  return {
    userId: "user-1",
    workspaceId: null,
    sourceVersionId: null,
    targetArtifactId: null,
    targetVersionId: null,
    externalUrl: null,
    externalSystem: null,
    turnId: null,
    note: null,
    validFrom: null,
    validTo: null,
    worldValidFrom: null,
    worldValidTo: null,
    createdBy: "human",
    createdAt: "2026-12-31T00:00:00.000Z",
    ...overrides,
  };
}

describe("artifact-lineage", () => {
  it("computes canonical JSON and key-order-invariant content hashes", () => {
    const a = { kind: "document", b: 2, a: [3, { y: true, x: undefined, w: "ok" }] };
    const b = { a: [3, { w: "ok", y: true }], b: 2, kind: "document" };
    assert.equal(canonicalizeJson(a), canonicalizeJson(b));
    assert.equal(computeContentHash(a), computeContentHash(b));
    assert.match(computeContentHash(a), /^[0-9a-f]{64}$/);
  });

  it("matches every shared inputs_hash parity fixture", () => {
    for (const fixture of INPUTS_HASH_PARITY_FIXTURES) {
      assert.equal(
        computeInputsHash(fixture.inputs),
        fixture.expectedHash,
        `Fixture failed: ${fixture.name}`,
      );
    }
  });

  it("enforces strict https:// URLs for published_to targets", () => {
    assert.equal(isStrictHttpsUrl("https://notion.so/page-1"), true);
    assert.equal(isStrictHttpsUrl("http://notion.so/page-1"), false);
    assert.equal(isStrictHttpsUrl("/library/file.md"), false);
    assert.equal(isStrictHttpsUrl("javascript:alert(1)"), false);
    assert.equal(isStrictHttpsUrl(""), false);
  });

  it("validates mutual exclusivity between internal target and external_url", () => {
    assert.deepEqual(
      validateArtifactLinkInput({
        sourceArtifactId: "a",
        targetArtifactId: null,
        relationType: "published_to",
        externalUrl: "https://github.com/org/repo/pull/1",
      }),
      { ok: true },
    );

    assert.equal(
      validateArtifactLinkInput({
        sourceArtifactId: "a",
        targetArtifactId: "b",
        relationType: "published_to",
        externalUrl: "https://github.com/org/repo/pull/1",
      }).ok,
      false,
    );

    assert.equal(
      validateArtifactLinkInput({
        sourceArtifactId: "a",
        targetArtifactId: "b",
        relationType: "derived_from",
        externalUrl: "https://example.com",
      }).ok,
      false,
    );

    assert.equal(
      validateArtifactLinkInput({
        sourceArtifactId: "a",
        targetArtifactId: "a",
        relationType: "derived_from",
      }).ok,
      false,
    );

    assert.deepEqual(
      validateArtifactLinkInput({
        sourceArtifactId: "a",
        targetArtifactId: "b",
        relationType: "derived_from",
      }),
      { ok: true },
    );
  });

  it("detects self-loops, multi-hop cycles, and max depth overflow on DAG relations", () => {
    const edges = [
      makeEdge({
        id: "e1",
        sourceArtifactId: "a",
        targetArtifactId: "b",
        relationType: "derived_from",
      }),
      makeEdge({
        id: "e2",
        sourceArtifactId: "b",
        targetArtifactId: "c",
        relationType: "embedded_in",
      }),
    ];

    assert.equal(
      wouldCreateLineageCycle(edges, "a", "a", "derived_from"),
      true,
    );
    assert.equal(
      wouldCreateLineageCycle(edges, "c", "a", "derived_from"),
      true,
    );
    assert.equal(
      wouldCreateLineageCycle(edges, "a", "c", "derived_from"),
      false,
    );
    // Non-DAG relations (e.g. disputes / cited_by) are exempt
    assert.equal(
      wouldCreateLineageCycle(edges, "c", "a", "disputes"),
      false,
    );

    // Depth overflow guard
    const chain = Array.from({ length: LINEAGE_MAX_DEPTH }, (_, i) =>
      makeEdge({
        id: `d-${i}`,
        sourceArtifactId: `n-${i}`,
        targetArtifactId: `n-${i + 1}`,
        relationType: "derived_from",
      }),
    );
    assert.equal(
      wouldCreateLineageCycle(chain, "root", "n-0", "derived_from"),
      true,
    );
  });

  it("builds bounded, cycle-safe neighborhoods separating external and disputed edges", () => {
    const edges: ArtifactLineageEdgeDto[] = [
      makeEdge({
        id: "e1",
        sourceArtifactId: "req",
        targetArtifactId: "plan",
        relationType: "derived_from",
      }),
      makeEdge({
        id: "e2",
        sourceArtifactId: "plan",
        targetArtifactId: "board",
        relationType: "derived_from",
      }),
      makeEdge({
        id: "e3",
        sourceArtifactId: "plan",
        relationType: "published_to",
        externalUrl: "https://linear.app/team/project/1",
        externalSystem: "linear",
      }),
      makeEdge({
        id: "e4",
        sourceArtifactId: "alt",
        targetArtifactId: "plan",
        relationType: "disputes",
      }),
    ];

    const hood = buildLineageNeighborhood("plan", edges, 3);
    assert.equal(hood.upstream.length, 1);
    assert.equal(hood.upstream[0]?.artifactId, "req");
    assert.equal(hood.downstream.length, 1);
    assert.equal(hood.downstream[0]?.artifactId, "board");
    assert.equal(hood.external.length, 1);
    assert.equal(hood.disputed.length, 1);
    assert.equal(hood.truncated, false);

    // Truncation cap check
    const fanOut = Array.from(
      { length: LINEAGE_NEIGHBORHOOD_MAX_NODES + 15 },
      (_, i) =>
        makeEdge({
          id: `f-${i}`,
          sourceArtifactId: "hub",
          targetArtifactId: `leaf-${i}`,
          relationType: "derived_from",
        }),
    );
    const capped = buildLineageNeighborhood("hub", fanOut, 2);
    assert.equal(capped.downstream.length, LINEAGE_NEIGHBORHOOD_MAX_NODES);
    assert.equal(capped.truncated, true);
  });

  it("emits OpenLineage-shaped JSON events", () => {
    const event = toOpenLineageEvent({
      runId: "run-123",
      jobName: "canvas_create_artifact",
      eventTime: "2026-12-31T03:00:00.000Z",
      actorType: "agent",
      actorId: "eve",
      workspaceId: "ws-1",
      outputArtifactId: "art-2",
      outputVersionNumber: 1,
      outputContentHash: "abc",
      outputInputsHash: "def",
      upstreamInputs: [
        {
          artifactId: "art-1",
          versionId: "ver-1",
          contentHash: "xyz",
          relationType: "derived_from",
        },
      ],
    });

    assert.equal(event.eventType, "COMPLETE");
    assert.equal(event.run.runId, "run-123");
    assert.equal(event.inputs[0]?.name, "art-1");
    assert.equal(event.outputs[0]?.name, "art-2");
    assert.equal(event.outputs[0]?.facets.inputsHash, "def");
  });
});
