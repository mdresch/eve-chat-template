"use client";

import { useCallback, useMemo, useState } from "react";
import { CalendarClockIcon, RefreshCwIcon } from "lucide-react";
import {
  formatOverallVerdictLabel,
  getOverallVerdictTone,
} from "@/components/assessment/scorecard-drawer";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  PROPOSAL_STATUSES,
  type ImprovementProposalDto,
} from "@/lib/assessment/improvement-engine";
import { FAILURE_BUCKETS } from "@/lib/assessment/types";
import type {
  PortfolioAssuranceSummary,
  ProposalDecisionAction,
} from "@/lib/db/improvement";
import { cn } from "@/lib/utils";

export function AssuranceProposalsTab({
  initialPortfolio,
  initialProposals,
  onOpenScorecard,
}: {
  readonly initialProposals: readonly ImprovementProposalDto[];
  readonly initialPortfolio: PortfolioAssuranceSummary | null;
  readonly onOpenScorecard: (runId: string) => void;
}) {
  const [proposals, setProposals] =
    useState<readonly ImprovementProposalDto[]>(initialProposals);
  const [portfolio, setPortfolio] =
    useState<PortfolioAssuranceSummary | null>(initialPortfolio);
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [bucketFilter, setBucketFilter] = useState<string>("all");
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const filteredProposals = useMemo(() => {
    return proposals.filter((p) => {
      if (statusFilter !== "all" && p.status !== statusFilter) return false;
      if (bucketFilter !== "all" && p.failureBucket !== bucketFilter)
        return false;
      return true;
    });
  }, [bucketFilter, proposals, statusFilter]);

  const refresh = useCallback(async () => {
    const res = await fetch("/api/assessments/proposals");
    if (!res.ok) return;
    const data = (await res.json()) as {
      proposals?: ImprovementProposalDto[];
      portfolio?: PortfolioAssuranceSummary | null;
    };
    setProposals(data.proposals ?? []);
    if (data.portfolio !== undefined) {
      setPortfolio(data.portfolio);
    }
  }, []);

  const handleAnalyze = useCallback(async () => {
    setBusyAction("analyze");
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/assessments/proposals", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "analyze" }),
      });
      const data = (await res.json()) as {
        createdCount?: number;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error ?? "Failed to analyze runs.");
      }
      await refresh();
      setNotice(
        data.createdCount
          ? `Created ${data.createdCount} new pending proposal(s) for review.`
          : "No new recurring gaps or rubric drift detected.",
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to analyze runs.");
    } finally {
      setBusyAction(null);
    }
  }, [refresh]);

  const handleSchedule = useCallback(async () => {
    setBusyAction("schedule");
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/assessments/proposals", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "schedule_reassessment",
          title: "Weekly continuous assurance reassessment",
          cronExpression: "0 6 * * 1",
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        throw new Error(data.error ?? "Failed to schedule reassessment.");
      }
      setNotice("Scheduled weekly reassessment job (Mondays 06:00 UTC).");
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to schedule reassessment.",
      );
    } finally {
      setBusyAction(null);
    }
  }, []);

  const handleDecision = useCallback(
    async (proposalId: string, action: ProposalDecisionAction) => {
      setBusyAction(`${proposalId}:${action}`);
      setError(null);
      setNotice(null);
      try {
        const res = await fetch(
          `/api/assessments/proposals/${encodeURIComponent(proposalId)}`,
          {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action }),
          },
        );
        const data = (await res.json()) as {
          proposal?: ImprovementProposalDto;
          error?: string;
        };
        if (!res.ok || !data.proposal) {
          throw new Error(data.error ?? "Decision failed.");
        }
        setProposals((prev) =>
          prev.map((item) =>
            item.id === data.proposal!.id ? data.proposal! : item,
          ),
        );
        setNotice(`Proposal updated (${data.proposal.status}).`);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Decision failed.");
      } finally {
        setBusyAction(null);
      }
    },
    [],
  );

  return (
    <div className="space-y-5">
      {/* Portfolio KPI Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          ["Assessed runs", String(portfolio?.totalRuns ?? 0)],
          ["Meets criteria", `${portfolio?.meetsCriteriaRate ?? 0}%`],
          ["Stale runs", String(portfolio?.staleRunsCount ?? 0)],
          [
            "Open proposals",
            String(proposals.filter((p) => p.status === "pending").length),
          ],
        ].map(([label, value]) => (
          <div
            className="rounded-md border border-border bg-card px-3 py-2.5"
            key={label}
          >
            <div className="text-[11px] text-muted-foreground">{label}</div>
            <div className="mt-0.5 text-lg font-semibold tracking-tight">
              {value}
            </div>
          </div>
        ))}
      </div>

      {/* Actions */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Select onValueChange={setStatusFilter} value={statusFilter}>
            <SelectTrigger className="h-8 w-40 text-xs">
              <SelectValue placeholder="Status" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All statuses</SelectItem>
              {PROPOSAL_STATUSES.map((st) => (
                <SelectItem key={st} value={st}>
                  {st.replace(/_/g, " ")}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select onValueChange={setBucketFilter} value={bucketFilter}>
            <SelectTrigger className="h-8 w-44 text-xs">
              <SelectValue placeholder="Failure bucket" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All buckets</SelectItem>
              {FAILURE_BUCKETS.filter((b) => b !== "none").map((bucket) => (
                <SelectItem key={bucket} value={bucket}>
                  {bucket.replace(/_/g, " ")}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            disabled={busyAction !== null}
            onClick={() => void handleAnalyze()}
            size="sm"
            type="button"
            variant="outline"
          >
            <RefreshCwIcon
              className={cn(
                "size-3.5",
                busyAction === "analyze" && "animate-spin",
              )}
            />
            Analyze runs
          </Button>
          <Button
            disabled={busyAction !== null}
            onClick={() => void handleSchedule()}
            size="sm"
            type="button"
            variant="outline"
          >
            <CalendarClockIcon className="size-3.5" />
            Schedule reassessment
          </Button>
        </div>
      </div>

      {error ? (
        <p className="text-xs text-red-600 dark:text-red-400">{error}</p>
      ) : null}
      {notice ? (
        <p className="text-xs text-emerald-700 dark:text-emerald-300">
          {notice}
        </p>
      ) : null}

      {/* Proposals Queue */}
      <section className="space-y-2">
        <h2 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
          Governed Improvement Proposals ({filteredProposals.length})
        </h2>
        <div className="divide-y divide-border rounded-md border border-border">
          {filteredProposals.length === 0 ? (
            <div className="px-3 py-8 text-center text-xs text-muted-foreground">
              No improvement proposals match the current filter. Click{" "}
              <span className="font-medium text-foreground">Analyze runs</span>{" "}
              to scan recurring findings and rubric drift.
            </div>
          ) : (
            filteredProposals.map((proposal) => (
              <div className="space-y-2 px-3.5 py-3 text-xs" key={proposal.id}>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge className="text-[10px]" variant="outline">
                        {proposal.failureBucket.replace(/_/g, " ")}
                      </Badge>
                      <Badge className="text-[10px]" variant="secondary">
                        {proposal.targetKind.replace(/_/g, " ")}
                      </Badge>
                      <span className="font-mono text-[10px] text-muted-foreground">
                        {proposal.evidenceRunIds.length} run(s)
                      </span>
                    </div>
                    <p className="font-medium text-foreground">
                      {proposal.title}
                    </p>
                    <p className="text-muted-foreground">{proposal.rationale}</p>
                  </div>

                  <Badge className="shrink-0 text-[10px]" variant="outline">
                    {proposal.status.replace(/_/g, " ")}
                  </Badge>
                </div>

                {proposal.status === "pending" ? (
                  <div className="flex flex-wrap items-center justify-end gap-1.5 pt-1">
                    {proposal.workspaceId ? (
                      <Button
                        disabled={busyAction !== null}
                        onClick={() =>
                          void handleDecision(proposal.id, "approve_to_memory")
                        }
                        size="xs"
                        type="button"
                        variant="outline"
                      >
                        Approve to memory
                      </Button>
                    ) : null}
                    {proposal.templateId ? (
                      <>
                        <Button
                          disabled={busyAction !== null}
                          onClick={() =>
                            void handleDecision(
                              proposal.id,
                              "approve_create_draft",
                            )
                          }
                          size="xs"
                          type="button"
                          variant="outline"
                        >
                          Create draft
                        </Button>
                        <Button
                          disabled={busyAction !== null}
                          onClick={() =>
                            void handleDecision(
                              proposal.id,
                              "promote_experiment",
                            )
                          }
                          size="xs"
                          type="button"
                          variant="outline"
                        >
                          Promote A/B
                        </Button>
                      </>
                    ) : null}
                    <Button
                      disabled={busyAction !== null}
                      onClick={() => void handleDecision(proposal.id, "reject")}
                      size="xs"
                      type="button"
                      variant="ghost"
                    >
                      Reject
                    </Button>
                  </div>
                ) : proposal.status === "promoted_experiment" &&
                  proposal.templateId ? (
                  <div className="flex justify-end pt-1">
                    <Button
                      disabled={busyAction !== null}
                      onClick={() =>
                        void handleDecision(proposal.id, "graduate_winner")
                      }
                      size="xs"
                      type="button"
                    >
                      Graduate winner
                    </Button>
                  </div>
                ) : null}
              </div>
            ))
          )}
        </div>
      </section>

      {/* Portfolio Matrix */}
      {portfolio && portfolio.rows.length > 0 ? (
        <section className="space-y-2">
          <h2 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
            Portfolio Assurance Snapshot ({portfolio.rows.length})
          </h2>
          <div className="overflow-x-auto rounded-md border border-border">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-border bg-muted/40 text-[11px] text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 font-medium">Subject</th>
                  <th className="px-2 py-2 font-medium">Source</th>
                  <th className="px-2 py-2 font-medium">Verdict</th>
                  <th className="px-2 py-2 font-medium">Standards</th>
                  <th className="px-2 py-2 font-medium">Lifecycle</th>
                  <th className="px-3 py-2 text-right font-medium">Inspect</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/70">
                {portfolio.rows.map((row) => (
                  <tr className="hover:bg-muted/20" key={row.runId}>
                    <td className="px-3 py-2 font-medium">{row.subjectTitle}</td>
                    <td className="px-2 py-2 font-mono text-[11px] text-muted-foreground">
                      {row.sourceSystem}
                    </td>
                    <td className="px-2 py-2">
                      <Badge
                        className={cn(
                          "text-[10px]",
                          getOverallVerdictTone(row.overallVerdict),
                        )}
                        variant="outline"
                      >
                        {formatOverallVerdictLabel(row.overallVerdict)}
                      </Badge>
                    </td>
                    <td className="px-2 py-2 text-muted-foreground">
                      {row.packageCount}
                    </td>
                    <td className="px-2 py-2">
                      {row.isStale ? (
                        <Badge
                          className="border-amber-500/40 bg-amber-500/10 text-[10px] text-amber-800 dark:text-amber-200"
                          variant="outline"
                        >
                          Stale
                        </Badge>
                      ) : (
                        <span className="text-muted-foreground">Current</span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right">
                      <Button
                        onClick={() => onOpenScorecard(row.runId)}
                        size="xs"
                        type="button"
                        variant="outline"
                      >
                        Scorecard
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}
    </div>
  );
}
