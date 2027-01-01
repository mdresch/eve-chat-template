import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  composeWorkspaceCanvas,
  validateGroundedCanvasBlocks,
  type CanvasBlockSpec,
  type WorkspaceIntelligenceSnapshot,
} from "../workspace/intelligence-canvas.ts";

function emptySnapshot(): WorkspaceIntelligenceSnapshot {
  return {
    workspace: {
      id: "ws-1",
      slug: "ai-governance",
      name: "AI Governance",
      description: "Compliance and policy cockpit",
      instructionsMd: null,
      rootFolderPath: "/ai-governance",
      pinnedArtifactIds: [],
    },
    memory: { totalCount: 0, byStore: {}, recentItems: [] },
    artifacts: [],
    disputes: [],
    assessments: [],
    standards: [],
    haltedTemplateRuns: [],
    pendingApprovals: [],
    proposals: [],
    degradedSyncs: [],
  };
}

function populatedSnapshot(): WorkspaceIntelligenceSnapshot {
  return {
    ...emptySnapshot(),
    artifacts: [
      {
        id: "art-1",
        title: "AI Policy v2",
        kind: "document",
        folderPath: "/ai-governance",
        fileName: "ai-policy.md",
        isStale: true,
        pinned: true,
        updatedAt: "2027-01-01T00:00:00.000Z",
      },
      {
        id: "art-2",
        title: "KPI Scorecard",
        kind: "sheet",
        folderPath: "/ai-governance",
        fileName: "kpi.sheet.json",
        isStale: false,
        pinned: false,
        updatedAt: "2026-12-31T00:00:00.000Z",
      },
    ],
    disputes: [
      {
        edgeId: "edge-1",
        sourceArtifactId: "art-1",
        sourceTitle: "AI Policy v2",
        targetArtifactId: "art-2",
        note: "Conflicting retention period.",
      },
    ],
    assessments: [
      {
        runId: "run-1",
        subjectTitle: "AI Policy v2",
        sourceSystem: "eve",
        overallVerdict: "blocked_mandatory_failure",
        confidenceLabel: "moderate",
        confidenceScore: 0.72,
        isStale: false,
        packageCount: 3,
        createdAt: "2027-01-01T00:00:00.000Z",
      },
    ],
    standards: [
      {
        id: "sys-pkg-iso-42001-2023",
        slug: "iso-42001",
        name: "ISO/IEC 42001:2023",
        conformanceMode: "requirement_conformance",
      },
    ],
    haltedTemplateRuns: [
      {
        runId: "tar-1",
        templateId: "tpl-1",
        templateName: "Impact Memo Agent",
        missingInputs: ["memory:risk-owner"],
        contradictions: [],
        createdAt: "2027-01-01T00:00:00.000Z",
      },
    ],
    pendingApprovals: [
      {
        jobId: "job-1",
        title: "Publish Policy Snapshot",
        approvalId: "app-1",
        actionDigest: "sha256:abc",
        targetSystem: "github",
        toolOrAction: "create_pr",
        consequencesSummary: "Opens a PR in governance repo.",
      },
    ],
    proposals: [
      {
        id: "prop-1",
        title: "Add risk-owner constraint",
        rationale: "Recurring gap across 3 runs.",
        failureBucket: "context_gap",
        targetKind: "workspace_memory",
        workspaceId: "ws-1",
        templateId: null,
        evidenceCount: 3,
      },
    ],
  };
}

describe("Phase 5 dynamic workspace intelligence canvas composer", () => {
  it("renders progressive_onboarding_canvas with zero empty tables for an empty workspace", () => {
    const layout = composeWorkspaceCanvas(emptySnapshot());
    assert.equal(layout.attentionStrip, null);
    assert.equal(layout.primaryBlocks.length, 1);
    assert.equal(layout.primaryBlocks[0].type, "progressive_onboarding_canvas");
    assert.equal(layout.overflowCount, 0);
  });

  it("orders highest urgency blockers first and enforces strict density caps", () => {
    const full = composeWorkspaceCanvas(populatedSnapshot());
    assert.equal(full.attentionStrip?.type, "approval_gate_strip");
    assert.equal(full.primaryBlocks.length, 4);
    assert.deepEqual(
      full.primaryBlocks.map((b) => b.type),
      [
        "compliance_blocker_card",
        "staleness_dispute_card",
        "context_gap_microform",
        "improvement_queue_card",
      ],
    );
    assert.equal(full.overflowCount, 2);

    const compact = composeWorkspaceCanvas(populatedSnapshot(), {
      compact: true,
    });
    assert.equal(compact.attentionStrip?.type, "approval_gate_strip");
    assert.equal(compact.primaryBlocks.length, 3);
    assert.equal(compact.overflowCount, 3);
  });

  it("drops blocks referencing ungrounded or cross-tenant entity IDs", () => {
    const snapshot = populatedSnapshot();
    const ungrounded: CanvasBlockSpec[] = [
      {
        id: "bad-approval",
        type: "approval_gate_strip",
        priority: 100,
        title: "Injected",
        approvals: [
          {
            jobId: "foreign-job-999",
            title: "Foreign",
            approvalId: "x",
            actionDigest: "y",
            targetSystem: "github",
            toolOrAction: "delete",
            consequencesSummary: "bad",
          },
        ],
      },
      {
        id: "bad-blocker",
        type: "compliance_blocker_card",
        priority: 90,
        title: "Injected",
        blockers: [
          {
            ...snapshot.assessments[0],
            runId: "foreign-run-999",
          },
        ],
      },
    ];

    const filtered = validateGroundedCanvasBlocks(ungrounded, snapshot);
    assert.equal(filtered.length, 0);
  });

  it("supports session-scoped block dismissal and never emits certified compliant", () => {
    const layout = composeWorkspaceCanvas(populatedSnapshot(), {
      dismissedBlockIds: ["ws:ws-1:approvals"],
    });
    assert.equal(layout.attentionStrip?.type, "compliance_blocker_card");
    assert.equal(
      layout.briefingPrompt.toLowerCase().includes("certified compliant"),
      false,
    );
    assert.equal(
      JSON.stringify(layout).toLowerCase().includes("certified compliant"),
      false,
    );
  });
});
