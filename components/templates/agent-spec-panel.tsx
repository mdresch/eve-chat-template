"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { PlayIcon, ShieldCheckIcon } from "lucide-react";
import {
  AssessmentScorecardDialog,
  formatOverallVerdictLabel,
  getOverallVerdictTone,
} from "@/components/assessment/scorecard-drawer";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { getConformanceDisplayLabel } from "@/lib/assessment/types";
import type {
  AssessmentRunDetailDto,
  StandardPackageSummaryDto,
} from "@/lib/db/assessments";
import type { ExecuteTemplateAgentResult } from "@/lib/db/template-agents";
import {
  TEMPLATE_TARGET_ARTIFACT_KINDS,
  type TemplateAgentSpec,
  type TemplateTargetArtifactKind,
} from "@/lib/templates/types";
import { cn } from "@/lib/utils";

export function AgentSpecPanel({
  onChange,
  templateId,
  value,
  versionId,
}: {
  readonly templateId: string | null;
  readonly versionId: string | null;
  readonly value: TemplateAgentSpec | null;
  readonly onChange: (next: TemplateAgentSpec | null) => void;
}) {
  const [open, setOpen] = useState(value?.mode === "template_agent");
  const [packages, setPackages] = useState<readonly StandardPackageSummaryDto[]>(
    [],
  );
  const [runBusy, setRunBusy] = useState(false);
  const [runError, setRunError] = useState<string | null>(null);
  const [lastResult, setLastResult] =
    useState<ExecuteTemplateAgentResult | null>(null);
  const [scorecardOpen, setScorecardOpen] = useState(false);
  const [scorecardDetail, setScorecardDetail] =
    useState<AssessmentRunDetailDto | null>(null);

  const spec: TemplateAgentSpec = value ?? {
    mode: "prompt",
    targetArtifactKind: "document",
    applicableStandardIds: [],
    targetMaturityLevel: 3,
    maxRefinementLoops: 1,
    maxCostUsd: 1.0,
    maxTokens: 60000,
    passPolicy: "meets_criteria",
    contextContract: {
      requiredMemoryKeys: [],
      requiredFolderPaths: [],
      blockOnMissingRequired: true,
    },
  };

  useEffect(() => {
    if (!open || packages.length > 0) return;
    let cancelled = false;
    void fetch("/api/standards?status=active")
      .then(async (res) => {
        if (!res.ok) return;
        const data = (await res.json()) as {
          packages?: StandardPackageSummaryDto[];
        };
        if (!cancelled) {
          setPackages(data.packages ?? []);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [open, packages.length]);

  const updateSpec = (patch: Partial<TemplateAgentSpec>) => {
    onChange({
      ...spec,
      ...patch,
    });
  };

  const toggleStandard = (pkgId: string) => {
    const exists = spec.applicableStandardIds.includes(pkgId);
    updateSpec({
      applicableStandardIds: exists
        ? spec.applicableStandardIds.filter((id) => id !== pkgId)
        : [...spec.applicableStandardIds, pkgId],
    });
  };

  const runAgent = async () => {
    if (!templateId) return;
    setRunBusy(true);
    setRunError(null);
    try {
      const res = await fetch(
        `/api/templates/${encodeURIComponent(templateId)}/run-agent`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            versionId,
            packageIds:
              spec.applicableStandardIds.length > 0
                ? spec.applicableStandardIds
                : undefined,
          }),
        },
      );
      const data = (await res.json()) as ExecuteTemplateAgentResult & {
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error ?? "Template agent run failed.");
      }
      setLastResult(data);
      setScorecardDetail(data.finalAssessment ?? data.initialAssessment);
    } catch (err) {
      setRunError(
        err instanceof Error ? err.message : "Template agent run failed.",
      );
    } finally {
      setRunBusy(false);
    }
  };

  return (
    <Collapsible
      className="rounded-lg border border-border bg-card"
      onOpenChange={setOpen}
      open={open}
    >
      <CollapsibleTrigger asChild>
        <button
          className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left text-xs font-medium hover:bg-muted/30"
          type="button"
        >
          <span className="flex items-center gap-2">
            <ShieldCheckIcon className="size-3.5 text-muted-foreground" />
            <span>Agent Spec &amp; Standards</span>
            <Badge className="text-[10px]" variant="outline">
              {spec.mode === "template_agent"
                ? `Agent · ${spec.applicableStandardIds.length} std`
                : "Prompt only"}
            </Badge>
          </span>
          <span className="text-[11px] text-muted-foreground">
            {open ? "Hide" : "Configure"}
          </span>
        </button>
      </CollapsibleTrigger>

      <CollapsibleContent className="space-y-3 border-t border-border px-3.5 py-3 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex rounded-md border border-border bg-muted/30 p-0.5 text-[11px]">
            {(
              [
                ["prompt", "Prompt template"],
                ["template_agent", "Template agent"],
              ] as const
            ).map(([mode, label]) => (
              <button
                className={cn(
                  "rounded px-2 py-1 transition-colors",
                  spec.mode === mode
                    ? "bg-background font-medium text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground",
                )}
                key={mode}
                onClick={() => updateSpec({ mode })}
                type="button"
              >
                {label}
              </button>
            ))}
          </div>

          {templateId ? (
            <Button
              disabled={runBusy}
              onClick={() => void runAgent()}
              size="xs"
              type="button"
            >
              <PlayIcon className="size-3" />
              {runBusy ? "Running…" : "Run template agent"}
            </Button>
          ) : (
            <span className="text-[11px] text-muted-foreground">
              Save template first to run
            </span>
          )}
        </div>

        <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-1">
            <label className="text-[11px] text-muted-foreground">
              Target canvas
            </label>
            <Select
              onValueChange={(v) =>
                updateSpec({ targetArtifactKind: v as TemplateTargetArtifactKind })
              }
              value={spec.targetArtifactKind}
            >
              <SelectTrigger className="h-8 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {TEMPLATE_TARGET_ARTIFACT_KINDS.map((kind) => (
                  <SelectItem key={kind} value={kind}>
                    {kind}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1">
            <label className="text-[11px] text-muted-foreground">
              Max refinement loops (0–2)
            </label>
            <Input
              className="h-8 text-xs"
              max={2}
              min={0}
              onChange={(e) =>
                updateSpec({
                  maxRefinementLoops: Math.max(
                    0,
                    Math.min(2, Number.parseInt(e.target.value, 10) || 0),
                  ),
                })
              }
              type="number"
              value={spec.maxRefinementLoops}
            />
          </div>

          <div className="space-y-1">
            <label className="text-[11px] text-muted-foreground">
              Target maturity (1–5)
            </label>
            <Input
              className="h-8 text-xs"
              max={5}
              min={1}
              onChange={(e) =>
                updateSpec({
                  targetMaturityLevel: Math.max(
                    1,
                    Math.min(5, Number.parseInt(e.target.value, 10) || 3),
                  ),
                })
              }
              type="number"
              value={spec.targetMaturityLevel ?? 3}
            />
          </div>

          <div className="space-y-1">
            <label className="text-[11px] text-muted-foreground">
              Budget cap (USD)
            </label>
            <Input
              className="h-8 text-xs"
              min={0.01}
              onChange={(e) =>
                updateSpec({
                  maxCostUsd: Math.max(0.01, Number(e.target.value) || 1),
                })
              }
              step="0.1"
              type="number"
              value={spec.maxCostUsd ?? 1}
            />
          </div>
        </div>

        <div className="grid gap-2.5 sm:grid-cols-2">
          <div className="space-y-1">
            <label className="text-[11px] text-muted-foreground">
              Required memory keys (comma-separated)
            </label>
            <Input
              className="h-8 text-xs"
              onChange={(e) =>
                updateSpec({
                  contextContract: {
                    ...(spec.contextContract ?? {}),
                    requiredMemoryKeys: e.target.value
                      .split(",")
                      .map((s) => s.trim())
                      .filter(Boolean),
                  },
                })
              }
              placeholder="e.g., ai-policy-scope, risk-owner"
              value={(spec.contextContract?.requiredMemoryKeys ?? []).join(", ")}
            />
          </div>
          <div className="space-y-1">
            <label className="text-[11px] text-muted-foreground">
              Required Library folders (comma-separated)
            </label>
            <Input
              className="h-8 text-xs"
              onChange={(e) =>
                updateSpec({
                  contextContract: {
                    ...(spec.contextContract ?? {}),
                    requiredFolderPaths: e.target.value
                      .split(",")
                      .map((s) => s.trim())
                      .filter(Boolean),
                  },
                })
              }
              placeholder="e.g., /policies, /evidence"
              value={(spec.contextContract?.requiredFolderPaths ?? []).join(", ")}
            />
          </div>
        </div>

        <div className="space-y-1.5">
          <span className="text-[11px] text-muted-foreground">
            Applicable standard packages (save as new draft version to persist)
          </span>
          <div className="grid gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
            {packages.length === 0 ? (
              <p className="text-[11px] text-muted-foreground">
                Loading standard packages…
              </p>
            ) : (
              packages.map((pkg) => {
                const checked = spec.applicableStandardIds.includes(pkg.id);
                return (
                  <label
                    className={cn(
                      "flex cursor-pointer items-center justify-between gap-2 rounded border px-2 py-1 text-[11px]",
                      checked
                        ? "border-foreground/30 bg-muted/40"
                        : "border-border hover:bg-muted/20",
                    )}
                    key={pkg.id}
                  >
                    <span className="flex min-w-0 items-center gap-1.5">
                      <input
                        checked={checked}
                        className="size-3 rounded border-border"
                        onChange={() => toggleStandard(pkg.id)}
                        type="checkbox"
                      />
                      <span className="truncate font-medium">{pkg.name}</span>
                    </span>
                    <span className="shrink-0 text-[9px] text-muted-foreground">
                      {getConformanceDisplayLabel(pkg.conformanceMode)
                        .split(" ")
                        .slice(-1)[0]}
                    </span>
                  </label>
                );
              })
            )}
          </div>
        </div>

        {runError ? (
          <p className="text-xs text-red-600 dark:text-red-400">{runError}</p>
        ) : null}

        {lastResult ? (
          <div className="space-y-1.5 rounded-md border border-border bg-muted/20 p-2.5 text-[11px]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-medium">Last run:</span>
                <Badge className="text-[10px]" variant="outline">
                  {lastResult.run.stopReason ?? "completed"}
                </Badge>
                <span className="text-muted-foreground">
                  {lastResult.run.refinementIterations} refinement loop(s)
                </span>
                {lastResult.finalAssessment ? (
                  <Badge
                    className={cn(
                      "text-[10px]",
                      getOverallVerdictTone(
                        lastResult.finalAssessment.effectiveHardGate
                          .overallVerdict,
                      ),
                    )}
                    variant="outline"
                  >
                    {formatOverallVerdictLabel(
                      lastResult.finalAssessment.effectiveHardGate
                        .overallVerdict,
                    )}
                  </Badge>
                ) : null}
              </div>

              <div className="flex items-center gap-2">
                {lastResult.artifactId ? (
                  <Link
                    className="text-muted-foreground underline hover:text-foreground"
                    href="/library"
                  >
                    Library
                  </Link>
                ) : null}
                {scorecardDetail ? (
                  <Button
                    onClick={() => setScorecardOpen(true)}
                    size="xs"
                    type="button"
                    variant="outline"
                  >
                    Scorecard
                  </Button>
                ) : null}
              </div>
            </div>
            <p className="text-muted-foreground">{lastResult.stopExplanation}</p>
            {lastResult.drift ? (
              <p className="text-muted-foreground">
                v1 → v2 drift: +{lastResult.drift.summary.improvedCount}{" "}
                improved, -{lastResult.drift.summary.regressedCount} regressed
              </p>
            ) : null}
          </div>
        ) : null}

        <AssessmentScorecardDialog
          detail={scorecardDetail}
          onDetailChange={setScorecardDetail}
          onOpenChange={setScorecardOpen}
          open={scorecardOpen}
        />
      </CollapsibleContent>
    </Collapsible>
  );
}
