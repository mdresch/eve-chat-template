"use client";

import { upload } from "@vercel/blob/client";
import { useCallback, useMemo, useState } from "react";
import {
  AlertTriangleIcon,
  FileUpIcon,
  PlusIcon,
  SearchIcon,
  ShieldCheckIcon,
} from "lucide-react";
import { AssuranceProposalsTab } from "@/components/assessment/assurance-proposals-tab";
import {
  AssessmentScorecardDialog,
  formatOverallVerdictLabel,
  getOverallVerdictTone,
} from "@/components/assessment/scorecard-drawer";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import type { ImprovementProposalDto } from "@/lib/assessment/improvement-engine";
import {
  ASSESSMENT_DIMENSIONS,
  CONFORMANCE_MODES,
  CONTENT_ORIGINS,
  NON_CERTIFICATION_NOTICE,
  OVERALL_VERDICTS,
  getConformanceDisplayLabel,
  type AssessmentDimension,
  type ConformanceMode,
  type ContentOrigin,
  type OverallVerdict,
} from "@/lib/assessment/types";
import { buildTenantBlobPathname } from "@/lib/chat/attachments";
import type { WorkspaceDto } from "@/lib/chat/workspace-context";
import type {
  AssessmentRunDetailDto,
  AssessmentRunListItemDto,
  StandardPackageDetailDto,
  StandardPackageSummaryDto,
} from "@/lib/db/assessments";
import type { PortfolioAssuranceSummary } from "@/lib/db/improvement";
import { cn } from "@/lib/utils";

type ArtifactOption = {
  readonly id: string;
  readonly title: string;
  readonly kind: string;
  readonly workspaceId: string | null;
};

type SubjectChannel = "workspace_artifact" | "external_document" | "upload";

const DEFAULT_SELECTED_SLUGS = ["iso-42001", "nist-ai-rmf", "eu-ai-act"];

export function AssessmentsConsole({
  initialArtifacts,
  initialAssessments,
  initialPackages,
  initialPortfolio = null,
  initialProposals = [],
  migrationRequired = false,
  userId,
  workspaces,
}: {
  readonly userId: string;
  readonly initialPackages: readonly StandardPackageSummaryDto[];
  readonly initialAssessments: readonly AssessmentRunListItemDto[];
  readonly initialArtifacts: readonly ArtifactOption[];
  readonly initialProposals?: readonly ImprovementProposalDto[];
  readonly initialPortfolio?: PortfolioAssuranceSummary | null;
  readonly workspaces: readonly WorkspaceDto[];
  readonly migrationRequired?: boolean;
}) {
  const [activeTab, setActiveTab] = useState<
    "assessments" | "standards" | "assurance"
  >("assessments");
  const [packages, setPackages] =
    useState<readonly StandardPackageSummaryDto[]>(initialPackages);
  const [assessments, setAssessments] =
    useState<readonly AssessmentRunListItemDto[]>(initialAssessments);

  // Filters
  const [searchQuery, setSearchQuery] = useState("");
  const [verdictFilter, setVerdictFilter] = useState<string>("all");

  // Submission state
  const [composerOpen, setComposerOpen] = useState(
    initialAssessments.length === 0,
  );
  const [channel, setChannel] = useState<SubjectChannel>("external_document");
  const [workspaceId, setWorkspaceId] = useState<string>("none");
  const [artifactId, setArtifactId] = useState<string>(
    initialArtifacts[0]?.id ?? "",
  );
  const [extTitle, setExtTitle] = useState("");
  const [extSourceSystem, setExtSourceSystem] = useState("adpa");
  const [extId, setExtId] = useState("");
  const [extUrl, setExtUrl] = useState("");
  const [extText, setExtText] = useState("");
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [ephemeralSource, setEphemeralSource] = useState(false);
  const [selectedSlugs, setSelectedSlugs] = useState<string[]>(
    DEFAULT_SELECTED_SLUGS,
  );
  const [submitBusy, setSubmitBusy] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitNotice, setSubmitNotice] = useState<string | null>(null);

  // Level-2 Scorecard modal
  const [scorecardOpen, setScorecardOpen] = useState(false);
  const [activeDetail, setActiveDetail] =
    useState<AssessmentRunDetailDto | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  // Standards registry inspection & custom policy creation
  const [inspectedPkg, setInspectedPkg] =
    useState<StandardPackageDetailDto | null>(null);
  const [inspectLoading, setInspectLoading] = useState(false);
  const [customOpen, setCustomOpen] = useState(false);
  const [customSlug, setCustomSlug] = useState("");
  const [customName, setCustomName] = useState("");
  const [customEdition, setCustomEdition] = useState("1.0");
  const [customAuthority, setCustomAuthority] = useState("Internal Governance");
  const [customMode, setCustomMode] = useState<ConformanceMode>(
    "requirement_conformance",
  );
  const [customOrigin, setCustomOrigin] = useState<ContentOrigin>(
    "internal_interpretation",
  );
  const [customSourceRef, setCustomSourceRef] = useState("");
  const [customLicenseNotice, setCustomLicenseNotice] = useState("");
  const [customControlCode, setCustomControlCode] = useState("POL-01");
  const [customControlTitle, setCustomControlTitle] = useState("");
  const [customControlSummary, setCustomControlSummary] = useState("");
  const [customControlDimension, setCustomControlDimension] =
    useState<AssessmentDimension>("organizational_policies");
  const [customBusy, setCustomBusy] = useState(false);
  const [customError, setCustomError] = useState<string | null>(null);

  const filteredAssessments = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return assessments.filter((item) => {
      if (verdictFilter !== "all" && item.overallVerdict !== verdictFilter) {
        return false;
      }
      if (
        q &&
        !item.subjectTitle.toLowerCase().includes(q) &&
        !item.sourceSystem.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [assessments, searchQuery, verdictFilter]);

  const toggleSlug = (slug: string) => {
    setSelectedSlugs((prev) =>
      prev.includes(slug) ? prev.filter((s) => s !== slug) : [...prev, slug],
    );
  };

  const openRunDetail = useCallback(async (runId: string) => {
    setScorecardOpen(true);
    setDetailLoading(true);
    setActiveDetail(null);
    try {
      const res = await fetch(`/api/assessments/${encodeURIComponent(runId)}`);
      if (!res.ok) return;
      const data = (await res.json()) as AssessmentRunDetailDto;
      setActiveDetail(data);
    } finally {
      setDetailLoading(false);
    }
  }, []);

  const toListItem = (detail: AssessmentRunDetailDto): AssessmentRunListItemDto => ({
    id: detail.run.id,
    workspaceId: detail.run.workspaceId,
    subjectId: detail.run.subjectId,
    subjectTitle: detail.subject.title,
    subjectKind: detail.subject.subjectKind,
    sourceSystem: detail.subject.sourceSystem,
    contentHash: detail.subject.contentHash,
    internalArtifactId: detail.subject.internalArtifactId,
    jobId: detail.run.jobId,
    previousRunId: detail.run.previousRunId,
    packageIds: detail.run.packageIds,
    overallVerdict: detail.effectiveHardGate.overallVerdict,
    confidenceScore: detail.effectiveConfidence.score,
    confidenceLabel: detail.effectiveConfidence.label,
    maturityLevel: detail.run.maturityLevel,
    isStale: detail.status.isStale,
    staleReason: detail.status.staleReason,
    supersededByRunId: detail.status.supersededByRunId,
    createdAt: detail.run.createdAt,
  });

  const handleRunAssessment = useCallback(async () => {
    if (selectedSlugs.length === 0) {
      setSubmitError("Select at least one standard package.");
      return;
    }

    setSubmitBusy(true);
    setSubmitError(null);
    setSubmitNotice(null);

    try {
      const scopedWorkspaceId = workspaceId === "none" ? null : workspaceId;
      let payload: Record<string, unknown>;

      if (channel === "workspace_artifact") {
        if (!artifactId) {
          throw new Error("Choose a workspace artifact to assess.");
        }
        payload = {
          workspaceId: scopedWorkspaceId,
          subjectKind: "workspace_artifact",
          sourceSystem: "eve",
          internalArtifactId: artifactId,
          packageSlugs: selectedSlugs,
        };
      } else if (channel === "upload") {
        if (!uploadFile) {
          throw new Error("Select a file to upload and assess.");
        }
        const mimeType = uploadFile.type || "application/octet-stream";
        const pathname = buildTenantBlobPathname(
          userId,
          scopedWorkspaceId,
          uploadFile.name,
          crypto.randomUUID().slice(0, 12),
        );
        const blob = await upload(pathname, uploadFile, {
          access: "private",
          handleUploadUrl: "/api/attachments/upload",
          multipart: uploadFile.size > 4 * 1024 * 1024,
          clientPayload: JSON.stringify({
            mimeType,
            filename: uploadFile.name,
          }),
        });
        const completeRes = await fetch("/api/attachments/complete", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            blobPathname: blob.pathname,
            blobUrl: blob.url,
            filename: uploadFile.name,
            mimeType,
            sizeBytes: uploadFile.size,
            workspaceId: scopedWorkspaceId,
          }),
        });
        const completeData = (await completeRes.json()) as {
          attachment?: { id: string };
          error?: string;
        };
        if (!completeRes.ok || !completeData.attachment?.id) {
          throw new Error(completeData.error ?? "Failed to parse uploaded file.");
        }

        payload = {
          workspaceId: scopedWorkspaceId,
          subjectKind: "workspace_attachment",
          sourceSystem: "upload",
          title: extTitle.trim() || uploadFile.name,
          attachmentId: completeData.attachment.id,
          packageSlugs: selectedSlugs,
          retentionPolicy: ephemeralSource ? "ephemeral_source" : "standard",
        };
      } else {
        if (!extText.trim()) {
          throw new Error("Paste document text or JSON payload to assess.");
        }
        payload = {
          workspaceId: scopedWorkspaceId,
          subjectKind: "external_document",
          sourceSystem: extSourceSystem.trim() || "external",
          title: extTitle.trim() || "External assessment subject",
          externalId: extId.trim() || null,
          externalUrl: extUrl.trim() || null,
          text: extText,
          packageSlugs: selectedSlugs,
          retentionPolicy: ephemeralSource ? "ephemeral_source" : "standard",
        };
      }

      const res = await fetch("/api/assessments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as {
        detail?: AssessmentRunDetailDto;
        ephemeralPurged?: boolean;
        error?: string;
      };
      if (!res.ok || !data.detail) {
        throw new Error(data.error ?? "Assessment failed.");
      }

      const listItem = toListItem(data.detail);
      setAssessments((prev) => [
        listItem,
        ...prev.filter((item) => item.id !== listItem.id),
      ]);
      setActiveDetail(data.detail);
      setScorecardOpen(true);
      setSubmitNotice(
        data.ephemeralPurged
          ? "Assessment complete. Raw uploaded source purged (zero-retention mode)."
          : "Assessment complete.",
      );
      if (channel === "upload") {
        setUploadFile(null);
      }
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : "Assessment failed.");
    } finally {
      setSubmitBusy(false);
    }
  }, [
    artifactId,
    channel,
    ephemeralSource,
    extId,
    extSourceSystem,
    extText,
    extTitle,
    extUrl,
    selectedSlugs,
    uploadFile,
    userId,
    workspaceId,
  ]);

  const inspectPackage = useCallback(async (slug: string) => {
    setInspectLoading(true);
    try {
      const res = await fetch(`/api/standards/${encodeURIComponent(slug)}`);
      if (!res.ok) return;
      const data = (await res.json()) as StandardPackageDetailDto;
      setInspectedPkg(data);
    } finally {
      setInspectLoading(false);
    }
  }, []);

  const handleCreateCustomPackage = useCallback(async () => {
    setCustomBusy(true);
    setCustomError(null);
    try {
      const res = await fetch("/api/standards", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          slug: customSlug.trim().toLowerCase(),
          name: customName.trim(),
          edition: customEdition.trim(),
          issuingAuthority: customAuthority.trim(),
          conformanceMode: customMode,
          sourceEditionRef:
            customSourceRef.trim() || `${customName.trim()} (${customEdition.trim()})`,
          contentOrigin: customOrigin,
          licenseNotice: customLicenseNotice.trim() || null,
          controls: [
            {
              controlCode: customControlCode.trim(),
              dimension: customControlDimension,
              title: customControlTitle.trim(),
              authoritativeRef: `${customName.trim()} ${customControlCode.trim()}`,
              interpretationSummary: customControlSummary.trim(),
              assessmentQuestions: [],
              evidenceRequirements: [],
              deterministicRules: [],
              mandatory: true,
              severity: "high",
              weight: 1,
            },
          ],
        }),
      });
      const data = (await res.json()) as StandardPackageDetailDto & {
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error ?? "Failed to create custom package.");
      }
      setPackages((prev) => [
        {
          ...data.package,
          controlCount: data.controls.length,
        },
        ...prev,
      ]);
      setInspectedPkg(data);
      setCustomOpen(false);
      setCustomSlug("");
      setCustomName("");
      setCustomControlTitle("");
      setCustomControlSummary("");
    } catch (err) {
      setCustomError(
        err instanceof Error ? err.message : "Failed to create custom package.",
      );
    } finally {
      setCustomBusy(false);
    }
  }, [
    customAuthority,
    customControlCode,
    customControlDimension,
    customControlSummary,
    customControlTitle,
    customEdition,
    customLicenseNotice,
    customMode,
    customName,
    customOrigin,
    customSlug,
    customSourceRef,
  ]);

  return (
    <div className="mx-auto flex h-full w-full max-w-6xl flex-col gap-5 overflow-y-auto px-4 py-6 sm:px-6">
      {/* Header */}
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
        <div className="space-y-1">
          <h1 className="flex items-center gap-2 text-lg font-semibold tracking-tight">
            <ShieldCheckIcon className="size-4 text-muted-foreground" />
            Assessments &amp; Standards
          </h1>
          <p className="text-xs text-muted-foreground">
            Independent multidimensional evaluation for internal artifacts and
            external documents.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-md border border-border bg-muted/30 p-0.5 text-xs">
            <button
              className={cn(
                "rounded px-2.5 py-1 transition-colors",
                activeTab === "assessments"
                  ? "bg-background font-medium text-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground",
              )}
              onClick={() => setActiveTab("assessments")}
              type="button"
            >
              Assessments ({assessments.length})
            </button>
            <button
              className={cn(
                "rounded px-2.5 py-1 transition-colors",
                activeTab === "standards"
                  ? "bg-background font-medium text-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground",
              )}
              onClick={() => setActiveTab("standards")}
              type="button"
            >
              Standards Registry ({packages.length})
            </button>
            <button
              className={cn(
                "rounded px-2.5 py-1 transition-colors",
                activeTab === "assurance"
                  ? "bg-background font-medium text-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground",
              )}
              onClick={() => setActiveTab("assurance")}
              type="button"
            >
              Assurance &amp; Proposals ({initialProposals.length})
            </button>
          </div>
          {activeTab === "assessments" ? (
            <Button
              onClick={() => setComposerOpen((prev) => !prev)}
              size="sm"
              type="button"
              variant={composerOpen ? "outline" : "default"}
            >
              <PlusIcon className="size-3.5" />
              {composerOpen ? "Hide form" : "New assessment"}
            </Button>
          ) : activeTab === "standards" ? (
            <Button
              onClick={() => setCustomOpen((prev) => !prev)}
              size="sm"
              type="button"
              variant={customOpen ? "outline" : "default"}
            >
              <PlusIcon className="size-3.5" />
              {customOpen ? "Hide form" : "Custom policy"}
            </Button>
          ) : null}
        </div>
      </header>

      {migrationRequired ? (
        <div className="flex items-center gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-900 dark:text-amber-100">
          <AlertTriangleIcon className="size-3.5 shrink-0" />
          Migration 0014_standards_and_assessments.sql has not been applied to
          this database yet.
        </div>
      ) : null}

      {activeTab === "assessments" ? (
        <>
          {/* Level-1 Submission Panel */}
          {composerOpen ? (
            <section className="space-y-4 rounded-lg border border-border bg-card p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="inline-flex rounded-md border border-border bg-muted/30 p-0.5 text-xs">
                  {(
                    [
                      ["external_document", "External text / API"],
                      ["workspace_artifact", "Workspace artifact"],
                      ["upload", "Upload file"],
                    ] as const
                  ).map(([value, label]) => (
                    <button
                      className={cn(
                        "rounded px-2.5 py-1 transition-colors",
                        channel === value
                          ? "bg-background font-medium text-foreground shadow-xs"
                          : "text-muted-foreground hover:text-foreground",
                      )}
                      key={value}
                      onClick={() => setChannel(value)}
                      type="button"
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <Select onValueChange={setWorkspaceId} value={workspaceId}>
                  <SelectTrigger className="h-8 w-48 text-xs">
                    <SelectValue placeholder="Workspace scope" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">No workspace scope</SelectItem>
                    {workspaces.map((ws) => (
                      <SelectItem key={ws.id} value={ws.id}>
                        {ws.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {channel === "workspace_artifact" ? (
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-muted-foreground">
                    Artifact
                  </label>
                  <Select onValueChange={setArtifactId} value={artifactId}>
                    <SelectTrigger className="h-9 text-xs">
                      <SelectValue placeholder="Select an artifact" />
                    </SelectTrigger>
                    <SelectContent>
                      {initialArtifacts.map((art) => (
                        <SelectItem key={art.id} value={art.id}>
                          {art.title} ({art.kind})
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              ) : channel === "upload" ? (
                <div className="space-y-3">
                  <label className="flex cursor-pointer flex-col items-center justify-center gap-1.5 rounded-md border border-dashed border-border bg-muted/20 px-4 py-5 text-center text-xs hover:bg-muted/40">
                    <FileUpIcon className="size-4 text-muted-foreground" />
                    <span className="font-medium">
                      {uploadFile
                        ? `${uploadFile.name} (${Math.max(1, Math.round(uploadFile.size / 1024))} KB)`
                        : "Choose PDF, DOCX, XLSX, PPTX, Markdown, or JSON"}
                    </span>
                    <input
                      className="sr-only"
                      onChange={(e) => setUploadFile(e.target.files?.[0] ?? null)}
                      type="file"
                    />
                  </label>
                  <label className="flex items-center gap-2 text-xs text-muted-foreground">
                    <input
                      checked={ephemeralSource}
                      className="size-3.5 rounded border-border"
                      onChange={(e) => setEphemeralSource(e.target.checked)}
                      type="checkbox"
                    />
                    Zero-retention mode (purge raw Blob and chunks after scoring;
                    keep hash, findings, and audit receipt)
                  </label>
                </div>
              ) : (
                <div className="grid gap-3 sm:grid-cols-2">
                  <Input
                    className="h-8 text-xs"
                    onChange={(e) => setExtTitle(e.target.value)}
                    placeholder="Document title (e.g., AI Governance Policy)"
                    value={extTitle}
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <Input
                      className="h-8 text-xs"
                      onChange={(e) => setExtSourceSystem(e.target.value)}
                      placeholder="Source (adpa, rpas, ci)"
                      value={extSourceSystem}
                    />
                    <Input
                      className="h-8 text-xs"
                      onChange={(e) => setExtId(e.target.value)}
                      placeholder="External ID (v1→v2 drift)"
                      value={extId}
                    />
                  </div>
                  <Input
                    className="h-8 text-xs sm:col-span-2"
                    onChange={(e) => setExtUrl(e.target.value)}
                    placeholder="Optional source https:// URL"
                    value={extUrl}
                  />
                  <Textarea
                    className="min-h-28 font-mono text-xs sm:col-span-2"
                    onChange={(e) => setExtText(e.target.value)}
                    placeholder="Paste Markdown, policy text, or JSON payload to assess against the selected standard packages…"
                    value={extText}
                  />
                </div>
              )}

              {/* Standard package multi-select */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-muted-foreground">
                    Standard Packages ({selectedSlugs.length} selected)
                  </span>
                </div>
                <div className="grid gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
                  {packages
                    .filter((p) => p.status === "active")
                    .map((pkg) => {
                      const checked = selectedSlugs.includes(pkg.slug);
                      return (
                        <label
                          className={cn(
                            "flex cursor-pointer items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-xs transition-colors",
                            checked
                              ? "border-foreground/30 bg-muted/40"
                              : "border-border hover:bg-muted/20",
                          )}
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
                            {getConformanceDisplayLabel(pkg.conformanceMode)
                              .split(" ")
                              .slice(-1)[0]}
                          </Badge>
                        </label>
                      );
                    })}
                </div>
              </div>

              {submitError ? (
                <p className="text-xs text-red-600 dark:text-red-400">
                  {submitError}
                </p>
              ) : null}
              {submitNotice ? (
                <p className="text-xs text-emerald-700 dark:text-emerald-300">
                  {submitNotice}
                </p>
              ) : null}

              <div className="flex justify-end">
                <Button
                  disabled={submitBusy || selectedSlugs.length === 0}
                  onClick={() => void handleRunAssessment()}
                  size="sm"
                  type="button"
                >
                  <ShieldCheckIcon className="size-3.5" />
                  {submitBusy ? "Evaluating…" : "Run assessment"}
                </Button>
              </div>
            </section>
          ) : null}

          {/* Level-1 Runs Table */}
          <section className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 sm:max-w-xs">
                <SearchIcon className="pointer-events-none absolute left-2.5 top-2 size-3.5 text-muted-foreground" />
                <Input
                  className="h-8 pl-8 text-xs"
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Filter by title or source…"
                  value={searchQuery}
                />
              </div>
              <Select onValueChange={setVerdictFilter} value={verdictFilter}>
                <SelectTrigger className="h-8 w-44 text-xs">
                  <SelectValue placeholder="Verdict" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All verdicts</SelectItem>
                  {OVERALL_VERDICTS.map((verdict) => (
                    <SelectItem key={verdict} value={verdict}>
                      {formatOverallVerdictLabel(verdict)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="overflow-x-auto rounded-md border border-border">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-border bg-muted/40 text-[11px] text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2 font-medium">Subject</th>
                    <th className="px-2 py-2 font-medium">Source</th>
                    <th className="px-2 py-2 font-medium">Verdict</th>
                    <th className="px-2 py-2 font-medium">Confidence</th>
                    <th className="px-2 py-2 font-medium">Standards</th>
                    <th className="px-2 py-2 font-medium">Run date</th>
                    <th className="px-3 py-2 text-right font-medium">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/70">
                  {filteredAssessments.length === 0 ? (
                    <tr>
                      <td
                        className="px-3 py-10 text-center text-muted-foreground"
                        colSpan={7}
                      >
                        No assessments recorded yet.
                      </td>
                    </tr>
                  ) : (
                    filteredAssessments.map((item) => (
                      <tr className="hover:bg-muted/20" key={item.id}>
                        <td className="px-3 py-2">
                          <div className="flex items-center gap-1.5">
                            <span className="font-medium text-foreground">
                              {item.subjectTitle}
                            </span>
                            {item.isStale ? (
                              <Badge
                                className="border-amber-500/40 bg-amber-500/10 px-1 py-0 text-[9px] text-amber-800 dark:text-amber-200"
                                variant="outline"
                              >
                                Stale
                              </Badge>
                            ) : null}
                          </div>
                        </td>
                        <td className="px-2 py-2 font-mono text-[11px] text-muted-foreground">
                          {item.sourceSystem}
                        </td>
                        <td className="px-2 py-2">
                          <Badge
                            className={cn(
                              "text-[10px]",
                              getOverallVerdictTone(
                                item.overallVerdict as OverallVerdict,
                              ),
                            )}
                            variant="outline"
                          >
                            {formatOverallVerdictLabel(
                              item.overallVerdict as OverallVerdict,
                            )}
                          </Badge>
                        </td>
                        <td className="px-2 py-2 text-muted-foreground">
                          {item.confidenceLabel} (
                          {Math.round(item.confidenceScore * 100)}%)
                        </td>
                        <td className="px-2 py-2 text-muted-foreground">
                          {item.packageIds.length}
                        </td>
                        <td className="px-2 py-2 text-muted-foreground">
                          {new Date(item.createdAt).toLocaleDateString()}
                        </td>
                        <td className="px-3 py-2 text-right">
                          <Button
                            onClick={() => void openRunDetail(item.id)}
                            size="xs"
                            type="button"
                            variant="outline"
                          >
                            Scorecard
                          </Button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </>
      ) : activeTab === "assurance" ? (
        <AssuranceProposalsTab
          initialPortfolio={initialPortfolio}
          initialProposals={initialProposals}
          onOpenScorecard={(runId) => void openRunDetail(runId)}
        />
      ) : (
        /* Standards Registry Tab */
        <section className="space-y-4">
          {customOpen ? (
            <div className="space-y-3 rounded-lg border border-border bg-card p-4">
              <h2 className="text-sm font-medium">
                Create custom organizational policy package
              </h2>
              <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                <Input
                  className="h-8 text-xs"
                  onChange={(e) => setCustomSlug(e.target.value)}
                  placeholder="slug (e.g., internal-ai-policy)"
                  value={customSlug}
                />
                <Input
                  className="h-8 text-xs"
                  onChange={(e) => setCustomName(e.target.value)}
                  placeholder="Display name"
                  value={customName}
                />
                <Input
                  className="h-8 text-xs"
                  onChange={(e) => setCustomEdition(e.target.value)}
                  placeholder="Edition (e.g., 2026.1)"
                  value={customEdition}
                />
                <Input
                  className="h-8 text-xs"
                  onChange={(e) => setCustomAuthority(e.target.value)}
                  placeholder="Issuing authority"
                  value={customAuthority}
                />
                <Select
                  onValueChange={(v) => setCustomMode(v as ConformanceMode)}
                  value={customMode}
                >
                  <SelectTrigger className="h-8 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {CONFORMANCE_MODES.map((m) => (
                      <SelectItem key={m} value={m}>
                        {getConformanceDisplayLabel(m)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Select
                  onValueChange={(v) => setCustomOrigin(v as ContentOrigin)}
                  value={customOrigin}
                >
                  <SelectTrigger className="h-8 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {CONTENT_ORIGINS.map((o) => (
                      <SelectItem key={o} value={o}>
                        {o}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Input
                  className="h-8 text-xs sm:col-span-2"
                  onChange={(e) => setCustomSourceRef(e.target.value)}
                  placeholder="Source edition reference"
                  value={customSourceRef}
                />
                <Input
                  className="h-8 text-xs"
                  onChange={(e) => setCustomLicenseNotice(e.target.value)}
                  placeholder="License notice (required for licensed_text)"
                  value={customLicenseNotice}
                />
              </div>

              <div className="grid gap-2.5 border-t border-border/70 pt-3 sm:grid-cols-3">
                <Input
                  className="h-8 text-xs"
                  onChange={(e) => setCustomControlCode(e.target.value)}
                  placeholder="First control code"
                  value={customControlCode}
                />
                <Input
                  className="h-8 text-xs"
                  onChange={(e) => setCustomControlTitle(e.target.value)}
                  placeholder="Control title"
                  value={customControlTitle}
                />
                <Select
                  onValueChange={(v) =>
                    setCustomControlDimension(v as AssessmentDimension)
                  }
                  value={customControlDimension}
                >
                  <SelectTrigger className="h-8 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {ASSESSMENT_DIMENSIONS.map((d) => (
                      <SelectItem key={d} value={d}>
                        {d}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Textarea
                  className="min-h-16 text-xs sm:col-span-3"
                  onChange={(e) => setCustomControlSummary(e.target.value)}
                  placeholder="Paraphrased control objective (internal interpretation)"
                  value={customControlSummary}
                />
              </div>

              {customError ? (
                <p className="text-xs text-red-600 dark:text-red-400">
                  {customError}
                </p>
              ) : null}

              <div className="flex justify-end">
                <Button
                  disabled={
                    customBusy ||
                    !customSlug.trim() ||
                    !customName.trim() ||
                    !customControlTitle.trim() ||
                    !customControlSummary.trim()
                  }
                  onClick={() => void handleCreateCustomPackage()}
                  size="sm"
                  type="button"
                >
                  {customBusy ? "Saving…" : "Save package"}
                </Button>
              </div>
            </div>
          ) : null}

          <div className="overflow-x-auto rounded-md border border-border">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-border bg-muted/40 text-[11px] text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 font-medium">Standard</th>
                  <th className="px-2 py-2 font-medium">Edition</th>
                  <th className="px-2 py-2 font-medium">Mode</th>
                  <th className="px-2 py-2 font-medium">Origin</th>
                  <th className="px-2 py-2 font-medium">Review</th>
                  <th className="px-2 py-2 font-medium">Controls</th>
                  <th className="px-3 py-2 text-right font-medium">Inspect</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/70">
                {packages.map((pkg) => (
                  <tr className="hover:bg-muted/20" key={pkg.id}>
                    <td className="px-3 py-2 font-medium">{pkg.name}</td>
                    <td className="px-2 py-2 text-muted-foreground">
                      {pkg.edition}
                    </td>
                    <td className="px-2 py-2">
                      <Badge className="text-[10px]" variant="outline">
                        {getConformanceDisplayLabel(pkg.conformanceMode)}
                      </Badge>
                    </td>
                    <td className="px-2 py-2 font-mono text-[10px] text-muted-foreground">
                      {pkg.contentOrigin}
                    </td>
                    <td className="px-2 py-2 text-muted-foreground">
                      {pkg.reviewStatus}
                    </td>
                    <td className="px-2 py-2 text-muted-foreground">
                      {pkg.controlCount}
                    </td>
                    <td className="px-3 py-2 text-right">
                      <Button
                        onClick={() => void inspectPackage(pkg.slug)}
                        size="xs"
                        type="button"
                        variant="outline"
                      >
                        Controls
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {inspectLoading ? (
            <p className="text-xs text-muted-foreground">
              Loading package controls…
            </p>
          ) : inspectedPkg ? (
            <div className="space-y-3 rounded-lg border border-border bg-card p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-medium">
                    {inspectedPkg.package.name} ({inspectedPkg.package.edition})
                  </h3>
                  <p className="text-[11px] text-muted-foreground">
                    {inspectedPkg.package.sourceEditionRef} ·{" "}
                    {inspectedPkg.package.licenseNotice ??
                      "No additional license notice"}
                  </p>
                </div>
                <Badge className="text-[10px]" variant="outline">
                  {getConformanceDisplayLabel(
                    inspectedPkg.package.conformanceMode,
                  )}
                </Badge>
              </div>
              <div className="divide-y divide-border rounded-md border border-border">
                {inspectedPkg.controls.map((ctrl) => (
                  <div className="space-y-1 px-3 py-2 text-xs" key={ctrl.id}>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-[11px] font-medium">
                        {ctrl.controlCode}
                      </span>
                      <span className="font-medium">{ctrl.title}</span>
                      {ctrl.mandatory ? (
                        <Badge className="px-1 py-0 text-[9px]" variant="outline">
                          mandatory
                        </Badge>
                      ) : null}
                      <span className="font-mono text-[10px] text-muted-foreground">
                        {ctrl.dimension}
                      </span>
                    </div>
                    <p className="text-muted-foreground">
                      {ctrl.interpretationSummary}
                    </p>
                    <p className="font-mono text-[10px] text-muted-foreground">
                      Ref: {ctrl.authoritativeRef}
                    </p>
                  </div>
                ))}
              </div>
              {inspectedPkg.mappings.length > 0 ? (
                <div className="space-y-1.5">
                  <h4 className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                    Cross-Standard Mappings ({inspectedPkg.mappings.length}) —
                    observation reuse only, zero verdict inheritance
                  </h4>
                  <div className="space-y-1 text-[11px] text-muted-foreground">
                    {inspectedPkg.mappings.map((m) => (
                      <div key={m.id}>
                        <span className="font-mono">{m.sourceControlId}</span> →{" "}
                        <span className="font-mono">{m.targetControlId}</span> (
                        {m.relationship})
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}
        </section>
      )}

      <footer className="mt-auto border-t border-border/70 pt-3 text-[10px] text-muted-foreground">
        {NON_CERTIFICATION_NOTICE}
      </footer>

      <AssessmentScorecardDialog
        detail={activeDetail}
        loading={detailLoading}
        onDetailChange={(next) => {
          setActiveDetail(next);
          setAssessments((prev) =>
            prev.map((item) =>
              item.id === next.run.id ? toListItem(next) : item,
            ),
          );
        }}
        onOpenChange={setScorecardOpen}
        open={scorecardOpen}
      />
    </div>
  );
}
