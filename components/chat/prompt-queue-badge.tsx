"use client";

import { ListOrderedIcon, PlayIcon, XIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { QueuedPrompt } from "@/lib/chat/prompt-queue";
import { cn } from "@/lib/utils";

export function PromptQueueBadge({
  isPaused = false,
  onClearAll,
  onRemove,
  onResume,
  queue,
  statusLabel = "Sends automatically in sequence (FIFO)",
}: {
  readonly isPaused?: boolean;
  readonly onClearAll: () => void;
  readonly onRemove: (id: string) => void;
  readonly onResume?: () => void;
  readonly queue: readonly QueuedPrompt[];
  readonly statusLabel?: string;
}) {
  if (queue.length === 0) {
    return null;
  }

  return (
    <div className="mb-2 w-full rounded-xl border border-border/70 bg-card/95 p-2.5 text-xs text-foreground shadow-xs backdrop-blur-xs transition-all animate-in fade-in slide-in-from-bottom-2 duration-150">
      {/* Header bar */}
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 border-b border-border/40 pb-1.5">
        <div className="flex items-center gap-1.5 font-medium text-foreground">
          <ListOrderedIcon className="size-3.5 text-muted-foreground" />
          <span>Prompt Queue</span>
          <span className="rounded-full bg-muted/80 px-1.5 py-0.2 font-mono text-[10px] text-muted-foreground">
            {queue.length}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span
            className={cn(
              "text-[11px]",
              isPaused
                ? "font-medium text-amber-600 dark:text-amber-400"
                : "text-muted-foreground",
            )}
          >
            {statusLabel}
          </span>
          {onResume ? (
            <Button
              className="h-5 gap-1 px-1.5 text-[11px]"
              onClick={onResume}
              size="xs"
              type="button"
              variant="outline"
            >
              <PlayIcon className="size-2.5" />
              Resume
            </Button>
          ) : null}
          {queue.length > 1 ? (
            <Button
              className="h-5 px-1.5 text-[11px] text-muted-foreground hover:text-foreground"
              onClick={onClearAll}
              size="xs"
              type="button"
              variant="ghost"
            >
              Clear all
            </Button>
          ) : null}
        </div>
      </div>

      {/* FIFO Prompt List */}
      <div className="mt-1.5 max-h-28 space-y-1 overflow-y-auto pr-0.5">
        {queue.map((item, index) => (
          <div
            className="group flex items-center justify-between gap-2 rounded-md bg-muted/30 px-2 py-1 transition-colors hover:bg-muted/50"
            key={item.id}
          >
            <div className="flex min-w-0 items-center gap-2">
              <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                {index === 0 ? "Next:" : `#${index + 1}`}
              </span>
              {item.templateMeta ? (
                <Badge
                  className="shrink-0 px-1 py-0 text-[9px] font-medium"
                  variant="secondary"
                >
                  Template
                </Badge>
              ) : null}
              <span className="truncate font-normal text-foreground/90">
                {item.text}
              </span>
            </div>

            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  aria-label="Remove prompt from queue"
                  className="flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-sm text-muted-foreground opacity-60 transition-opacity hover:text-destructive hover:opacity-100"
                  onClick={() => onRemove(item.id)}
                  type="button"
                >
                  <XIcon className="size-3" />
                </button>
              </TooltipTrigger>
              <TooltipContent side="top">Remove from queue</TooltipContent>
            </Tooltip>
          </div>
        ))}
      </div>
    </div>
  );
}
