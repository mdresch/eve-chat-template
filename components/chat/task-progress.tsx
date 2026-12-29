"use client";

import { useMemo, useState } from "react";
import type { HandleMessageStreamEvent } from "eve/client";
import {
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  ContainerIcon,
  Loader2Icon,
  XIcon,
} from "lucide-react";
import { SandboxTelemetryBadge } from "@/components/chat/sandbox-telemetry-badge";
import {
  deriveTaskSteps,
  type PlannedStepInput,
  type TaskStep,
} from "@/lib/chat/task-progress";

export { deriveTaskSteps, type PlannedStepInput, type TaskStep };

export function TaskProgressIndicator({
  awaitingNextTurn = false,
  events,
  containerName = null,
  isStreaming = false,
  plannedSteps,
}: {
  readonly awaitingNextTurn?: boolean;
  readonly events: readonly HandleMessageStreamEvent[];
  readonly containerName?: string | null;
  readonly isStreaming?: boolean;
  readonly plannedSteps?: readonly PlannedStepInput[];
}) {
  const [expanded, setExpanded] = useState(true);
  const steps = useMemo(
    () => deriveTaskSteps(events, { awaitingNextTurn, plannedSteps }),
    [awaitingNextTurn, events, plannedSteps],
  );

  const hasFailed = steps.some((s) => s.status === "failed");
  const failedStep = steps.find((s) => s.status === "failed");
  const inProgressStep = steps.find((s) => s.status === "in_progress");
  const allCompleted = steps.length > 0 && steps.every((s) => s.status === "completed");

  const activeStep = inProgressStep || failedStep || steps[steps.length - 1];
  const completedCount = steps.filter((s) => s.status === "completed").length;
  const totalCount = steps.length;
  const progressPct = totalCount > 0 ? Math.round((completedCount / totalCount) * 100) : 0;

  return (
    <div className="my-2 w-full max-w-xl rounded-lg border border-border/70 bg-muted/20 p-2.5 text-xs text-foreground shadow-xs">
      {/* Header bar */}
      <div className="flex items-center justify-between gap-2">
        <button
          className="flex items-center gap-2 font-medium text-foreground transition-colors hover:text-foreground/80"
          onClick={() => setExpanded((prev) => !prev)}
          type="button"
        >
          {expanded ? (
            <ChevronDownIcon className="size-3.5 text-muted-foreground" />
          ) : (
            <ChevronRightIcon className="size-3.5 text-muted-foreground" />
          )}

          <span className="flex items-center gap-1.5">
            {hasFailed ? (
              <XIcon className="size-3.5 text-destructive" />
            ) : allCompleted ? (
              <CheckIcon className="size-3.5 text-emerald-500" />
            ) : (
              <Loader2Icon className="size-3.5 animate-spin text-muted-foreground" />
            )}
            <span className={hasFailed ? "truncate text-destructive" : "truncate"}>
              {hasFailed
                ? `Failed: ${failedStep?.title ?? "Execution error"}`
                : allCompleted
                  ? "Tasks completed"
                  : activeStep?.title ?? "Processing..."}
            </span>
          </span>

          <span className="rounded-full bg-muted/60 px-1.5 py-0.2 font-mono text-[10px] text-muted-foreground">
            {completedCount}/{totalCount}
          </span>
        </button>

        {containerName ? (
          <div className="hidden sm:block">
            <SandboxTelemetryBadge
              compact
              containerName={containerName}
              isRunning={isStreaming}
            />
          </div>
        ) : null}
      </div>

      {/* Determinate progress bar */}
      <div
        aria-valuemax={totalCount}
        aria-valuemin={0}
        aria-valuenow={completedCount}
        className="mt-2 h-1 w-full overflow-hidden rounded-full bg-muted/60"
        role="progressbar"
      >
        <div
          className={`h-full rounded-full transition-all duration-300 ease-out ${
            hasFailed
              ? "bg-destructive"
              : allCompleted
                ? "bg-emerald-500"
                : "bg-foreground/60"
          }`}
          style={{ width: `${Math.max(allCompleted || hasFailed ? 100 : progressPct, completedCount > 0 ? 8 : 0)}%` }}
        />
      </div>

      {/* Collapsible Steps list */}
      {expanded ? (
        <div className="mt-2.5 space-y-1.5 border-t border-border/40 pt-2 pl-1">
          {steps.map((step) => {
            const isInProgress = step.status === "in_progress";
            const isCompleted = step.status === "completed";
            const isFailed = step.status === "failed";
            const isPending = step.status === "pending";

            return (
              <div
                className={`flex items-center justify-between gap-2 py-0.5 transition-opacity ${
                  isPending ? "opacity-50" : "opacity-100"
                }`}
                key={step.id}
              >
                <div className="flex min-w-0 items-center gap-2">
                  <span className="flex size-4 shrink-0 items-center justify-center">
                    {isInProgress ? (
                      <Loader2Icon className="size-3 animate-spin text-foreground" />
                    ) : isCompleted ? (
                      <CheckIcon className="size-3.5 text-emerald-500" />
                    ) : isFailed ? (
                      <XIcon className="size-3.5 text-destructive" />
                    ) : (
                      <span className="size-1.5 rounded-full bg-muted-foreground/40" />
                    )}
                  </span>

                  <span
                    className={`truncate font-normal ${
                      isInProgress
                        ? "font-medium text-foreground"
                        : isCompleted
                        ? "text-muted-foreground"
                        : isFailed
                        ? "text-destructive"
                        : "text-muted-foreground/70"
                    }`}
                  >
                    {step.title}
                  </span>
                </div>

                {step.detail ? (
                  <span
                    className={`shrink-0 truncate rounded px-1.5 py-0.5 font-mono text-[10px] ${
                      isFailed
                        ? "bg-destructive/10 text-destructive"
                        : "bg-muted/50 text-muted-foreground"
                    }`}
                  >
                    {step.detail}
                  </span>
                ) : null}
              </div>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
