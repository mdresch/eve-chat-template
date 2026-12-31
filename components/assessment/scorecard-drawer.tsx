"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangleIcon,
  CheckCircle2Icon,
  DownloadIcon,
  HelpCircleIcon,
  RefreshCwIcon,
  ShieldAlertIcon,
  ShieldCheckIcon,
  XCircleIcon,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  CONTROL_VERDICTS,
  NON_CERTIFICATION_NOTICE,
  getConformanceDisplayLabel,
  type AssessmentFindingOverrideRecord,
  type ControlVerdict,
  type OverallVerdict,
} from "@/lib/assessment/types";
import { resolveEffectiveFindingVerdict } from "@/lib/assessment/verdict-lattice";
import type {
  AssessmentRunDetailDto,
  AssessmentRunListItemDto,
  StandardPackageSummaryDto,
} from "@/lib/db/assessments";
import { cn } from "@/lib/utils";

export function formatOverallVerdictLabel(verdict: OverallVerdict): string {
  switch (verdict) {
    case "meets_criteria":
      return "Meets criteria";
    case "conditional_remediation_required":
      return "Conditional";
    case "unassessable_evidence_gap":
      return "Unassessable";
    case "blocked_mandatory_failure":
      return "Blocked";
  }
}

export function getOverallVerdictTone(verdict: OverallVerdict): string {
  switch (verdict) {
    case "meets_criteria":
      return "border-emerald-500/40 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200";
    case "conditional_remediation_required":
      return "border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-200";
    case "unassessable_evidence_gap":
      return "border-border bg-muted/60 text-muted-foreground";
    case "blocked_mandatory_failure":
      return "border-red-500/40 bg-red-500/10 text-red-800 dark:text-red-200";
  }
}

export function formatControlVerdictLabel(verdict: ControlVerdict): string {
  switch (verdict) {
    case "satisfied":
      return "Satisfied";
    case "partial":
      return "Partial";
    case "failed":
      return "Failed";
    case "not_applicable":
      return "N/A";
    case "unassessable":
      return "Unassessable";
  }
}

function getControlVerdictTone(verdict: ControlVerdict): string {
  switch (verdict) {
    case "satisfied":
      return "border-emerald-500/40 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200";
    case "partial":
      return "border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-200";
    case "failed":
      return "border-red-500/40 bg-red-500/10 text-red-800 dark:text-red-200";
    case "not_applicable":
    case "unassessable":
      return "border-border bg-muted/60 text-muted-foreground";
  }
}

function OverallVerdictIcon({
  verdict,
  className,
}: {
  readonly verdict: OverallVerdict;
  readonly className?: string;
}) {
  switch (verdict) {
    case "meets_criteria":
      return <CheckCircle2Icon className={className} />;
    case "conditional_remediation_required":
      return <AlertTriangleIcon className={className} />;
    case "unassessable_evidence_gap":
      return <HelpCircleIcon className={className} />;
    case "blocked_mandatory_failure":
      return <XCircleIcon className={className} />;
  }
}

function formatPercent(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "—";
  return `${Math.round(value * 100)}%`;
}

export function AssessmentScorecardDialog({
  detail,
  loading = false,
  onDetailChange,
  onOpenChange,
  onReassess,
  open,
  reassessBusy = false,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly detail: AssessmentRunDetailDto | null;
  readonly loading?: boolean;
  readonly onDetailChange?: (next: AssessmentRunDetailDto) => void;
  readonly onReassess?: () => void;
  readonly reassessBusy?: boolean;
}) {
  const [verdictFilter, setVerdictFilter] = useState<string>("all");
  const [packageFilter, setPackageFilter] = useState<string>("all");
  const [overrideTargetId, setOverrideTargetId] = useState<string | null>(null);
  const [overrideVerdict, setOverrideVerdict] =
    useState<ControlVerdict>("not_applicable");
  const [overrideRationale, setOverrideRationale] = useState("");
  const [overrideBusy, setOverrideBusy] = useState(false);
  const [overrideError, setOverrideError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setOverrideTargetId(null);
      setOverrideRationale("");
      setOverrideError(null);
      setVerdictFilter("all");
      setPackageFilter("all");
    }
  }, [open]);

  const overridesByFindingId = useMemo(() => {
    const map = new Map<string, AssessmentFindingOverrideRecord[]>();
    for (const ovr of detail?.overrides ?? []) {
      const list = map.get(ovr.findingId) ?? [];
      list.push(ovr);
      map.set(ovr.findingId, list);
    }
    return map;
  }, [detail?.overrides]);

  const packageById = useMemo(
    () => new Map((detail?.packages ?? []).map((p) => [p.id, p])),
    [detail?.packages],
  );

  const controlById = useMemo(
    () => new Map((detail?.controls ?? []).map((c) => [c.id, c])),
    [detail?.controls],
  );

  const filteredFindings = useMemo(() => {
    if (!detail) return [];
    return detail.findings.filter((finding) => {
      if (packageFilter !== "all" && finding.packageId !== packageFilter) {
        return false;
      }
      if (verdictFilter !== "all") {
        const eff = resolveEffectiveFindingVerdict(finding, overridesByFindingId);
        if (eff.verdict !== verdictFilter) return false;
      }
      return true;
    });
  }, [detail, overridesByFindingId, packageFilter, verdictFilter]);

  const submitOverride = useCallback(
    async (findingId: string) => {
      if (!detail) return;
      const rationale = overrideRationale.trim();
      if (rationale.length < 3) {
        setOverrideError("Provide a rationale (at least 3 characters).");
        return;
      }
      setOverrideBusy(true);
      setOverrideError(null);
      try {
        const res = await fetch(`/api/assessments/${encodeURIComponent(detail.run.id)}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            findingId,
            overrideVerdict,
            applicabilityRationale: rationale,
          }),
        });
        const data = (await res.json()) as AssessmentRunDetailDto & {
          error?: string;
        };
        if (!res.ok) {
          throw new Error(data.error ?? "Failed to record override.");
        }
        onDetailChange?.(data);
        setOverrideTargetId(null);
        setOverrideRationale("");
      } catch (err) {
        setOverrideError(
          err instanceof Error ? err.message : "Failed to record override.",
        );
      } finally {
        setOverrideBusy(false);
      }
    },
    [detail, onDetailChange, overrideRationale, overrideVerdict],
  );

  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent className="flex max-h-[88vh] flex-col gap-0 p-0 sm:max-w-4xl">
        <DialogHeader className="shrink-0 border-b border-border px-5 py-4">
          <div className="flex flex-wrap items-start justify-between gap-2 pr-6">
            <div className="min-w-0 space-y-1">
              <DialogTitle className="flex items-center gap-2 text-base">
                <ShieldCheckIcon className="size-4 text-muted-foreground" />
                <span className="truncate">
                  {detail?.subject.title ?? "Assessment scorecard"}
                </span>
              </DialogTitle>
              <DialogDescription className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
                {detail ? (
                  <>
                    <span>{detail.subject.sourceSystem}</span>
                    <span>·</span>
                    <span title={detail.subject.contentHash}>
                      sha256:{detail.subject.contentHash.slice(0, 12)}
                    </span>
                    <span>·</span>
                    <span>rubric v{detail.run.rubricVersion}</span>
                  </>
                ) : (
                  <span>Loading assessment details…</span>
                )}
              </DialogDescription>
            </div>

            {detail ? (
              <div className="flex flex-wrap items-center gap-1.5">
                <Badge
                  className={cn(
                    "gap-1 text-[11px]",
                    getOverallVerdictTone(detail.effectiveHardGate.overallVerdict),
                  )}
                  variant="outline"
                >
                  <OverallVerdictIcon
                    className="size-3"
                    verdict={detail.effectiveHardGate.overallVerdict}
                  />
                  {formatOverallVerdictLabel(
                    detail.effectiveHardGate.overallVerdict,
                  )}
                </Badge>
                <Badge className="text-[11px]" variant="secondary">
                  {detail.effectiveConfidence.label} confidence (
                  {formatPercent(detail.effectiveConfidence.score)})
                </Badge>
                {detail.run.maturityLevel != null ? (
                  <Badge className="text-[11px]" variant="outline">
                    Maturity {detail.run.maturityLevel}/5
                  </Badge>
                ) : null}
              </div>
            ) : null}
          </div>

          {detail ? (
            <div className="mt-3 flex flex-wrap items-center gap-1.5">
              {onReassess ? (
                <Button
                  disabled={reassessBusy}
                  onClick={onReassess}
                  size="xs"
                  type="button"
                  variant="outline"
                >
                  <RefreshCwIcon
                    className={cn("size-3", reassessBusy && "animate-spin")}
                  />
                  {reassessBusy ? "Re-assessing…" : "Re-assess"}
                </Button>
              ) : null}
              <Button asChild size="xs" variant="ghost">
                <a
                  href={`/api/assessments/${encodeURIComponent(detail.run.id)}/export?format=json`}
                >
                  <DownloadIcon className="size-3" />
                  JSON
                </a>
              </Button>
              <Button asChild size="xs" variant="ghost">
                <a
                  href={`/api/assessments/${encodeURIComponent(detail.run.id)}/export?format=openlineage`}
                >
                  <DownloadIcon className="size-3" />
                  OpenLineage
                </a>
              </Button>
              <Button asChild size="xs" variant="ghost">
                <a
                  href={`/api/assessments/${encodeURIComponent(detail.run.id)}/export?format=markdown`}
                >
                  <DownloadIcon className="size-3" />
                  Markdown
                </a>
              </Button>
            </div>
          ) : null}
        </DialogHeader>

        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-4">
          {loading || !detail ? (
            <div className="py-12 text-center text-sm text-muted-foreground">
              Loading scorecard…
            </div>
          ) : (
            <>
              {detail.status.isStale ? (
                <div className="flex items-start gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-900 dark:text-amber-100">
                  <AlertTriangleIcon className="mt-0.5 size-3.5 shrink-0" />
                  <div>
                    <span className="font-medium">Stale assessment.</span>{" "}
                    {detail.status.staleReason?.details ??
                      "Upstream evidence or a standard edition changed after this immutable run completed."}
                  </div>
                </div>
              ) : null}

              {/* Assessed packages labeled strictly by conformance_mode */}
              <section className="space-y-2">
                <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                  Assessed Standard Packages
                </h3>
                <div className="flex flex-wrap gap-2">
                  {detail.packages.map((pkg) => (
                    <div
                      className="flex flex-wrap items-center gap-1.5 rounded-md border border-border bg-muted/20 px-2.5 py-1.5 text-xs"
                      key={pkg.id}
                    >
                      <span className="font-medium">{pkg.name}</span>
                      <Badge className="text-[10px]" variant="outline">
                        {getConformanceDisplayLabel(pkg.conformanceMode)}
                      </Badge>
                      <span className="font-mono text-[10px] text-muted-foreground">
                        {pkg.contentOrigin}
                      </span>
                    </div>
                  ))}
                </div>
              </section>

              {/* Gating reasons */}
              {detail.effectiveHardGate.gatingReasons.length > 0 ? (
                <section className="space-y-1.5 rounded-md border border-border bg-muted/20 px-3 py-2.5">
                  <h3 className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                    Hard-Gate Determination
                  </h3>
                  <ul className="space-y-1 text-xs text-foreground">
                    {detail.effectiveHardGate.gatingReasons.map((reason, idx) => (
                      <li key={idx}>• {reason}</li>
                    ))}
                  </ul>
                </section>
              ) : null}

              {/* Multidimensional breakdown (never averaged into one score) */}
              <section className="space-y-2">
                <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                  Multidimensional Breakdown
                </h3>
                <div className="overflow-x-auto rounded-md border border-border">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-border bg-muted/40 text-[11px] text-muted-foreground">
                      <tr>
                        <th className="px-3 py-2 font-medium">Dimension</th>
                        <th className="px-2 py-2 font-medium">Applicable</th>
                        <th className="px-2 py-2 font-medium">Satisfied</th>
                        <th className="px-2 py-2 font-medium">Partial</th>
                        <th className="px-2 py-2 font-medium">Failed</th>
                        <th className="px-2 py-2 font-medium">Unassessable</th>
                        <th className="px-2 py-2 font-medium">Coverage</th>
                        <th className="px-3 py-2 text-right font-medium">Score</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/70">
                      {detail.run.dimensionScores.map((dim) => (
                        <tr key={dim.dimension}>
                          <td className="px-3 py-1.5 font-mono text-[11px]">
                            {dim.dimension}
                          </td>
                          <td className="px-2 py-1.5">{dim.applicableCount}</td>
                          <td className="px-2 py-1.5 text-emerald-700 dark:text-emerald-300">
                            {dim.satisfiedCount}
                          </td>
                          <td className="px-2 py-1.5 text-amber-700 dark:text-amber-300">
                            {dim.partialCount}
                          </td>
                          <td className="px-2 py-1.5 text-red-700 dark:text-red-300">
                            {dim.failedCount}
                          </td>
                          <td className="px-2 py-1.5 text-muted-foreground">
                            {dim.unassessableCount}
                          </td>
                          <td className="px-2 py-1.5">
                            {formatPercent(dim.coverageRatio)}
                          </td>
                          <td className="px-3 py-1.5 text-right font-medium">
                            {formatPercent(dim.weightedScore)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>

              {/* v1 -> v2 drift summary */}
              {detail.drift ? (
                <section className="space-y-2 rounded-md border border-border bg-muted/20 px-3 py-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                      Drift vs. Previous Run
                    </h3>
                    <div className="flex flex-wrap items-center gap-2 text-[11px]">
                      <span className="text-emerald-700 dark:text-emerald-300">
                        +{detail.drift.summary.improvedCount} improved
                      </span>
                      <span className="text-red-700 dark:text-red-300">
                        -{detail.drift.summary.regressedCount} regressed
                      </span>
                      <span className="text-muted-foreground">
                        {detail.drift.summary.unchangedCount} unchanged
                      </span>
                      {detail.drift.summary.newlyApplicableCount > 0 ? (
                        <span className="text-muted-foreground">
                          {detail.drift.summary.newlyApplicableCount} new
                        </span>
                      ) : null}
                    </div>
                  </div>
                </section>
              ) : null}

              {/* Per-control findings with append-only human override */}
              <section className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                    Control Findings ({filteredFindings.length}/{detail.findings.length})
                  </h3>
                  <div className="flex flex-wrap items-center gap-2">
                    <Select onValueChange={setPackageFilter} value={packageFilter}>
                      <SelectTrigger className="h-7 w-40 text-xs">
                        <SelectValue placeholder="Package" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">All packages</SelectItem>
                        {detail.packages.map((pkg) => (
                          <SelectItem key={pkg.id} value={pkg.id}>
                            {pkg.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <Select onValueChange={setVerdictFilter} value={verdictFilter}>
                      <SelectTrigger className="h-7 w-36 text-xs">
                        <SelectValue placeholder="Verdict" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">All verdicts</SelectItem>
                        {CONTROL_VERDICTS.map((verdict) => (
                          <SelectItem key={verdict} value={verdict}>
                            {formatControlVerdictLabel(verdict)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                <div className="divide-y divide-border rounded-md border border-border">
                  {filteredFindings.length === 0 ? (
                    <div className="px-3 py-6 text-center text-xs text-muted-foreground">
                      No findings match the current filter.
                    </div>
                  ) : (
                    filteredFindings.map((finding) => {
                      const pkg = packageById.get(finding.packageId);
                      const ctrl = controlById.get(finding.controlId);
                      const eff = resolveEffectiveFindingVerdict(
                        finding,
                        overridesByFindingId,
                      );
                      const isEditingOverride = overrideTargetId === finding.id;

                      return (
                        <div className="space-y-2 px-3 py-2.5 text-xs" key={finding.id}>
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="min-w-0 flex-1 space-y-0.5">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-mono text-[11px] font-medium">
                                  {finding.controlCode ?? ctrl?.controlCode ?? finding.controlId}
                                </span>
                                {ctrl?.mandatory ? (
                                  <Badge className="px-1 py-0 text-[9px]" variant="outline">
                                    mandatory
                                  </Badge>
                                ) : null}
                                <span className="text-[11px] text-muted-foreground">
                                  {pkg?.name ?? finding.packageId}
                                </span>
                              </div>
                              {ctrl?.title ? (
                                <p className="font-medium text-foreground">
                                  {ctrl.title}
                                </p>
                              ) : null}
                            </div>

                            <div className="flex shrink-0 items-center gap-1.5">
                              <Badge
                                className={cn(
                                  "text-[10px]",
                                  getControlVerdictTone(eff.verdict),
                                )}
                                variant="outline"
                              >
                                {formatControlVerdictLabel(eff.verdict)}
                              </Badge>
                              <span className="font-mono text-[10px] text-muted-foreground">
                                {eff.evaluatorTier}
                              </span>
                              <Button
                                onClick={() => {
                                  if (isEditingOverride) {
                                    setOverrideTargetId(null);
                                  } else {
                                    setOverrideTargetId(finding.id);
                                    setOverrideVerdict(eff.verdict);
                                    setOverrideRationale("");
                                    setOverrideError(null);
                                  }
                                }}
                                size="xs"
                                type="button"
                                variant="ghost"
                              >
                                {isEditingOverride ? "Cancel" : "Override"}
                              </Button>
                            </div>
                          </div>

                          {finding.gapDiagnosis ? (
                            <p className="text-muted-foreground">
                              {finding.gapDiagnosis}
                            </p>
                          ) : null}

                          {finding.remediation ? (
                            <p className="text-foreground/90">
                              <span className="font-medium">Remediation:</span>{" "}
                              {finding.remediation}
                            </p>
                          ) : null}

                          {finding.evidenceRefs.length > 0 ? (
                            <div className="space-y-1">
                              {finding.evidenceRefs.map((ref, idx) => (
                                <div
                                  className="rounded border border-border/70 bg-muted/30 px-2 py-1 text-[11px]"
                                  key={idx}
                                >
                                  <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10px] text-muted-foreground">
                                    <span>sha256:{ref.contentHash.slice(0, 10)}</span>
                                    {ref.pageOrRow ? <span>{ref.pageOrRow}</span> : null}
                                    {ref.reusedFromControlId ? (
                                      <Badge className="px-1 py-0 text-[9px]" variant="secondary">
                                        reused from {ref.reusedFromControlId}
                                      </Badge>
                                    ) : null}
                                  </div>
                                  {ref.excerpt ? (
                                    <p className="mt-0.5 line-clamp-2 text-muted-foreground">
                                      {ref.excerpt}
                                    </p>
                                  ) : null}
                                </div>
                              ))}
                            </div>
                          ) : null}

                          {eff.overridden && eff.latestOverride ? (
                            <div className="rounded border border-border bg-muted/40 px-2 py-1 text-[11px]">
                              <span className="font-medium">Human override</span>{" "}
                              (original automated finding preserved:{" "}
                              <span className="font-mono">{finding.verdict}</span>) —{" "}
                              {eff.latestOverride.applicabilityRationale}
                            </div>
                          ) : null}

                          {isEditingOverride ? (
                            <div className="space-y-2 rounded border border-border bg-background p-2.5">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-[11px] font-medium">
                                  Override verdict:
                                </span>
                                <Select
                                  onValueChange={(value) =>
                                    setOverrideVerdict(value as ControlVerdict)
                                  }
                                  value={overrideVerdict}
                                >
                                  <SelectTrigger className="h-7 w-40 text-xs">
                                    <SelectValue />
                                  </SelectTrigger>
                                  <SelectContent>
                                    {CONTROL_VERDICTS.map((verdict) => (
                                      <SelectItem key={verdict} value={verdict}>
                                        {formatControlVerdictLabel(verdict)}
                                      </SelectItem>
                                    ))}
                                  </SelectContent>
                                </Select>
                              </div>
                              <Textarea
                                className="min-h-16 text-xs"
                                onChange={(e) => setOverrideRationale(e.target.value)}
                                placeholder="Required rationale for this append-only override (logged to execution_audit_log)…"
                                value={overrideRationale}
                              />
                              {overrideError ? (
                                <p className="text-[11px] text-red-600 dark:text-red-400">
                                  {overrideError}
                                </p>
                              ) : null}
                              <div className="flex justify-end gap-2">
                                <Button
                                  disabled={overrideBusy}
                                  onClick={() => void submitOverride(finding.id)}
                                  size="xs"
                                  type="button"
                                >
                                  {overrideBusy ? "Recording…" : "Append override"}
                                </Button>
                              </div>
                            </div>
                          ) : null}
                        </div>
                      );
                    })
                  )}
                </div>
              </section>
            </>
          )}
        </div>

        <DialogFooter className="shrink-0 border-t border-border px-5 py-3 sm:justify-between">
          <p className="text-[10px] leading-relaxed text-muted-foreground">
            {NON_CERTIFICATION_NOTICE}
          </p>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const DEFAULT_QUICK_SLUGS = ["iso-42001", "nist-ai-rmf", "eu-ai-act"];

/**
 * Level-1 compact Scorecard pill for `CanvasHost` and `/library`.
 * Clicking an existing assessment opens the Level-2 `AssessmentScorecardDialog`;
 * clicking when unassessed opens a quick standard-package selector.
 */
export function ArtifactScorecardPill({
  artifactId,
  artifactTitle,
  workspaceId,
}: {
  readonly artifactId: string;
  readonly artifactTitle: string;
  readonly workspaceId: string | null;
}) {
  const [latestRun, setLatestRun] = useState<AssessmentRunListItemDto | null>(
    null,
  );
  const [scorecardOpen, setScorecardOpen] = useState(false);
  const [detail, setDetail] = useState<AssessmentRunDetailDto | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const [quickOpen, setQuickOpen] = useState(false);
  const [packages, setPackages] = useState<readonly StandardPackageSummaryDto[]>(
    [],
  );
  const [selectedSlugs, setSelectedSlugs] = useState<string[]>(
    DEFAULT_QUICK_SLUGS,
  );
  const [runBusy, setRunBusy] = useState(false);
  const [runError, setRunError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLatestRun(null);
    setDetail(null);

    void fetch(
      `/api/assessments?artifactId=${encodeURIComponent(artifactId)}&limit=1`,
    )
      .then(async (res) => {
        if (!res.ok) return;
        const data = (await res.json()) as {
          assessments?: AssessmentRunListItemDto[];
        };
        if (!cancelled) {
          setLatestRun(data.assessments?.[0] ?? null);
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [artifactId]);

  const loadRunDetail = useCallback(async (runId: string) => {
    setDetailLoading(true);
    try {
      const res = await fetch(`/api/assessments/${encodeURIComponent(runId)}`);
      if (!res.ok) return;
      const data = (await res.json()) as AssessmentRunDetailDto;
      setDetail(data);
    } finally {
      setDetailLoading(false);
    }
  }, []);

  const openQuickPicker = useCallback(async () => {
    setRunError(null);
    setQuickOpen(true);
    if (packages.length === 0) {
      const res = await fetch("/api/standards?status=active");
      if (res.ok) {
        const data = (await res.json()) as {
          packages?: StandardPackageSummaryDto[];
        };
        setPackages(data.packages ?? []);
      }
    }
  }, [packages.length]);

  const runQuickAssessment = useCallback(async () => {
    if (selectedSlugs.length === 0) {
      setRunError("Select at least one standard package.");
      return;
    }
    setRunBusy(true);
    setRunError(null);
    try {
      const res = await fetch("/api/assessments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          workspaceId,
          subjectKind: "workspace_artifact",
          sourceSystem: "eve",
          title: artifactTitle,
          internalArtifactId: artifactId,
          packageSlugs: selectedSlugs,
        }),
      });
      const data = (await res.json()) as {
        detail?: AssessmentRunDetailDto;
        error?: string;
      };
      if (!res.ok || !data.detail) {
        throw new Error(data.error ?? "Assessment failed.");
      }
      setDetail(data.detail);
      setLatestRun({
        id: data.detail.run.id,
        workspaceId: data.detail.run.workspaceId,
        subjectId: data.detail.run.subjectId,
        subjectTitle: data.detail.subject.title,
        subjectKind: data.detail.subject.subjectKind,
        sourceSystem: data.detail.subject.sourceSystem,
        contentHash: data.detail.subject.contentHash,
        internalArtifactId: data.detail.subject.internalArtifactId,
        jobId: data.detail.run.jobId,
        previousRunId: data.detail.run.previousRunId,
        packageIds: data.detail.run.packageIds,
        overallVerdict: data.detail.effectiveHardGate.overallVerdict,
        confidenceScore: data.detail.effectiveConfidence.score,
        confidenceLabel: data.detail.effectiveConfidence.label,
        maturityLevel: data.detail.run.maturityLevel,
        isStale: data.detail.status.isStale,
        staleReason: data.detail.status.staleReason,
        supersededByRunId: data.detail.status.supersededByRunId,
        createdAt: data.detail.run.createdAt,
      });
      setQuickOpen(false);
      setScorecardOpen(true);
    } catch (err) {
      setRunError(err instanceof Error ? err.message : "Assessment failed.");
    } finally {
      setRunBusy(false);
    }
  }, [artifactId, artifactTitle, selectedSlugs, workspaceId]);

  const toggleSlug = (slug: string) => {
    setSelectedSlugs((prev) =>
      prev.includes(slug) ? prev.filter((s) => s !== slug) : [...prev, slug],
    );
  };

  return (
    <>
      {latestRun ? (
        <button
          className={cn(
            "inline-flex h-5 shrink-0 items-center gap-1 rounded border px-1.5 text-[10px] font-medium transition-colors hover:opacity-90",
            getOverallVerdictTone(latestRun.overallVerdict),
          )}
          onClick={() => {
            setScorecardOpen(true);
            void loadRunDetail(latestRun.id);
          }}
          title={`Open scorecard (${latestRun.confidenceLabel} confidence${latestRun.isStale ? ", stale" : ""})`}
          type="button"
        >
          {latestRun.overallVerdict === "blocked_mandatory_failure" ? (
            <ShieldAlertIcon className="size-2.5" />
          ) : (
            <ShieldCheckIcon className="size-2.5" />
          )}
          <span>{formatOverallVerdictLabel(latestRun.overallVerdict)}</span>
          {latestRun.isStale ? (
            <span className="size-1.5 rounded-full bg-amber-500" />
          ) : null}
        </button>
      ) : (
        <Button
          className="h-5 shrink-0 gap-1 px-1.5 text-[10px] text-muted-foreground hover:text-foreground"
          onClick={() => void openQuickPicker()}
          size="xs"
          title="Assess artifact against standards"
          type="button"
          variant="ghost"
        >
          <ShieldCheckIcon className="size-3" />
          Assess
        </Button>
      )}

      <AssessmentScorecardDialog
        detail={detail}
        loading={detailLoading}
        onDetailChange={(next) => {
          setDetail(next);
          setLatestRun((prev) =>
            prev && prev.id === next.run.id
              ? {
                  ...prev,
                  overallVerdict: next.effectiveHardGate.overallVerdict,
                  confidenceScore: next.effectiveConfidence.score,
                  confidenceLabel: next.effectiveConfidence.label,
                }
              : prev,
          );
        }}
        onOpenChange={setScorecardOpen}
        onReassess={() => {
          setScorecardOpen(false);
          void openQuickPicker();
        }}
        open={scorecardOpen}
        reassessBusy={runBusy}
      />

      <Dialog onOpenChange={setQuickOpen} open={quickOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-sm">Assess artifact</DialogTitle>
            <DialogDescription className="text-xs">
              Select one or more standard packages to run an independent Tier A
              assessment on{" "}
              <span className="font-medium text-foreground">{artifactTitle}</span>.
            </DialogDescription>
          </DialogHeader>

          <div className="max-h-64 space-y-1.5 overflow-y-auto py-1">
            {packages.length === 0 ? (
              <p className="py-4 text-center text-xs text-muted-foreground">
                Loading standard packages…
              </p>
            ) : (
              packages.map((pkg) => {
                const checked = selectedSlugs.includes(pkg.slug);
                return (
                  <label
                    className="flex cursor-pointer items-center justify-between gap-2 rounded-md border border-border px-2.5 py-2 text-xs hover:bg-muted/40"
                    key={pkg.id}
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <input
                        checked={checked}
                        className="size-3.5 rounded border-border"
                        onChange={() => toggleSlug(pkg.slug)}
                        type="checkbox"
                      />
                      <span className="truncate font-medium">{pkg.name}</span>
                    </span>
                    <Badge className="shrink-0 text-[9px]" variant="outline">
                      {getConformanceDisplayLabel(pkg.conformanceMode)}
                    </Badge>
                  </label>
                );
              })
            )}
          </div>

          {runError ? (
            <p className="text-xs text-red-600 dark:text-red-400">{runError}</p>
          ) : null}

          <DialogFooter className="gap-2 sm:gap-2">
            <Button
              onClick={() => setQuickOpen(false)}
              size="sm"
              type="button"
              variant="outline"
            >
              Cancel
            </Button>
            <Button
              disabled={runBusy || selectedSlugs.length === 0}
              onClick={() => void runQuickAssessment()}
              size="sm"
              type="button"
            >
              <ShieldCheckIcon className="size-3.5" />
              {runBusy ? "Assessing…" : "Run assessment"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
