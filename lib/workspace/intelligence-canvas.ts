import {
  getConformanceDisplayLabel,
  type ConformanceMode,
  type OverallVerdict,
} from "../assessment/types.ts";
import type {
  ProposalTargetKind,
} from "../assessment/improvement-engine.ts";
import type { WorkspaceArtifactKind } from "../canvas/types.ts";

export type WorkspaceCanvasMemoryItem = {
  readonly id: string;
  readonly store: string;
  readonly kind: string;
  readonly key: string;
  readonly value: string;
};

export type WorkspaceCanvasArtifact = {
  readonly id: string;
  readonly title: string;
  readonly kind: WorkspaceArtifactKind;
  readonly folderPath: string;
  readonly fileName: string | null;
  readonly isStale: boolean;
  readonly pinned: boolean;
  readonly updatedAt: string;
};

export type WorkspaceCanvasDispute = {
  readonly edgeId: string;
  readonly sourceArtifactId: string;
  readonly sourceTitle: string;
  readonly targetArtifactId: string | null;
  readonly note: string | null;
};

export type WorkspaceCanvasAssessment = {
  readonly runId: string;
  readonly subjectTitle: string;
  readonly sourceSystem: string;
  readonly overallVerdict: OverallVerdict;
  readonly confidenceLabel: string;
  readonly confidenceScore: number;
  readonly isStale: boolean;
  readonly packageCount: number;
  readonly createdAt: string;
};

export type WorkspaceCanvasStandard = {
  readonly id: string;
  readonly slug: string;
  readonly name: string;
  readonly conformanceMode: ConformanceMode;
};

export type WorkspaceCanvasHaltedRun = {
  readonly runId: string;
  readonly templateId: string;
  readonly templateName: string;
  readonly missingInputs: readonly string[];
  readonly contradictions: readonly string[];
  readonly createdAt: string;
};

export type WorkspaceCanvasApproval = {
  readonly jobId: string;
  readonly title: string;
  readonly approvalId: string;
  readonly actionDigest: string;
  readonly targetSystem: string;
  readonly toolOrAction: string;
  readonly consequencesSummary: string;
};

export type WorkspaceCanvasProposal = {
  readonly id: string;
  readonly title: string;
  readonly rationale: string;
  readonly failureBucket: string;
  readonly targetKind: ProposalTargetKind;
  readonly workspaceId: string | null;
  readonly templateId: string | null;
  readonly evidenceCount: number;
};

export type WorkspaceCanvasSyncIssue = {
  readonly subscriptionId: string;
  readonly externalSystem: string;
  readonly externalScope: string;
  readonly lastError: string | null;
};

export type WorkspaceIntelligenceSnapshot = {
  readonly workspace: {
    readonly id: string;
    readonly slug: string;
    readonly name: string;
    readonly description: string | null;
    readonly instructionsMd: string | null;
    readonly rootFolderPath: string;
    readonly pinnedArtifactIds: readonly string[];
  };
  readonly memory: {
    readonly totalCount: number;
    readonly byStore: Readonly<Record<string, number>>;
    readonly recentItems: readonly WorkspaceCanvasMemoryItem[];
  };
  readonly artifacts: readonly WorkspaceCanvasArtifact[];
  readonly disputes: readonly WorkspaceCanvasDispute[];
  readonly assessments: readonly WorkspaceCanvasAssessment[];
  readonly standards: readonly WorkspaceCanvasStandard[];
  readonly haltedTemplateRuns: readonly WorkspaceCanvasHaltedRun[];
  readonly pendingApprovals: readonly WorkspaceCanvasApproval[];
  readonly proposals: readonly WorkspaceCanvasProposal[];
  readonly degradedSyncs: readonly WorkspaceCanvasSyncIssue[];
};

export type CanvasBlockSpec =
  | {
      readonly id: string;
      readonly type: "approval_gate_strip";
      readonly priority: 100;
      readonly title: string;
      readonly approvals: readonly WorkspaceCanvasApproval[];
    }
  | {
      readonly id: string;
      readonly type: "compliance_blocker_card";
      readonly priority: 90;
      readonly title: string;
      readonly blockers: readonly WorkspaceCanvasAssessment[];
    }
  | {
      readonly id: string;
      readonly type: "staleness_dispute_card";
      readonly priority: 80;
      readonly title: string;
      readonly staleArtifacts: readonly WorkspaceCanvasArtifact[];
      readonly disputes: readonly WorkspaceCanvasDispute[];
    }
  | {
      readonly id: string;
      readonly type: "context_gap_microform";
      readonly priority: 75;
      readonly title: string;
      readonly haltedRuns: readonly WorkspaceCanvasHaltedRun[];
      readonly missingMemoryKeys: readonly string[];
    }
  | {
      readonly id: string;
      readonly type: "improvement_queue_card";
      readonly priority: 60;
      readonly title: string;
      readonly proposals: readonly WorkspaceCanvasProposal[];
    }
  | {
      readonly id: string;
      readonly type: "adaptive_work_products";
      readonly priority: 50;
      readonly title: string;
      readonly artifacts: readonly WorkspaceCanvasArtifact[];
      readonly kindCounts: Readonly<Record<string, number>>;
    }
  | {
      readonly id: string;
      readonly type: "standards_alignment_strip";
      readonly priority: 40;
      readonly title: string;
      readonly assessments: readonly WorkspaceCanvasAssessment[];
      readonly standards: readonly (WorkspaceCanvasStandard & {
        readonly displayLabel: string;
      })[];
      readonly meetsCriteriaCount: number;
      readonly staleAssessmentCount: number;
    }
  | {
      readonly id: string;
      readonly type: "progressive_onboarding_canvas";
      readonly priority: 10;
      readonly title: string;
      readonly workspaceName: string;
      readonly rootFolderPath: string;
    };

export type ContextualIntentAction = {
  readonly id: string;
  readonly label: string;
  readonly prompt: string;
  readonly kind: "resolve" | "assess" | "draft" | "brief";
};

export type WorkspaceCanvasLayout = {
  readonly workspaceId: string;
  readonly workspaceSlug: string;
  readonly attentionStrip: CanvasBlockSpec | null;
  readonly primaryBlocks: readonly CanvasBlockSpec[];
  readonly overflowCount: number;
  readonly intentActions: readonly ContextualIntentAction[];
  readonly briefingPrompt: string;
  readonly healthySummary: string;
  readonly generatedAt: string;
};

/**
 * Validates that every entity ID referenced by a canvas block exists inside the
 * tenant's snapshot. Drops any block with ungrounded / cross-tenant IDs.
 */
export function validateGroundedCanvasBlocks(
  blocks: readonly CanvasBlockSpec[],
  snapshot: WorkspaceIntelligenceSnapshot,
): readonly CanvasBlockSpec[] {
  const jobIds = new Set(snapshot.pendingApprovals.map((a) => a.jobId));
  const runIds = new Set(snapshot.assessments.map((a) => a.runId));
  const artifactIds = new Set(snapshot.artifacts.map((a) => a.id));
  const proposalIds = new Set(snapshot.proposals.map((p) => p.id));
  const haltedRunIds = new Set(snapshot.haltedTemplateRuns.map((r) => r.runId));

  return blocks.filter((block) => {
    switch (block.type) {
      case "approval_gate_strip":
        return (
          block.approvals.length > 0 &&
          block.approvals.every((item) => jobIds.has(item.jobId))
        );
      case "compliance_blocker_card":
        return (
          block.blockers.length > 0 &&
          block.blockers.every((item) => runIds.has(item.runId))
        );
      case "staleness_dispute_card":
        return (
          (block.staleArtifacts.length > 0 || block.disputes.length > 0) &&
          block.staleArtifacts.every((a) => artifactIds.has(a.id)) &&
          block.disputes.every((d) => artifactIds.has(d.sourceArtifactId))
        );
      case "context_gap_microform":
        return (
          block.haltedRuns.length > 0 &&
          block.haltedRuns.every((r) => haltedRunIds.has(r.runId))
        );
      case "improvement_queue_card":
        return (
          block.proposals.length > 0 &&
          block.proposals.every((p) => proposalIds.has(p.id))
        );
      case "adaptive_work_products":
        return (
          block.artifacts.length > 0 &&
          block.artifacts.every((a) => artifactIds.has(a.id))
        );
      case "standards_alignment_strip":
        return (
          block.assessments.length > 0 &&
          block.assessments.every((a) => runIds.has(a.runId))
        );
      case "progressive_onboarding_canvas":
        return true;
      default:
        // A new block type must add its own grounding check to compile.
        block satisfies never;
        return false;
    }
  });
}

function buildBriefingPrompt(snapshot: WorkspaceIntelligenceSnapshot): string {
  const blockedCount = snapshot.assessments.filter(
    (a) =>
      a.overallVerdict === "blocked_mandatory_failure" ||
      a.overallVerdict === "unassessable_evidence_gap",
  ).length;
  const staleCount = snapshot.artifacts.filter((a) => a.isStale).length;

  return [
    `Provide a concise executive briefing for the "${snapshot.workspace.name}" workspace (/${snapshot.workspace.slug}).`,
    `Current state: ${snapshot.artifacts.length} artifact(s) (${staleCount} stale), ${snapshot.assessments.length} assessment(s) (${blockedCount} blocked/unassessable), ${snapshot.disputes.length} dispute(s), ${snapshot.pendingApprovals.length} pending approval(s), ${snapshot.proposals.length} pending improvement proposal(s), ${snapshot.haltedTemplateRuns.length} halted template run(s).`,
    "Summarize top risks, immediate decisions needed, and the next concrete deliverable to prioritize. Note that assessment percentages represent internal coverage/readiness/alignment metrics, never formal certification.",
  ].join(" ");
}

function buildIntentActions(
  snapshot: WorkspaceIntelligenceSnapshot,
): readonly ContextualIntentAction[] {
  const actions: ContextualIntentAction[] = [];

  const firstBlocker = snapshot.assessments.find(
    (a) =>
      a.overallVerdict === "blocked_mandatory_failure" ||
      a.overallVerdict === "unassessable_evidence_gap",
  );
  if (firstBlocker) {
    actions.push({
      id: "intent-remediate-blocker",
      label: `Remediate ${firstBlocker.subjectTitle.slice(0, 28)}`,
      prompt: `Help me remediate the ${firstBlocker.overallVerdict.replace(/_/g, " ")} findings on "${firstBlocker.subjectTitle}" in workspace "${snapshot.workspace.name}".`,
      kind: "resolve",
    });
  }

  if (snapshot.disputes.length > 0) {
    actions.push({
      id: "intent-resolve-disputes",
      label: `Resolve ${snapshot.disputes.length} dispute${snapshot.disputes.length === 1 ? "" : "s"}`,
      prompt: `Compare the conflicting evidence sources in workspace "${snapshot.workspace.name}" and recommend which claim should win.`,
      kind: "resolve",
    });
  }

  if (snapshot.haltedTemplateRuns.length > 0) {
    const firstHalted = snapshot.haltedTemplateRuns[0];
    actions.push({
      id: "intent-unblock-template",
      label: `Unblock ${firstHalted.templateName.slice(0, 24)}`,
      prompt: `Draft the missing context entries (${firstHalted.missingInputs.join(", ") || "required facts"}) needed for template "${firstHalted.templateName}".`,
      kind: "draft",
    });
  }

  if (snapshot.artifacts.length > 0 && actions.length < 3) {
    actions.push({
      id: "intent-assess-workspace",
      label: "Run multi-standard check",
      prompt: `Review the active artifacts in workspace "${snapshot.workspace.name}" and identify which should be assessed against ISO/IEC 42001, NIST AI RMF, and EU AI Act readiness.`,
      kind: "assess",
    });
  }

  actions.push({
    id: "intent-brief",
    label: "Synthesize briefing",
    prompt: buildBriefingPrompt(snapshot),
    kind: "brief",
  });

  return actions.slice(0, 4);
}

/**
 * Deterministic `$0` Tier 1 composer turning live workspace state into a
 * prioritized, density-capped array of executable Frictionless UI blocks.
 */
export function composeWorkspaceCanvas(
  snapshot: WorkspaceIntelligenceSnapshot,
  options?: {
    readonly maxPrimaryBlocks?: number;
    readonly compact?: boolean;
    readonly dismissedBlockIds?: readonly string[];
    readonly generatedAt?: string;
  },
): WorkspaceCanvasLayout {
  const maxPrimaryBlocks = options?.maxPrimaryBlocks ?? (options?.compact ? 3 : 4);
  const dismissed = new Set(options?.dismissedBlockIds ?? []);
  const generatedAt = options?.generatedAt ?? new Date().toISOString();

  const candidates: CanvasBlockSpec[] = [];

  // 1. Pending HITL approvals (priority 100)
  if (snapshot.pendingApprovals.length > 0) {
    candidates.push({
      id: `ws:${snapshot.workspace.id}:approvals`,
      type: "approval_gate_strip",
      priority: 100,
      title: `${snapshot.pendingApprovals.length} approval${snapshot.pendingApprovals.length === 1 ? "" : "s"} awaiting decision`,
      approvals: snapshot.pendingApprovals.slice(0, 5),
    });
  }

  // 2. Hard-gate compliance blockers / evidence gaps (priority 90)
  const blockers = snapshot.assessments.filter(
    (a) =>
      a.overallVerdict === "blocked_mandatory_failure" ||
      a.overallVerdict === "unassessable_evidence_gap",
  );
  if (blockers.length > 0) {
    candidates.push({
      id: `ws:${snapshot.workspace.id}:blockers`,
      type: "compliance_blocker_card",
      priority: 90,
      title: `${blockers.length} assessment blocker${blockers.length === 1 ? "" : "s"}`,
      blockers: blockers.slice(0, 4),
    });
  }

  // 3. Stale artifacts & unresolved lineage disputes (priority 80)
  const staleArtifacts = snapshot.artifacts.filter((a) => a.isStale);
  if (staleArtifacts.length > 0 || snapshot.disputes.length > 0) {
    candidates.push({
      id: `ws:${snapshot.workspace.id}:staleness`,
      type: "staleness_dispute_card",
      priority: 80,
      title: "Consistency & staleness alerts",
      staleArtifacts: staleArtifacts.slice(0, 6),
      disputes: snapshot.disputes.slice(0, 4),
    });
  }

  // 4. Halted Template Agent context gaps (priority 75)
  if (snapshot.haltedTemplateRuns.length > 0) {
    const missingMemoryKeys = Array.from(
      new Set(
        snapshot.haltedTemplateRuns
          .flatMap((r) => r.missingInputs)
          .filter((item) => item.startsWith("memory:"))
          .map((item) => item.slice("memory:".length)),
      ),
    ).slice(0, 6);

    candidates.push({
      id: `ws:${snapshot.workspace.id}:context-gaps`,
      type: "context_gap_microform",
      priority: 75,
      title: "Context gaps blocking Template Agents",
      haltedRuns: snapshot.haltedTemplateRuns.slice(0, 4),
      missingMemoryKeys,
    });
  }

  // 5. Phase 4C governed improvement proposals (priority 60)
  if (snapshot.proposals.length > 0) {
    candidates.push({
      id: `ws:${snapshot.workspace.id}:proposals`,
      type: "improvement_queue_card",
      priority: 60,
      title: `${snapshot.proposals.length} pending improvement proposal${snapshot.proposals.length === 1 ? "" : "s"}`,
      proposals: snapshot.proposals.slice(0, 4),
    });
  }

  // 6. Adaptive work products (priority 50)
  if (snapshot.artifacts.length > 0) {
    const kindCounts: Record<string, number> = {};
    for (const art of snapshot.artifacts) {
      kindCounts[art.kind] = (kindCounts[art.kind] ?? 0) + 1;
    }
    const orderedArtifacts = [...snapshot.artifacts].sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      if (a.isStale !== b.isStale) return a.isStale ? -1 : 1;
      return b.updatedAt.localeCompare(a.updatedAt);
    });
    candidates.push({
      id: `ws:${snapshot.workspace.id}:work-products`,
      type: "adaptive_work_products",
      priority: 50,
      title: "Active work products",
      artifacts: orderedArtifacts.slice(0, options?.compact ? 4 : 8),
      kindCounts,
    });
  }

  // 7. Standards alignment strip (priority 40)
  if (snapshot.assessments.length > 0) {
    candidates.push({
      id: `ws:${snapshot.workspace.id}:standards`,
      type: "standards_alignment_strip",
      priority: 40,
      title: "Standards alignment & readiness",
      assessments: snapshot.assessments.slice(0, 6),
      standards: snapshot.standards.map((std) => ({
        ...std,
        displayLabel: getConformanceDisplayLabel(std.conformanceMode),
      })),
      meetsCriteriaCount: snapshot.assessments.filter(
        (a) => a.overallVerdict === "meets_criteria",
      ).length,
      staleAssessmentCount: snapshot.assessments.filter((a) => a.isStale).length,
    });
  }

  // Empty workspace -> Progressive onboarding canvas (zero empty tables)
  if (candidates.length === 0) {
    candidates.push({
      id: `ws:${snapshot.workspace.id}:onboarding`,
      type: "progressive_onboarding_canvas",
      priority: 10,
      title: `Set up ${snapshot.workspace.name}`,
      workspaceName: snapshot.workspace.name,
      rootFolderPath: snapshot.workspace.rootFolderPath,
    });
  }

  const grounded = validateGroundedCanvasBlocks(candidates, snapshot)
    .filter((block) => !dismissed.has(block.id))
    .sort((a, b) => b.priority - a.priority);

  let attentionStrip: CanvasBlockSpec | null = null;
  let remaining = grounded;

  if (grounded.length > 0 && grounded[0].priority >= 75) {
    attentionStrip = grounded[0];
    remaining = grounded.slice(1);
  }

  const primaryBlocks = remaining.slice(0, Math.max(0, maxPrimaryBlocks));
  const overflowCount = Math.max(0, remaining.length - primaryBlocks.length);

  const healthySummary =
    attentionStrip === null
      ? `${snapshot.artifacts.length} artifact(s) · ${snapshot.assessments.length} assessment(s) · no active blockers`
      : `${attentionStrip.title}${primaryBlocks.length > 0 ? ` · ${primaryBlocks.length} active view(s)` : ""}`;

  return {
    workspaceId: snapshot.workspace.id,
    workspaceSlug: snapshot.workspace.slug,
    attentionStrip,
    primaryBlocks,
    overflowCount,
    intentActions: buildIntentActions(snapshot),
    briefingPrompt: buildBriefingPrompt(snapshot),
    healthySummary,
    generatedAt,
  };
}
