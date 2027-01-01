"use client";

import { useCallback, useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertTriangleIcon,
  CheckIcon,
  FileTextIcon,
  FolderTreeIcon,
  GitBranchIcon,
  LayoutTemplateIcon,
  RefreshCwIcon,
  ShieldAlertIcon,
  ShieldCheckIcon,
  SparklesIcon,
  XIcon,
} from "lucide-react";
import { resolveJobApprovalAction } from "@/app/actions/jobs";
import { upsertWorkspaceMemoryAction } from "@/app/actions/workspaces";
import {
  ArtifactScorecardPill,
  AssessmentScorecardDialog,
  formatOverallVerdictLabel,
  getOverallVerdictTone,
} from "@/components/assessment/scorecard-drawer";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NON_CERTIFICATION_NOTICE } from "@/lib/assessment/types";
import { joinVfsPath } from "@/lib/canvas/vfs";
import type { AssessmentRunDetailDto } from "@/lib/db/assessments";
import type {
  CanvasBlockSpec,
  WorkspaceCanvasLayout,
  WorkspaceIntelligenceSnapshot,
} from "@/lib/workspace/intelligence-canvas";
import { cn } from "@/lib/utils";

export function WorkspaceIntelligenceCanvas({
  compact = false,
  initialLayout,
  initialSnapshot,
  onSelectPrompt,
}: {
  readonly initialSnapshot: WorkspaceIntelligenceSnapshot;
  readonly initialLayout: WorkspaceCanvasLayout;
  readonly compact?: boolean;
  readonly onSelectPrompt: (prompt: string) => void;
}) {
  const [snapshot, setSnapshot] =
    useState<WorkspaceIntelligenceSnapshot>(initialSnapshot);
  const [layout, setLayout] = useState<WorkspaceCanvasLayout>(initialLayout);
  const [dismissedIds, setDismissedIds] = useState<string[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Inline context-gap microform drafts
  const [gapValues, setGapValues] = useState<ReadonlyMap<string, string>>(
    new Map(),
  );
  const [newConstraintKey, setNewConstraintKey] = useState("");
  const [newConstraintValue, setNewConstraintValue] = useState("");

  // Level-2 Scorecard drawer
  const [scorecardOpen, setScorecardOpen] = useState(false);
  const [scorecardDetail, setScorecardDetail] =
    useState<AssessmentRunDetailDto | null>(null);
  const [scorecardLoading, setScorecardLoading] = useState(false);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/workspaces/${encodeURIComponent(snapshot.workspace.slug)}/canvas${compact ? "?compact=1" : ""}`,
      );
      if (!res.ok) throw new Error("Canvas refresh failed.");
      const data = (await res.json()) as {
        snapshot: WorkspaceIntelligenceSnapshot;
        layout: WorkspaceCanvasLayout;
      };
      setSnapshot(data.snapshot);
      setLayout(data.layout);
    } catch {
      // Handled here so a failed refresh is never reported as a failed approval.
      setError("Could not refresh the canvas. It may be out of date.");
    } finally {
      setRefreshing(false);
    }
  }, [compact, snapshot.workspace.slug]);

  const openScorecard = useCallback(async (runId: string) => {
    setScorecardOpen(true);
    setScorecardLoading(true);
    setScorecardDetail(null);
    setError(null);
    try {
      const res = await fetch(`/api/assessments/${encodeURIComponent(runId)}`);
      if (!res.ok) throw new Error("Scorecard request failed.");
      const data = (await res.json()) as AssessmentRunDetailDto;
      setScorecardDetail(data);
    } catch {
      setScorecardOpen(false);
      setError("Could not load the scorecard. Try again.");
    } finally {
      setScorecardLoading(false);
    }
  }, []);

  const handleApproval = useCallback(
    async (
      jobId: string,
      actionDigest: string,
      decision: "approve" | "deny",
    ) => {
      setBusyKey(`approval:${jobId}`);
      setError(null);
      try {
        await resolveJobApprovalAction({ jobId, decision, actionDigest });
        setNotice(decision === "approve" ? "Approval recorded." : "Action denied.");
        await refresh();
      } catch (err) {
        setError(err instanceof Error ? err.message : "Approval failed.");
      } finally {
        setBusyKey(null);
      }
    },
    [refresh],
  );

  const handleFillMemoryKey = useCallback(
    async (key: string, value: string) => {
      const trimmed = value.trim();
      if (!trimmed) return;
      setBusyKey(`mem:${key}`);
      setError(null);
      try {
        await upsertWorkspaceMemoryAction({
          workspaceId: snapshot.workspace.id,
          store: "semantic",
          kind: "constraint",
          key,
          value: trimmed,
        });
        setGapValues((prev) => new Map(prev).set(key, ""));
        setNewConstraintKey("");
        setNewConstraintValue("");
        setNotice(`Saved "${key}" to workspace memory.`);
        await refresh();
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to save memory.");
      } finally {
        setBusyKey(null);
      }
    },
    [refresh, snapshot.workspace.id],
  );

  const handleProposalDecision = useCallback(
    async (
      proposalId: string,
      action: "approve_to_memory" | "approve_create_draft" | "reject",
    ) => {
      setBusyKey(`prop:${proposalId}`);
      setError(null);
      try {
        const res = await fetch(
          `/api/assessments/proposals/${encodeURIComponent(proposalId)}`,
          {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action }),
          },
        );
        const data = (await res.json()) as { error?: string };
        if (!res.ok) {
          throw new Error(data.error ?? "Proposal decision failed.");
        }
        setNotice(`Proposal updated (${action.replace(/_/g, " ")}).`);
        await refresh();
      } catch (err) {
        setError(err instanceof Error ? err.message : "Proposal decision failed.");
      } finally {
        setBusyKey(null);
      }
    },
    [refresh],
  );

  const dismissBlock = (blockId: string) => {
    setDismissedIds((prev) => (prev.includes(blockId) ? prev : [...prev, blockId]));
  };

  const visibleAttention = useMemo(
    () =>
      layout.attentionStrip && !dismissedIds.includes(layout.attentionStrip.id)
        ? layout.attentionStrip
        : null,
    [dismissedIds, layout.attentionStrip],
  );

  const visiblePrimary = useMemo(
    () => layout.primaryBlocks.filter((b) => !dismissedIds.includes(b.id)),
    [dismissedIds, layout.primaryBlocks],
  );

  const renderBlock = (block: CanvasBlockSpec, isStrip = false) => {
    const dismissButton = (
      <button
        aria-label="Dismiss for this session"
        className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
        onClick={() => {
          dismissBlock(block.id);
        }}
        type="button"
      >
        <XIcon className="size-3.5" />
      </button>
    );

    switch (block.type) {
      case "approval_gate_strip":
        return (
          <section
            className={cn(
              "space-y-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3.5 text-xs",
              isStrip && "sm:flex sm:items-start sm:justify-between sm:gap-4 sm:space-y-0",
            )}
            key={block.id}
          >
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex items-center gap-2 font-medium text-amber-950 dark:text-amber-100">
                <ShieldAlertIcon className="size-3.5 shrink-0" />
                <span>{block.title}</span>
              </div>
              {block.approvals.map((item) => (
                <div
                  className="flex flex-wrap items-start justify-between gap-2 text-[11px]"
                  key={item.jobId}
                >
                  <div className="min-w-0 flex-1">
                    <span className="font-medium">{item.title}</span>{" "}
                    <span className="text-muted-foreground">
                      ({item.targetSystem}: {item.toolOrAction})
                    </span>
                    <p className="text-foreground/90">{item.consequencesSummary}</p>
                    <span className="font-mono text-[10px] text-muted-foreground">
                      digest:{item.actionDigest.slice(0, 10)}
                    </span>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <Button
                      disabled={busyKey === `approval:${item.jobId}`}
                      onClick={() =>
                        void handleApproval(item.jobId, item.actionDigest, "approve")
                      }
                      size="xs"
                      type="button"
                    >
                      Approve
                    </Button>
                    <Button
                      disabled={busyKey === `approval:${item.jobId}`}
                      onClick={() =>
                        void handleApproval(item.jobId, item.actionDigest, "deny")
                      }
                      size="xs"
                      type="button"
                      variant="outline"
                    >
                      Reject
                    </Button>
                  </div>
                </div>
              ))}
              {snapshot.pendingApprovals.length > block.approvals.length ? (
                <Link className="text-[11px] underline" href="/jobs">
                  +{snapshot.pendingApprovals.length - block.approvals.length} more in Jobs
                </Link>
              ) : null}
            </div>
            {dismissButton}
          </section>
        );

      case "compliance_blocker_card":
        return (
          <section
            className="space-y-2.5 rounded-lg border border-red-500/35 bg-card p-3.5 text-xs"
            key={block.id}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 font-medium">
                <ShieldAlertIcon className="size-3.5 text-red-600 dark:text-red-400" />
                {block.title}
              </span>
              {dismissButton}
            </div>
            <div className="divide-y divide-border/70">
              {block.blockers.map((run) => (
                <div
                  className="flex flex-wrap items-center justify-between gap-2 py-1.5"
                  key={run.runId}
                >
                  <div className="min-w-0 flex-1">
                    <span className="truncate font-medium">{run.subjectTitle}</span>
                    <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                      <Badge
                        className={cn(
                          "px-1.5 py-0 text-[10px]",
                          getOverallVerdictTone(run.overallVerdict),
                        )}
                        variant="outline"
                      >
                        {formatOverallVerdictLabel(run.overallVerdict)}
                      </Badge>
                      <span className="text-[10px] text-muted-foreground">
                        {run.packageCount} standard(s)
                      </span>
                    </div>
                  </div>
                  <Button
                    onClick={() => void openScorecard(run.runId)}
                    size="xs"
                    type="button"
                    variant="outline"
                  >
                    Scorecard
                  </Button>
                </div>
              ))}
            </div>
          </section>
        );

      case "staleness_dispute_card":
        return (
          <section
            className="space-y-2.5 rounded-lg border border-border bg-card p-3.5 text-xs"
            key={block.id}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 font-medium">
                <AlertTriangleIcon className="size-3.5 text-amber-600 dark:text-amber-400" />
                {block.title}
              </span>
              {dismissButton}
            </div>
            {block.staleArtifacts.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {block.staleArtifacts.map((art) => (
                  <Link
                    className="inline-flex items-center gap-1 rounded border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-[11px] hover:opacity-90"
                    href={
                      art.fileName
                        ? `/library?path=${encodeURIComponent(
                            joinVfsPath(art.folderPath, art.fileName),
                          )}`
                        : "/library"
                    }
                    key={art.id}
                  >
                    <FileTextIcon className="size-3" />
                    <span>{art.title}</span>
                  </Link>
                ))}
              </div>
            ) : null}
            {block.disputes.map((d) => (
              <div
                className="flex items-center justify-between gap-2 border-t border-border/60 pt-1.5 text-[11px]"
                key={d.edgeId}
              >
                <span className="min-w-0 truncate text-muted-foreground">
                  <GitBranchIcon className="mr-1 inline size-3" />
                  <span className="font-medium text-foreground">{d.sourceTitle}</span>
                  {d.note ? ` — ${d.note}` : " has an unresolved dispute"}
                </span>
              </div>
            ))}
          </section>
        );

      case "context_gap_microform":
        return (
          <section
            className="space-y-2.5 rounded-lg border border-border bg-card p-3.5 text-xs"
            key={block.id}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 font-medium">
                <LayoutTemplateIcon className="size-3.5 text-muted-foreground" />
                {block.title}
              </span>
              {dismissButton}
            </div>
            {block.missingMemoryKeys.length > 0 ? (
              <div className="space-y-1.5">
                {block.missingMemoryKeys.slice(0, 3).map((memKey) => (
                  <div className="flex items-center gap-2" key={memKey}>
                    <Input
                      className="h-7 flex-1 text-xs"
                      onChange={(e) => {
                        const { value } = e.target;
                        setGapValues((prev) => new Map(prev).set(memKey, value));
                      }}
                      placeholder={`Provide "${memKey}" value…`}
                      value={gapValues.get(memKey) ?? ""}
                    />
                    <Button
                      disabled={
                        busyKey === `mem:${memKey}` ||
                        !(gapValues.get(memKey) ?? "").trim()
                      }
                      onClick={() =>
                        void handleFillMemoryKey(memKey, gapValues.get(memKey) ?? "")
                      }
                      size="xs"
                      type="button"
                    >
                      Save
                    </Button>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-[11px] text-muted-foreground">
                {block.haltedRuns.map((r) => r.templateName).join(", ")} paused
                awaiting required context.
              </p>
            )}
          </section>
        );

      case "improvement_queue_card":
        return (
          <section
            className="space-y-2.5 rounded-lg border border-border bg-card p-3.5 text-xs"
            key={block.id}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium">{block.title}</span>
              <div className="flex items-center gap-2">
                <Link
                  className="text-[11px] text-muted-foreground hover:text-foreground"
                  href="/assessments"
                >
                  Open queue
                </Link>
                {dismissButton}
              </div>
            </div>
            <div className="divide-y divide-border/70">
              {block.proposals.slice(0, 3).map((prop) => (
                <div className="space-y-1.5 py-2" key={prop.id}>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge className="text-[9px]" variant="outline">
                      {prop.failureBucket.replace(/_/g, " ")}
                    </Badge>
                    <span className="font-medium">{prop.title}</span>
                  </div>
                  <div className="flex flex-wrap justify-end gap-1.5">
                    {prop.workspaceId ? (
                      <Button
                        disabled={busyKey === `prop:${prop.id}`}
                        onClick={() =>
                          void handleProposalDecision(prop.id, "approve_to_memory")
                        }
                        size="xs"
                        type="button"
                        variant="outline"
                      >
                        Approve to memory
                      </Button>
                    ) : null}
                    {prop.templateId ? (
                      <Button
                        disabled={busyKey === `prop:${prop.id}`}
                        onClick={() =>
                          void handleProposalDecision(
                            prop.id,
                            "approve_create_draft",
                          )
                        }
                        size="xs"
                        type="button"
                        variant="outline"
                      >
                        Create draft
                      </Button>
                    ) : null}
                    <Button
                      disabled={busyKey === `prop:${prop.id}`}
                      onClick={() => void handleProposalDecision(prop.id, "reject")}
                      size="xs"
                      type="button"
                      variant="ghost"
                    >
                      Reject
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </section>
        );

      case "adaptive_work_products":
        return (
          <section
            className="space-y-2.5 rounded-lg border border-border bg-card p-3.5 text-xs"
            key={block.id}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 font-medium">
                <FolderTreeIcon className="size-3.5 text-muted-foreground" />
                {block.title}
              </span>
              <div className="flex items-center gap-2">
                <Link
                  className="text-[11px] text-muted-foreground hover:text-foreground"
                  href="/library"
                >
                  Library
                </Link>
                {dismissButton}
              </div>
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              {block.artifacts.map((art) => (
                <div
                  className="flex items-center justify-between gap-2 rounded-md border border-border/70 px-2.5 py-2"
                  key={art.id}
                >
                  <Link
                    className="min-w-0 flex-1 truncate hover:underline"
                    href={
                      art.fileName
                        ? `/library?path=${encodeURIComponent(
                            joinVfsPath(art.folderPath, art.fileName),
                          )}`
                        : "/library"
                    }
                  >
                    <span className="font-medium">{art.title}</span>
                    <span className="ml-1.5 text-[10px] uppercase text-muted-foreground">
                      {art.kind}
                    </span>
                  </Link>
                  <ArtifactScorecardPill
                    artifactId={art.id}
                    artifactTitle={art.title}
                    workspaceId={snapshot.workspace.id}
                  />
                </div>
              ))}
            </div>
          </section>
        );

      case "standards_alignment_strip":
        return (
          <section
            className="space-y-2 rounded-lg border border-border bg-card p-3.5 text-xs"
            key={block.id}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 font-medium">
                <ShieldCheckIcon className="size-3.5 text-muted-foreground" />
                {block.title}
              </span>
              <span className="text-[11px] text-muted-foreground">
                {block.meetsCriteriaCount}/{block.assessments.length} meets criteria
                {block.staleAssessmentCount > 0
                  ? ` · ${block.staleAssessmentCount} stale`
                  : ""}
              </span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {block.standards.map((std) => (
                <Badge className="text-[10px]" key={std.id} variant="outline">
                  {std.name} · {std.displayLabel}
                </Badge>
              ))}
            </div>
            <p className="text-[10px] text-muted-foreground">
              {NON_CERTIFICATION_NOTICE}
            </p>
          </section>
        );

      case "progressive_onboarding_canvas":
        return (
          <section
            className="space-y-3 rounded-lg border border-dashed border-border bg-card/60 p-4 text-xs"
            key={block.id}
          >
            <div className="space-y-1">
              <h3 className="text-sm font-medium">{block.title}</h3>
              <p className="text-muted-foreground">
                This workspace has no artifacts or assessments yet. Add a
                constraint below or start from a Template Agent, Library file, or
                Standards Assessment.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button asChild size="xs" variant="outline">
                <Link href="/assessments">Assess a document</Link>
              </Button>
              <Button asChild size="xs" variant="outline">
                <Link href="/templates">Run a Template Agent</Link>
              </Button>
              <Button asChild size="xs" variant="outline">
                <Link
                  href={`/library?path=${encodeURIComponent(block.rootFolderPath)}`}
                >
                  Open Library folder
                </Link>
              </Button>
            </div>
            <div className="grid gap-2 pt-1 sm:grid-cols-[1fr_2fr_auto]">
              <Input
                className="h-8 text-xs"
                onChange={(e) => {
                  setNewConstraintKey(e.target.value);
                }}
                placeholder="Constraint key (e.g., risk-owner)"
                value={newConstraintKey}
              />
              <Input
                className="h-8 text-xs"
                onChange={(e) => {
                  setNewConstraintValue(e.target.value);
                }}
                placeholder="Value (e.g., Chief Risk Officer approves high-risk releases)"
                value={newConstraintValue}
              />
              <Button
                disabled={
                  busyKey !== null ||
                  !newConstraintKey.trim() ||
                  !newConstraintValue.trim()
                }
                onClick={() =>
                  void handleFillMemoryKey(newConstraintKey, newConstraintValue)
                }
                size="sm"
                type="button"
              >
                <CheckIcon className="size-3.5" />
                Add
              </Button>
            </div>
          </section>
        );
    }
  };

  return (
    <div className="space-y-3">
      {/* Header bar with Tier 2 on-demand briefing + Refresh */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h2 className="truncate text-sm font-semibold">
              {snapshot.workspace.name}
            </h2>
            <Badge className="font-mono text-[10px]" variant="outline">
              /{snapshot.workspace.slug}
            </Badge>
          </div>
          <p className="text-[11px] text-muted-foreground">
            {layout.healthySummary}
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <Button
            onClick={() => {
              onSelectPrompt(layout.briefingPrompt);
            }}
            size="xs"
            type="button"
            variant="outline"
          >
            <SparklesIcon className="size-3" />
            Synthesize briefing
          </Button>
          <Button
            disabled={refreshing}
            onClick={() => void refresh()}
            size="icon-xs"
            title="Refresh intelligence canvas"
            type="button"
            variant="ghost"
          >
            <RefreshCwIcon
              className={cn("size-3.5", refreshing && "animate-spin")}
            />
          </Button>
        </div>
      </div>

      {/* Contextual intent action chips */}
      <div className="flex flex-wrap gap-1.5">
        {layout.intentActions.map((action) => (
          <button
            className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-border bg-background px-2.5 py-1 text-[11px] text-foreground/90 transition-colors hover:border-foreground/30 hover:bg-muted/50"
            key={action.id}
            onClick={() => {
              onSelectPrompt(action.prompt);
            }}
            type="button"
          >
            {action.label}
          </button>
        ))}
      </div>

      {error ? (
        <p className="text-xs text-red-600 dark:text-red-400">{error}</p>
      ) : null}
      {notice ? (
        <p className="text-xs text-emerald-700 dark:text-emerald-300">{notice}</p>
      ) : null}

      {/* Tier 1 attention strip */}
      {visibleAttention ? renderBlock(visibleAttention, true) : null}

      {/* Adaptive primary blocks */}
      <div className={cn("grid gap-3", !compact && "lg:grid-cols-2")}>
        {visiblePrimary.map((block) => renderBlock(block))}
      </div>

      {layout.overflowCount > 0 ? (
        <div className="text-right text-[11px] text-muted-foreground">
          +{layout.overflowCount} additional signal block(s) —{" "}
          <Link
            className="underline hover:text-foreground"
            href={`/workspaces/${encodeURIComponent(snapshot.workspace.slug)}`}
          >
            view full cockpit
          </Link>
        </div>
      ) : null}

      <AssessmentScorecardDialog
        detail={scorecardDetail}
        loading={scorecardLoading}
        onDetailChange={setScorecardDetail}
        onOpenChange={setScorecardOpen}
        open={scorecardOpen}
      />
    </div>
  );
}
