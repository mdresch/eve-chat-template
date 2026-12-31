"use client";

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import {
  AlertTriangleIcon,
  CalendarClockIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  ExternalLinkIcon,
  PauseIcon,
  PlayIcon,
  PlusIcon,
  ShieldCheckIcon,
  StopCircleIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import {
  cancelJobAction,
  createJobAction,
  deleteJobAction,
  resolveJobApprovalAction,
  toggleScheduleAction,
} from "@/app/actions/jobs";
import { ActivityStatusPill } from "@/components/chat/activity-status-pill";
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
import { Input } from "@/components/ui/input";
import type { WorkspaceDto } from "@/lib/chat/workspace-context";
import {
  ISOLATION_CLASSES,
  type ExecutionAuditRecordDto,
  type IsolationClass,
} from "@/lib/execution/types";
import {
  JOB_APPROVAL_GATES,
  WORKSPACE_JOB_KINDS,
  evaluateCancellationContainment,
  mapJobStatusToActivityState,
  type ExternalPublishRecordDto,
  type JobApprovalGate,
  type WorkspaceJobDto,
  type WorkspaceJobKind,
} from "@/lib/jobs/types";
import type { GovernedMcpServerStatus } from "@/lib/mcp/gateway";
import { cn } from "@/lib/utils";

const KNOWN_CONNECTIONS = [
  "linear",
  "notion",
  "sentry",
  "atlassian",
  "shortcut",
  "github",
  "azure",
  "azure_devops",
  "microsoft_365",
  "fabric_sql",
] as const;

export function JobsConsole({
  initialJobs,
  initialPublishes,
  initialServers,
  migrationRequired = false,
  workspaces,
}: {
  readonly initialJobs: readonly WorkspaceJobDto[];
  readonly initialPublishes: readonly ExternalPublishRecordDto[];
  readonly initialServers: readonly GovernedMcpServerStatus[];
  readonly migrationRequired?: boolean;
  readonly workspaces: readonly WorkspaceDto[];
}) {
  const searchParams = useSearchParams();
  const [tab, setTab] = useState<"jobs" | "gateway">("jobs");
  const [jobs, setJobs] = useState<WorkspaceJobDto[]>([...initialJobs]);
  const [publishes] = useState<ExternalPublishRecordDto[]>([...initialPublishes]);
  const [expandedTraces, setExpandedTraces] = useState<Record<string, ExecutionAuditRecordDto[]>>({});
  const [loadingTraceId, setLoadingTraceId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [containmentAlert, setContainmentAlert] = useState<string | null>(null);

  // Pre-run contract form state
  const [title, setTitle] = useState("");
  const [kind, setKind] = useState<WorkspaceJobKind>("schedule");
  const [workspaceId, setWorkspaceId] = useState<string>("");
  const [cronExpression, setCronExpression] = useState("0 9 * * 1-5");
  const [isolationClass, setIsolationClass] = useState<IsolationClass>("untrusted_linux");
  const [maxTokens, setMaxTokens] = useState(50000);
  const [maxCostUsd, setMaxCostUsd] = useState(2);
  const [maxIterations, setMaxIterations] = useState(10);
  const [allowedConnections, setAllowedConnections] = useState<string[]>(["linear", "notion"]);
  const [approvalGates, setApprovalGates] = useState<JobApprovalGate[]>([
    "external_write",
    "publish",
  ]);
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    if (searchParams.get("create") === "1") {
      setCreateOpen(true);
    }
  }, [searchParams]);

  const flash = (msg: string) => {
    setErrorMsg(null);
    setStatusMsg(msg);
    window.setTimeout(() => setStatusMsg((cur) => (cur === msg ? null : cur)), 3000);
  };

  const handleCreate = async () => {
    if (!title.trim()) {
      setErrorMsg("Job title is required.");
      return;
    }
    setCreating(true);
    setErrorMsg(null);
    try {
      const created = await createJobAction({
        title: title.trim(),
        kind,
        workspaceId: workspaceId || null,
        cronExpression: kind === "schedule" ? cronExpression.trim() : null,
        runContract: {
          workspaceScope: workspaceId || null,
          allowedConnections,
          isolationClass,
          maxTokens,
          maxCostUsd,
          maxIterations,
          approvalGates,
        },
      });
      setJobs((prev) => [created, ...prev]);
      setCreateOpen(false);
      setTitle("");
      flash(`Created ${created.kind} "${created.title}".`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to create job.");
    } finally {
      setCreating(false);
    }
  };

  const handleApproval = async (
    job: WorkspaceJobDto,
    decision: "approve" | "deny",
  ) => {
    if (!job.pendingApproval) return;
    try {
      const updated = await resolveJobApprovalAction({
        jobId: job.id,
        decision,
        actionDigest: job.pendingApproval.actionDigest,
      });
      setJobs((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
      flash(decision === "approve" ? "Action approved." : "Action denied.");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Approval failed.");
    }
  };

  const handleCancel = async (jobId: string) => {
    try {
      const res = await cancelJobAction(jobId);
      setJobs((prev) =>
        prev.map((item) => (item.id === res.job.id ? res.job : item)),
      );
      if (res.containment.alertRequired && res.containment.alertMessage) {
        setContainmentAlert(res.containment.alertMessage);
      } else {
        setContainmentAlert(null);
        flash("Job cancelled — credentials revoked and sandbox cleanup confirmed.");
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to cancel job.");
    }
  };

  const handleScheduleAction = async (
    jobId: string,
    action: "pause" | "resume" | "run_now",
  ) => {
    try {
      const updated = await toggleScheduleAction(jobId, action);
      setJobs((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
      flash(`Schedule updated (${action.replace("_", " ")}).`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to update schedule.");
    }
  };

  const handleDelete = async (jobId: string) => {
    try {
      await deleteJobAction(jobId);
      setJobs((prev) => prev.filter((item) => item.id !== jobId));
      flash("Job deleted.");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to delete job.");
    }
  };

  const toggleTrace = async (jobId: string) => {
    if (expandedTraces[jobId]) {
      setExpandedTraces((prev) => {
        const next = { ...prev };
        delete next[jobId];
        return next;
      });
      return;
    }
    setLoadingTraceId(jobId);
    try {
      const res = await fetch(`/api/jobs/${encodeURIComponent(jobId)}`);
      if (!res.ok) return;
      const data = (await res.json()) as {
        auditReceipts?: ExecutionAuditRecordDto[];
      };
      setExpandedTraces((prev) => ({
        ...prev,
        [jobId]: data.auditReceipts ?? [],
      }));
    } finally {
      setLoadingTraceId(null);
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-4 pt-16 pb-10 sm:px-8">
      <div className="mx-auto w-full max-w-5xl space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
          <div className="space-y-1">
            <h1 className="flex items-center gap-2 text-lg font-medium text-foreground">
              <CalendarClockIcon className="size-4 text-muted-foreground" />
              Jobs, Schedules &amp; MCP Gateway
            </h1>
            <p className="text-xs text-muted-foreground">
              Governed durable eve runs with pre-run contracts, HITL approval gates, per-model spend limits, and OAuth 2.1 / RFC 9728 connectors.
            </p>
          </div>
          <Button
            disabled={migrationRequired}
            onClick={() => setCreateOpen(true)}
            size="sm"
            type="button"
          >
            <PlusIcon className="size-3.5" />
            New job / schedule
          </Button>
        </div>

        <div className="flex items-center gap-1">
          <button
            className={cn(
              "cursor-pointer rounded-md px-3 py-1.5 text-xs font-medium transition-colors",
              tab === "jobs"
                ? "bg-muted text-foreground"
                : "text-muted-foreground hover:bg-muted/50 hover:text-foreground",
            )}
            onClick={() => setTab("jobs")}
            type="button"
          >
            Jobs &amp; Schedules ({jobs.length})
          </button>
          <button
            className={cn(
              "cursor-pointer rounded-md px-3 py-1.5 text-xs font-medium transition-colors",
              tab === "gateway"
                ? "bg-muted text-foreground"
                : "text-muted-foreground hover:bg-muted/50 hover:text-foreground",
            )}
            onClick={() => setTab("gateway")}
            type="button"
          >
            MCP Gateway ({initialServers.length}) &amp; Publishes ({publishes.length})
          </button>
        </div>

        {migrationRequired ? (
          <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-4 text-xs">
            Jobs tables are not yet available. Apply migration `0012_workspace_jobs_and_schedules.sql`.
          </div>
        ) : null}
        {containmentAlert ? (
          <div className="flex items-center gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
            <AlertTriangleIcon className="size-4 shrink-0" />
            <span>{containmentAlert}</span>
          </div>
        ) : null}
        {statusMsg ? (
          <div className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs">
            {statusMsg}
          </div>
        ) : null}
        {errorMsg ? (
          <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
            {errorMsg}
          </div>
        ) : null}

        {tab === "jobs" ? (
          jobs.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-3 rounded-lg border border-dashed border-border p-10 text-center">
              <CalendarClockIcon className="size-6 text-muted-foreground" />
              <div className="space-y-1">
                <p className="text-sm font-medium text-foreground">No jobs or schedules yet</p>
                <p className="max-w-sm text-xs text-muted-foreground">
                  Create a background run or recurring schedule with explicit token/cost caps and approval gates.
                </p>
              </div>
              <Button onClick={() => setCreateOpen(true)} size="sm" type="button">
                <PlusIcon className="size-3.5" />
                Create job or schedule
              </Button>
            </div>
          ) : (
            <div className="space-y-3">
              {jobs.map((job) => {
                const activity = mapJobStatusToActivityState(job.status, job.failureClass);
                const traceRows = expandedTraces[job.id];
                const containment =
                  job.credentialRevoked || job.sandboxDeleted
                    ? evaluateCancellationContainment({
                        credentialRevoked: job.credentialRevoked ?? "unknown",
                        sandboxDeleted: job.sandboxDeleted ?? "unknown",
                      })
                    : null;
                return (
                  <div
                    className="space-y-3 rounded-lg border border-border bg-card p-4 text-xs"
                    key={job.id}
                  >
                    {/* Level 1: outcome status, cost/token meter, failure class, actions */}
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-sm font-medium text-foreground">
                            {job.title}
                          </span>
                          <Badge className="text-[10px]" variant="outline">
                            {job.kind}
                          </Badge>
                          <ActivityStatusPill compact state={activity} />
                          {job.failureClass ? (
                            <Badge
                              variant={
                                job.failureClass === "permanent_non_retriable"
                                  ? "destructive"
                                  : "secondary"
                              }
                            >
                              {job.failureClass === "permanent_non_retriable"
                                ? "NonRetriableError"
                                : "transient retry"}
                            </Badge>
                          ) : null}
                          {job.idempotencyKey ? (
                            <Badge className="font-mono text-[10px]" variant="outline">
                              {job.idempotencyKey.slice(0, 14)}…
                            </Badge>
                          ) : null}
                        </div>

                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
                          <span className="font-mono">
                            ${job.costUsdEstimated.toFixed(4)} / ${job.runContract.maxCostUsd.toFixed(2)}
                          </span>
                          <span className="font-mono">
                            cap: {job.runContract.maxTokens.toLocaleString()} tok · {job.runContract.maxIterations} iter
                          </span>
                          <span className="font-mono">{job.runContract.isolationClass}</span>
                          {job.cronExpression ? (
                            <span className="font-mono">
                              cron: {job.cronExpression}
                              {job.nextRunAt
                                ? ` · next ${new Date(job.nextRunAt).toLocaleString()}`
                                : " · paused"}
                            </span>
                          ) : null}
                        </div>
                      </div>

                      <div className="flex shrink-0 flex-wrap items-center gap-1">
                        {job.kind === "schedule" ? (
                          <>
                            <Button
                              onClick={() =>
                                void handleScheduleAction(
                                  job.id,
                                  job.nextRunAt ? "pause" : "resume",
                                )
                              }
                              size="xs"
                              type="button"
                              variant="outline"
                            >
                              {job.nextRunAt ? (
                                <>
                                  <PauseIcon className="size-3" />
                                  Pause
                                </>
                              ) : (
                                <>
                                  <PlayIcon className="size-3" />
                                  Resume
                                </>
                              )}
                            </Button>
                            <Button
                              onClick={() => void handleScheduleAction(job.id, "run_now")}
                              size="xs"
                              type="button"
                              variant="secondary"
                            >
                              Run now
                            </Button>
                          </>
                        ) : null}
                        {job.status !== "cancelled" && job.status !== "succeeded" ? (
                          <Button
                            onClick={() => void handleCancel(job.id)}
                            size="xs"
                            type="button"
                            variant="outline"
                          >
                            <StopCircleIcon className="size-3" />
                            Cancel
                          </Button>
                        ) : null}
                        <Button
                          onClick={() => void toggleTrace(job.id)}
                          size="xs"
                          type="button"
                          variant="ghost"
                        >
                          {traceRows ? (
                            <ChevronUpIcon className="size-3" />
                          ) : (
                            <ChevronDownIcon className="size-3" />
                          )}
                          {loadingTraceId === job.id ? "Loading…" : "Trace & receipts"}
                        </Button>
                        <Button
                          aria-label={`Delete job ${job.title}`}
                          onClick={() => void handleDelete(job.id)}
                          size="icon-xs"
                          type="button"
                          variant="ghost"
                        >
                          <Trash2Icon className="size-3 text-muted-foreground hover:text-destructive" />
                        </Button>
                      </div>
                    </div>

                    {/* Containment badges */}
                    {containment ? (
                      <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                        <Badge
                          variant={
                            containment.credentialRevoked === "confirmed"
                              ? "outline"
                              : "destructive"
                          }
                        >
                          credential_revoked: {containment.credentialRevoked}
                        </Badge>
                        <Badge
                          variant={
                            containment.sandboxDeleted === "confirmed"
                              ? "outline"
                              : "destructive"
                          }
                        >
                          sandbox_deleted: {containment.sandboxDeleted}
                        </Badge>
                      </div>
                    ) : null}

                    {/* Compact HITL Approval Card */}
                    {job.pendingApproval ? (
                      <div className="space-y-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="font-medium text-foreground">
                            Approval required: {job.pendingApproval.toolOrAction} on{" "}
                            {job.pendingApproval.targetSystem}
                          </div>
                          <Badge className="font-mono text-[10px]" variant="outline">
                            digest:{job.pendingApproval.actionDigest.slice(0, 10)}
                          </Badge>
                        </div>
                        <p className="text-muted-foreground">
                          {job.pendingApproval.consequencesSummary}
                        </p>
                        {job.pendingApproval.diffPreview ? (
                          <pre className="max-h-32 overflow-auto rounded border border-border/60 bg-background/80 p-2 font-mono text-[10px]">
                            {job.pendingApproval.diffPreview}
                          </pre>
                        ) : null}
                        <div className="flex items-center gap-1.5">
                          <Button
                            onClick={() => void handleApproval(job, "approve")}
                            size="xs"
                            type="button"
                          >
                            <CheckIcon className="size-3" />
                            Approve
                          </Button>
                          <Button
                            onClick={() => void handleApproval(job, "deny")}
                            size="xs"
                            type="button"
                            variant="outline"
                          >
                            <XIcon className="size-3" />
                            Deny
                          </Button>
                        </div>
                      </div>
                    ) : null}

                    {/* Level 2: Checkpoints & Audit Receipts */}
                    {traceRows ? (
                      <div className="space-y-2 border-t border-border/60 pt-2.5">
                        {job.checkpoints.length > 0 ? (
                          <div className="space-y-1">
                            <div className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                              Checkpoints ({job.checkpoints.length})
                            </div>
                            {job.checkpoints.map((cp) => (
                              <div
                                className="flex items-center justify-between rounded border border-border/50 bg-muted/20 px-2 py-1 font-mono text-[10px]"
                                key={cp.stepKey}
                              >
                                <span>
                                  {cp.label} ({cp.kind})
                                </span>
                                <span>
                                  {cp.status} · {cp.tokensBilled} tok · ${cp.costUsd.toFixed(4)}
                                </span>
                              </div>
                            ))}
                          </div>
                        ) : null}

                        <div className="space-y-1">
                          <div className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                            Audit receipts ({traceRows.length})
                          </div>
                          {traceRows.length === 0 ? (
                            <p className="text-[11px] text-muted-foreground">
                              No audit receipts linked to this run yet.
                            </p>
                          ) : (
                            traceRows.map((rec) => (
                              <div
                                className="flex flex-wrap items-center justify-between gap-2 rounded border border-border/50 bg-muted/20 px-2 py-1 font-mono text-[10px]"
                                key={rec.eventId}
                              >
                                <span>
                                  #{rec.chainSeq} {rec.eventName} · {rec.toolOrCmd}
                                </span>
                                <span className="text-muted-foreground">
                                  {rec.verdict} · {rec.status}
                                </span>
                              </div>
                            ))
                          )}
                        </div>
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          )
        ) : (
          <div className="space-y-6">
            <section className="space-y-2">
              <h2 className="flex items-center gap-1.5 text-sm font-medium text-foreground">
                <ShieldCheckIcon className="size-4 text-muted-foreground" />
                Governed MCP Servers (OAuth 2.1 / RFC 9728)
              </h2>
              <div className="grid gap-2 sm:grid-cols-2">
                {initialServers.map((srv) => (
                  <div
                    className="space-y-1 rounded-lg border border-border bg-card p-3 text-xs"
                    key={srv.id}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-foreground">{srv.label}</span>
                      <div className="flex items-center gap-1">
                        <Badge className="text-[10px]" variant="outline">
                          {srv.authMode}
                        </Badge>
                        <Badge
                          variant={srv.oauthCompliant ? "secondary" : "destructive"}
                        >
                          {srv.oauthCompliant ? "RFC 9728 OK" : "Non-compliant"}
                        </Badge>
                      </div>
                    </div>
                    <div className="truncate font-mono text-[10px] text-muted-foreground">
                      {srv.readonlyEndpointUrl
                        ? `read-only default: ${srv.readonlyEndpointUrl}`
                        : srv.endpointUrl}
                    </div>
                  </div>
                ))}
              </div>
            </section>

            <section className="space-y-2">
              <h2 className="text-sm font-medium text-foreground">
                One-Way Publish History ({publishes.length})
              </h2>
              {publishes.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  No external publishes yet. Use &ldquo;Publish snapshot…&rdquo; in a canvas artifact&rsquo;s More menu to push an approved snapshot.
                </p>
              ) : (
                <div className="divide-y divide-border/60 rounded-lg border border-border bg-card">
                  {publishes.map((pub) => (
                    <div
                      className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs"
                      key={pub.id}
                    >
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge className="text-[10px] uppercase" variant="secondary">
                            {pub.targetSystem}
                          </Badge>
                          <span className="font-mono text-[10px] text-muted-foreground">
                            {pub.idempotencyKey}
                          </span>
                        </div>
                        {pub.externalUrl ? (
                          <a
                            className="inline-flex items-center gap-1 text-[11px] text-foreground hover:underline"
                            href={pub.externalUrl}
                            rel="noreferrer"
                            target="_blank"
                          >
                            {pub.externalUrl}
                            <ExternalLinkIcon className="size-3" />
                          </a>
                        ) : null}
                      </div>
                      <Badge className="text-[10px]" variant="outline">
                        {pub.status}
                      </Badge>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        )}
      </div>

      {/* Pre-run Contract & Schedule Dialog */}
      <Dialog onOpenChange={setCreateOpen} open={createOpen}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>New governed job / schedule</DialogTitle>
            <DialogDescription>
              Define the pre-run contract before this autonomous or scheduled run can execute.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 text-xs">
            <div className="space-y-1">
              <label className="font-medium" htmlFor="job-title">
                Title
              </label>
              <Input
                id="job-title"
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Weekday Linear triage summary"
                value={title}
              />
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <label className="font-medium" htmlFor="job-kind">
                  Kind
                </label>
                <select
                  className="h-9 w-full rounded-md border border-input bg-background px-2 text-xs"
                  id="job-kind"
                  onChange={(e) => setKind(e.target.value as WorkspaceJobKind)}
                  value={kind}
                >
                  {WORKSPACE_JOB_KINDS.map((k) => (
                    <option key={k} value={k}>
                      {k}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <label className="font-medium" htmlFor="job-ws">
                  Workspace scope
                </label>
                <select
                  className="h-9 w-full rounded-md border border-input bg-background px-2 text-xs"
                  id="job-ws"
                  onChange={(e) => setWorkspaceId(e.target.value)}
                  value={workspaceId}
                >
                  <option value="">All workspaces</option>
                  {workspaces.map((ws) => (
                    <option key={ws.id} value={ws.id}>
                      {ws.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {kind === "schedule" ? (
              <div className="space-y-1">
                <label className="font-medium" htmlFor="job-cron">
                  Cron expression (5-field UTC)
                </label>
                <Input
                  className="font-mono text-xs"
                  id="job-cron"
                  onChange={(e) => setCronExpression(e.target.value)}
                  placeholder="0 9 * * 1-5"
                  value={cronExpression}
                />
              </div>
            ) : null}

            <div className="grid gap-3 sm:grid-cols-3">
              <div className="space-y-1">
                <label className="font-medium" htmlFor="job-tokens">
                  Max tokens
                </label>
                <Input
                  id="job-tokens"
                  onChange={(e) => setMaxTokens(Number(e.target.value) || 0)}
                  type="number"
                  value={maxTokens}
                />
              </div>
              <div className="space-y-1">
                <label className="font-medium" htmlFor="job-cost">
                  Max cost (USD)
                </label>
                <Input
                  id="job-cost"
                  onChange={(e) => setMaxCostUsd(Number(e.target.value) || 0)}
                  step="0.25"
                  type="number"
                  value={maxCostUsd}
                />
              </div>
              <div className="space-y-1">
                <label className="font-medium" htmlFor="job-iter">
                  Max iterations
                </label>
                <Input
                  id="job-iter"
                  onChange={(e) => setMaxIterations(Number(e.target.value) || 0)}
                  type="number"
                  value={maxIterations}
                />
              </div>
            </div>

            <div className="space-y-1">
              <label className="font-medium" htmlFor="job-iso">
                Isolation class
              </label>
              <select
                className="h-9 w-full rounded-md border border-input bg-background px-2 text-xs"
                id="job-iso"
                onChange={(e) => setIsolationClass(e.target.value as IsolationClass)}
                value={isolationClass}
              >
                {ISOLATION_CLASSES.map((cls) => (
                  <option key={cls} value={cls}>
                    {cls}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <div className="font-medium">Allowed connections</div>
              <div className="flex flex-wrap gap-2.5">
                {KNOWN_CONNECTIONS.map((conn) => (
                  <label className="flex cursor-pointer items-center gap-1" key={conn}>
                    <input
                      checked={allowedConnections.includes(conn)}
                      onChange={(e) => {
                        setAllowedConnections((prev) =>
                          e.target.checked
                            ? [...new Set([...prev, conn])]
                            : prev.filter((item) => item !== conn),
                        );
                      }}
                      type="checkbox"
                    />
                    <span>{conn}</span>
                  </label>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="font-medium">Approval gates</div>
              <div className="flex flex-wrap gap-3">
                {JOB_APPROVAL_GATES.map((gate) => (
                  <label className="flex cursor-pointer items-center gap-1" key={gate}>
                    <input
                      checked={approvalGates.includes(gate)}
                      onChange={(e) => {
                        setApprovalGates((prev) =>
                          e.target.checked
                            ? [...new Set([...prev, gate])]
                            : prev.filter((item) => item !== gate),
                        );
                      }}
                      type="checkbox"
                    />
                    <span>{gate}</span>
                  </label>
                ))}
              </div>
            </div>
          </div>
          <DialogFooter className="gap-2 sm:gap-2">
            <Button
              onClick={() => setCreateOpen(false)}
              size="sm"
              type="button"
              variant="outline"
            >
              Cancel
            </Button>
            <Button
              disabled={creating}
              onClick={() => void handleCreate()}
              size="sm"
              type="button"
            >
              {creating ? "Creating…" : "Create"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
