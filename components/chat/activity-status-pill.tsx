"use client";

import {
  AlertTriangleIcon,
  CheckCircle2Icon,
  Loader2Icon,
  PaperclipIcon,
  SaveIcon,
  SearchIcon,
  ShieldAlertIcon,
  WrenchIcon,
} from "lucide-react";
import {
  getSystemActivityLabel,
  type SystemActivityState,
} from "@/lib/chat/activity-state";
import { cn } from "@/lib/utils";

export function ActivityStatusPill({
  className,
  compact = false,
  state,
}: {
  readonly state: SystemActivityState;
  readonly className?: string;
  readonly compact?: boolean;
}) {
  const label = getSystemActivityLabel(state);

  const icon = (() => {
    switch (state) {
      case "thinking":
        return <Loader2Icon className="size-3 shrink-0 animate-spin text-muted-foreground" />;
      case "retrieving_evidence":
        return <SearchIcon className="size-3 shrink-0 text-sky-600 dark:text-sky-400" />;
      case "executing_tool":
        return <WrenchIcon className="size-3 shrink-0 text-amber-600 dark:text-amber-400" />;
      case "waiting_approval":
        return <ShieldAlertIcon className="size-3 shrink-0 text-amber-600 dark:text-amber-400" />;
      case "processing_attachment":
        return <PaperclipIcon className="size-3 shrink-0 animate-pulse text-sky-600 dark:text-sky-400" />;
      case "saving_artifact":
        return <SaveIcon className="size-3 shrink-0 animate-pulse text-muted-foreground" />;
      case "recovering_error":
        return <AlertTriangleIcon className="size-3 shrink-0 text-destructive" />;
      case "finished":
        return <CheckCircle2Icon className="size-3 shrink-0 text-emerald-500" />;
    }
  })();

  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium transition-colors",
        state === "recovering_error"
          ? "border-destructive/40 bg-destructive/10 text-destructive"
          : state === "waiting_approval"
            ? "border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-200"
            : "border-border/70 bg-muted/40 text-muted-foreground",
        compact && "px-1.5 py-0 text-[10px]",
        className,
      )}
      data-activity-state={state}
    >
      {icon}
      <span className="whitespace-nowrap">{label}</span>
    </span>
  );
}
