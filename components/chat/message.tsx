"use client";

import { DENY_OPTION_ID, signInEnding, type Answer, type Interaction } from "eve/events";
import type { EveMessage, EveMessagePart, EveToolPart } from "eve/react";
import {
  ChevronDownIcon,
  ChevronRightIcon,
  CheckIcon,
  CopyIcon,
  ExternalLinkIcon,
  FileTextIcon,
  GlobeIcon,
  ImagesIcon,
  InfoIcon,
  KanbanIcon,
  Loader2Icon,
  PanelRightOpenIcon,
  PaperclipIcon,
  PlugIcon,
  PresentationIcon,
  RotateCcwIcon,
  TableIcon,
  XIcon,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Markdown } from "@/components/chat/markdown";
import { SourcesSidebar } from "@/components/chat/sources-sidebar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { hasMarkdownTable } from "@/lib/canvas/markdown-table";
import {
  extractCanvasArtifactCard,
  type CanvasArtifactCardData,
  type WorkspaceArtifactKind,
} from "@/lib/canvas/types";
import {
  extractCitationsFromToolParts,
  injectInlineCitationLinks,
  type CitationSource,
} from "@/lib/chat/citations";
import {
  getInitialInputFormValues,
  parseInputFormResponseSummary,
  parseInputFormSpec,
  serializeInputFormResponse,
  validateInputFormValues,
  type InputFormValues,
} from "@/lib/chat/input-forms";
import {
  buildVsCodeSandboxHref,
  isSafeExternalUrl,
  type TurnDetailsSummary,
} from "@/lib/chat/safe-links";
import { cn } from "@/lib/utils";

const STREAM_TEXT_TICK_MS = 60;
const STREAM_TEXT_CACHE_LIMIT = 40;
const TOOL_OUTPUT_COLLAPSE_LINE_THRESHOLD = 30;
const TOOL_OUTPUT_PREVIEW_LINES = 12;
const streamingTextCache = new Map<string, string>();

export function AgentMessage({
  canRespond,
  canRunAgain = false,
  chatId,
  followUpSuggestions,
  isStreaming,
  message,
  onRespond,
  onOpenArtifact,
  onOpenScreenshotInBrowser,
  onOpenScreenshotInMedia,
  onPromoteTableToSheet,
  onPromoteToDocument,
  onRunAgain,
  onSelectFollowUp,
  sandboxContainerName = null,
  turnDetails,
  workspaceId,
}: {
  readonly canRespond: boolean;
  readonly canRunAgain?: boolean;
  readonly chatId?: string;
  readonly followUpSuggestions?: readonly string[];
  readonly isStreaming: boolean;
  readonly message: EveMessage;
  readonly onRespond: (answers: readonly Answer[]) => void | Promise<void>;
  readonly onOpenArtifact?: (artifactId: string) => void;
  readonly onOpenScreenshotInBrowser?: (input: {
    readonly sandboxId: string;
    readonly dataUrl: string;
  }) => void;
  readonly onOpenScreenshotInMedia?: (input: {
    readonly sandboxId: string;
    readonly dataUrl: string;
  }) => void;
  readonly onPromoteTableToSheet?: (markdown: string) => void;
  readonly onPromoteToDocument?: (markdown: string) => void;
  readonly onRunAgain?: () => void;
  readonly onSelectFollowUp?: (prompt: string) => void;
  readonly sandboxContainerName?: string | null;
  readonly turnDetails?: TurnDetailsSummary;
  readonly workspaceId?: string;
}) {
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [sourcesOpen, setSourcesOpen] = useState(false);
  const lastTextIndex = message.parts.reduce(
    (last, part, index) => (part.type === "text" ? index : last),
    -1,
  );
  const isUser = message.role === "user";
  const messageText = extractMessageText(message);
  const vsCodeHref = buildVsCodeSandboxHref(sandboxContainerName);
  const citations = useMemo<readonly CitationSource[]>(() => {
    if (isUser) return [];
    const toolParts = message.parts.filter(
      (part): part is EveToolPart => part.type === "tool",
    );
    return extractCitationsFromToolParts(toolParts);
  }, [isUser, message.parts]);

  return (
    <article
      className={cn(
        "group flex w-full min-w-0",
        isUser ? "justify-end" : "justify-start",
        message.metadata?.optimistic ? "opacity-90" : undefined,
      )}
    >
      {isUser ? (
        <div className="flex items-center gap-1.5 max-w-[85%]">
          <CopyMessageButton
            className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity"
            content={messageText}
          />
          <div className="min-w-0 rounded-[18px] border border-border/40 bg-muted/70 px-3 py-1.5 text-[15px] leading-6 text-foreground shadow-sm">
            <AgentMessageParts
              canRespond={canRespond}
              isUser={isUser}
              lastTextIndex={lastTextIndex}
              messageId={message.id}
              onRespond={onRespond}
              parts={message.parts}
              showCaret={false}
            />
          </div>
        </div>
      ) : (
        <div className="w-full max-w-none text-sm leading-relaxed text-foreground">
          <AgentMessageParts
            canRespond={canRespond}
            citations={citations}
            isUser={isUser}
            lastTextIndex={lastTextIndex}
            messageId={message.id}
            onRespond={onRespond}
            onOpenArtifact={onOpenArtifact}
            onOpenScreenshotInBrowser={onOpenScreenshotInBrowser}
            onOpenScreenshotInMedia={onOpenScreenshotInMedia}
            parts={message.parts}
            showCaret={isStreaming && message.role === "assistant"}
          />
          {!isStreaming && citations.length > 0 ? (
            <div className="mt-1.5 flex items-center gap-1.5 px-3">
              <button
                className={cn(
                  "inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors",
                  sourcesOpen
                    ? "border-foreground/30 bg-muted text-foreground"
                    : "border-border/80 bg-muted/30 text-muted-foreground hover:border-foreground/30 hover:bg-muted/60 hover:text-foreground",
                )}
                onClick={() => setSourcesOpen((prev) => !prev)}
                type="button"
              >
                <FileTextIcon className="size-3" />
                Sources ({citations.length})
              </button>
            </div>
          ) : null}
          {!isStreaming && sourcesOpen && citations.length > 0 ? (
            <SourcesSidebar
              chatId={chatId}
              messageId={message.id}
              onClose={() => setSourcesOpen(false)}
              onOpenArtifact={onOpenArtifact}
              sources={citations}
              workspaceId={workspaceId}
            />
          ) : null}
          {!isStreaming && messageText ? (
            <div className="mt-1 flex items-center gap-1 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
              <CopyMessageButton content={messageText} />
              {onPromoteToDocument ? (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      aria-label="Open in Canvas"
                      className="size-6 text-muted-foreground/60 hover:bg-muted/60 hover:text-foreground transition-all"
                      onClick={() => onPromoteToDocument(messageText)}
                      size="icon-xs"
                      type="button"
                      variant="ghost"
                    >
                      <PanelRightOpenIcon className="size-3.5" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent side="top">Open in Canvas</TooltipContent>
                </Tooltip>
              ) : null}
              {onPromoteTableToSheet && hasMarkdownTable(messageText) ? (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      aria-label="Open table in Sheet"
                      className="size-6 text-muted-foreground/60 hover:bg-muted/60 hover:text-foreground transition-all"
                      onClick={() => onPromoteTableToSheet(messageText)}
                      size="icon-xs"
                      type="button"
                      variant="ghost"
                    >
                      <TableIcon className="size-3.5" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent side="top">Open table in Sheet</TooltipContent>
                </Tooltip>
              ) : null}
              {onRunAgain ? (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      aria-label="Run again"
                      className="size-6 text-muted-foreground/60 hover:bg-muted/60 hover:text-foreground transition-all"
                      disabled={!canRunAgain}
                      onClick={onRunAgain}
                      size="icon-xs"
                      type="button"
                      variant="ghost"
                    >
                      <RotateCcwIcon className="size-3.5" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent side="top">Run again</TooltipContent>
                </Tooltip>
              ) : null}
              {turnDetails ? (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      aria-label={detailsOpen ? "Hide details" : "See details"}
                      className="size-6 text-muted-foreground/60 hover:bg-muted/60 hover:text-foreground transition-all"
                      onClick={() => setDetailsOpen((prev) => !prev)}
                      size="icon-xs"
                      type="button"
                      variant="ghost"
                    >
                      <InfoIcon className="size-3.5" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent side="top">
                    {detailsOpen ? "Hide details" : "See details"}
                  </TooltipContent>
                </Tooltip>
              ) : null}
              {vsCodeHref ? (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      asChild
                      aria-label="Open in VS Code"
                      className="size-6 text-muted-foreground/60 hover:bg-muted/60 hover:text-foreground transition-all"
                      size="icon-xs"
                      variant="ghost"
                    >
                      <a href={vsCodeHref}>
                        <ExternalLinkIcon className="size-3.5" />
                      </a>
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent side="top">Open in VS Code</TooltipContent>
                </Tooltip>
              ) : null}
            </div>
          ) : null}
          {!isStreaming && detailsOpen && turnDetails ? (
            <div className="mx-3 mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 rounded-md border border-border/70 bg-muted/20 px-3 py-2 font-mono text-[11px] text-muted-foreground">
              <span>turn: {turnDetails.turnId}</span>
              <span>steps: {turnDetails.stepCount}</span>
              <span>tools: {turnDetails.toolCount}</span>
              {turnDetails.finishReason ? (
                <span>finish: {turnDetails.finishReason}</span>
              ) : null}
              {turnDetails.inputTokens > 0 || turnDetails.outputTokens > 0 ? (
                <span>
                  tokens: {turnDetails.inputTokens} in / {turnDetails.outputTokens} out
                  {turnDetails.cacheReadTokens > 0
                    ? ` (${turnDetails.cacheReadTokens} cached)`
                    : ""}
                </span>
              ) : null}
              {turnDetails.costUsd > 0 ? (
                <span>cost: ${turnDetails.costUsd.toFixed(4)}</span>
              ) : null}
            </div>
          ) : null}
          {!isStreaming &&
          followUpSuggestions &&
          followUpSuggestions.length > 0 &&
          onSelectFollowUp ? (
            <div className="mt-2 flex flex-wrap gap-1.5 px-3">
              {followUpSuggestions.map((suggestion) => (
                <button
                  className="rounded-full border border-border/80 bg-muted/30 px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:border-foreground/30 hover:bg-muted hover:text-foreground"
                  key={suggestion}
                  onClick={() => onSelectFollowUp(suggestion)}
                  type="button"
                >
                  {suggestion}
                </button>
              ))}
            </div>
          ) : null}
        </div>
      )}
    </article>
  );
}

function extractMessageText(message: EveMessage): string {
  const parts: string[] = [];

  for (const part of message.parts) {
    if (part.type === "text" && part.text) {
      parts.push(part.text);
    }
  }

  return parts.join("\n\n").trim();
}

function CopyMessageButton({
  className,
  content,
}: {
  readonly className?: string;
  readonly content: string;
}) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) {
      return;
    }

    const timeout = window.setTimeout(() => setCopied(false), 2000);
    return () => window.clearTimeout(timeout);
  }, [copied]);

  const handleCopy = useCallback(async () => {
    if (!content) {
      return;
    }

    try {
      await navigator.clipboard.writeText(content);
      setCopied(true);
    } catch {
      const textarea = document.createElement("textarea");
      textarea.value = content;
      textarea.style.position = "fixed";
      textarea.style.opacity = "0";
      document.body.appendChild(textarea);
      textarea.select();
      try {
        document.execCommand("copy");
        setCopied(true);
      } finally {
        document.body.removeChild(textarea);
      }
    }
  }, [content]);

  if (!content) {
    return null;
  }

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          aria-label={copied ? "Copied" : "Copy message"}
          className={cn(
            "size-6 text-muted-foreground/60 hover:text-foreground hover:bg-muted/60 transition-all",
            className,
          )}
          onClick={handleCopy}
          size="icon-xs"
          type="button"
          variant="ghost"
        >
          {copied ? (
            <CheckIcon className="size-3.5 text-emerald-500" />
          ) : (
            <CopyIcon className="size-3.5" />
          )}
        </Button>
      </TooltipTrigger>
      <TooltipContent side="top">
        {copied ? "Copied!" : "Copy message"}
      </TooltipContent>
    </Tooltip>
  );
}

function AgentMessageParts({
  canRespond,
  citations,
  isUser,
  lastTextIndex,
  messageId,
  onRespond,
  onOpenArtifact,
  onOpenScreenshotInBrowser,
  onOpenScreenshotInMedia,
  parts,
  showCaret,
}: {
  readonly canRespond: boolean;
  readonly citations?: readonly CitationSource[];
  readonly isUser: boolean;
  readonly lastTextIndex: number;
  readonly messageId: string;
  readonly onRespond: (answers: readonly Answer[]) => void | Promise<void>;
  readonly onOpenArtifact?: (artifactId: string) => void;
  readonly onOpenScreenshotInBrowser?: (input: {
    readonly sandboxId: string;
    readonly dataUrl: string;
  }) => void;
  readonly onOpenScreenshotInMedia?: (input: {
    readonly sandboxId: string;
    readonly dataUrl: string;
  }) => void;
  readonly parts: readonly EveMessagePart[];
  readonly showCaret: boolean;
}) {
  const elements: ReactNode[] = [];
  let pendingTools: EveToolPart[] = [];

  const flushTools = (isSettled: boolean) => {
    if (pendingTools.length === 0) {
      return;
    }

    const partsForGroup = pendingTools;

    elements.push(
      <ToolGroup
        canRespond={canRespond}
        isSettled={isSettled}
        key={`tools:${partsForGroup.map((part) => part.callId).join(":")}`}
        onRespond={onRespond}
        parts={partsForGroup}
      />,
    );

    for (const part of partsForGroup) {
      if (
        (part.name === "canvas_create_artifact" ||
          part.name === "canvas_update_artifact") &&
        part.state === "completed"
      ) {
        const card = extractCanvasArtifactCard(part.output);
        if (card) {
          elements.push(
            <CanvasArtifactCard
              card={card}
              key={`artifact-card:${part.callId}`}
              onOpen={onOpenArtifact}
            />,
          );
        }
      }

      if (
        part.name === "mxc_screenshot" &&
        part.state === "completed" &&
        (onOpenScreenshotInBrowser || onOpenScreenshotInMedia) &&
        part.output &&
        typeof part.output === "object"
      ) {
        const out = part.output as { sandboxId?: unknown; dataUrl?: unknown };
        if (
          typeof out.sandboxId === "string" &&
          typeof out.dataUrl === "string" &&
          /^data:image\/(?:png|jpeg|webp);base64,/i.test(out.dataUrl)
        ) {
          const sandboxId = out.sandboxId;
          const dataUrl = out.dataUrl;
          elements.push(
            <div className="my-2 flex flex-wrap items-center gap-1.5" key={`mxc-shot:${part.callId}`}>
              {onOpenScreenshotInBrowser ? (
                <button
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-border bg-card px-2.5 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-muted/60"
                  onClick={() => onOpenScreenshotInBrowser({ sandboxId, dataUrl })}
                  type="button"
                >
                  <GlobeIcon className="size-3.5 text-muted-foreground" />
                  Open in Browser ({sandboxId})
                </button>
              ) : null}
              {onOpenScreenshotInMedia ? (
                <button
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-border bg-card px-2.5 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-muted/60"
                  onClick={() => onOpenScreenshotInMedia({ sandboxId, dataUrl })}
                  type="button"
                >
                  <ImagesIcon className="size-3.5 text-muted-foreground" />
                  Add to Media / Compare
                </button>
              ) : null}
            </div>,
          );
        }
      }
    }

    pendingTools = [];
  };

  parts.forEach((part, index) => {
    if (part.type === "tool") {
      if (!part.hidden && part.kind !== "control") {
        pendingTools.push(part);
      }
      return;
    }

    flushTools(true);
    const key = partKey(part, index);

    elements.push(
      <AgentMessagePart
        canRespond={canRespond}
        citations={citations}
        isUser={isUser}
        key={key}
        onOpenArtifact={onOpenArtifact}
        onRespond={onRespond}
        part={part}
        showCaret={showCaret && index === lastTextIndex}
        streamKey={`${messageId}:${key}`}
      />,
    );
  });

  flushTools(!showCaret);

  return elements;
}

function AgentMessagePart({
  canRespond,
  citations,
  isUser,
  onOpenArtifact,
  onRespond,
  part,
  showCaret,
  streamKey,
}: {
  readonly canRespond: boolean;
  readonly citations?: readonly CitationSource[];
  readonly isUser: boolean;
  readonly onOpenArtifact?: (artifactId: string) => void;
  readonly onRespond: (answers: readonly Answer[]) => void | Promise<void>;
  readonly part: EveMessagePart;
  readonly showCaret: boolean;
  readonly streamKey: string;
}) {
  switch (part.type) {
    case "text":
      return isUser ? (
        <UserTextPart text={part.text} />
      ) : (
        <AssistantTextPart
          citations={citations}
          onOpenArtifact={onOpenArtifact}
          showCaret={showCaret}
          streamKey={streamKey}
          text={part.text}
        />
      );
    case "reasoning":
      return <ReasoningPart isStreaming={part.state === "streaming"} text={part.text} />;
    case "interaction":
      return (
        <div className="my-2 px-3">
          <InteractionCard
            canRespond={canRespond}
            interaction={part}
            onRespond={onRespond}
          />
        </div>
      );
    case "file": {
      const label = part.filename || part.mediaType || "Attachment";
      if (part.url && isSafeExternalUrl(part.url)) {
        return (
          <a
            className="my-1 inline-flex items-center gap-1.5 rounded-md border border-border bg-muted/40 px-2 py-1 text-xs text-foreground transition-colors hover:bg-muted"
            href={part.url}
            rel="noreferrer"
            target="_blank"
          >
            <PaperclipIcon className="size-3 text-muted-foreground" />
            <span className="truncate">{label}</span>
          </a>
        );
      }
      return (
        <span className="my-1 inline-flex items-center gap-1.5 rounded-md border border-border bg-muted/40 px-2 py-1 text-xs text-muted-foreground">
          <PaperclipIcon className="size-3" />
          <span className="truncate">{label}</span>
        </span>
      );
    }
    case "tool":
    case "data":
      return null;
  }
}

function UserTextPart({ text }: { readonly text: string }) {
  return <div className="whitespace-pre-wrap break-words">{text}</div>;
}

function AssistantTextPart({
  citations,
  onOpenArtifact,
  showCaret,
  streamKey,
  text,
}: {
  readonly citations?: readonly CitationSource[];
  readonly onOpenArtifact?: (artifactId: string) => void;
  readonly showCaret: boolean;
  readonly streamKey: string;
  readonly text: string;
}) {
  const smoothedText = useStreamingText(text, showCaret, streamKey);
  const showVisibleCaret = showCaret && smoothedText.length > 0;
  const renderedText = useMemo(
    () =>
      citations && citations.length > 0
        ? injectInlineCitationLinks(smoothedText, citations)
        : smoothedText,
    [citations, smoothedText],
  );

  return (
    // No `animated`/`isAnimating` here: useStreamingText above already does
    // our own incremental reveal, so layering Streamdown's own per-word
    // animation on top double-animates already-incremental text and can
    // spiral into "Maximum update depth exceeded" under fast/long streams.
    <Markdown
      caret={showVisibleCaret ? "block" : undefined}
      citations={citations}
      isStreaming={showCaret}
      onOpenArtifact={onOpenArtifact}
    >
      {renderedText}
    </Markdown>
  );
}

function useStreamingText(text: string, isStreaming: boolean, streamKey: string) {
  const [visibleText, setVisibleText] = useState(() =>
    getInitialStreamingText(text, isStreaming, streamKey),
  );
  const visibleTextRef = useRef(visibleText);

  useEffect(() => {
    visibleTextRef.current = visibleText;
  }, [visibleText]);

  useEffect(() => {
    const current = visibleTextRef.current;

    if (!isStreaming && (current === text || !text.startsWith(current))) {
      if (current !== text) {
        visibleTextRef.current = text;
        rememberStreamingText(streamKey, text);
        setVisibleText(text);
      }

      return;
    }

    const catchUp = !isStreaming;
    let interval: number | undefined;

    const advance = () => {
      const next = nextStreamingText(visibleTextRef.current, text, catchUp);

      if (next !== visibleTextRef.current) {
        visibleTextRef.current = next;
        rememberStreamingText(streamKey, next);
        setVisibleText(next);
      }

      if (catchUp && next === text && interval !== undefined) {
        window.clearInterval(interval);
        interval = undefined;
      }
    };

    advance();

    if (catchUp && visibleTextRef.current === text) {
      return;
    }

    interval = window.setInterval(advance, STREAM_TEXT_TICK_MS);

    return () => {
      if (interval !== undefined) {
        window.clearInterval(interval);
      }
    };
  }, [isStreaming, streamKey, text]);

  useEffect(() => {
    if (!isStreaming && visibleText === text) {
      streamingTextCache.delete(streamKey);
    }
  }, [isStreaming, streamKey, text, visibleText]);

  return visibleText;
}

function getInitialStreamingText(text: string, isStreaming: boolean, streamKey: string) {
  const cachedText = streamingTextCache.get(streamKey);

  if (cachedText && text.startsWith(cachedText)) {
    return cachedText;
  }

  return isStreaming ? "" : text;
}

function rememberStreamingText(streamKey: string, text: string) {
  if (!text) {
    return;
  }

  streamingTextCache.delete(streamKey);
  streamingTextCache.set(streamKey, text);

  if (streamingTextCache.size <= STREAM_TEXT_CACHE_LIMIT) {
    return;
  }

  const oldestKey = streamingTextCache.keys().next().value;

  if (oldestKey) {
    streamingTextCache.delete(oldestKey);
  }
}

function nextStreamingText(current: string, target: string, catchUp = false) {
  if (current === target) {
    return current;
  }

  if (!target.startsWith(current)) {
    return target;
  }

  const remaining = target.length - current.length;
  const step = catchUp
    ? remaining > 160
      ? 18
      : remaining > 80
        ? 12
        : remaining > 32
          ? 7
          : remaining > 12
            ? 4
            : 2
    : remaining > 160
      ? 6
      : remaining > 80
        ? 5
        : remaining > 32
          ? 3
          : remaining > 12
            ? 2
            : 1;

  return target.slice(0, current.length + Math.min(remaining, step));
}

function ReasoningPart({
  isStreaming,
  text,
}: {
  readonly isStreaming: boolean;
  readonly text: string;
}) {
  const [open, setOpen] = useState(isStreaming);

  useEffect(() => {
    if (isStreaming) {
      setOpen(true);
    }
  }, [isStreaming]);

  return (
    <Collapsible className="my-3 w-full" onOpenChange={setOpen} open={open}>
      <CollapsibleTrigger className="flex items-center gap-2 text-sm text-muted-foreground transition-colors hover:text-foreground">
        <span className={isStreaming ? "shimmer-text" : undefined}>
          {isStreaming ? "Thinking..." : "Reasoning"}
        </span>
        <ChevronDownIcon className={cn("size-4 transition-transform", open ? "rotate-180" : "")} />
      </CollapsibleTrigger>
      <CollapsibleContent className="mt-3 border-l border-border pl-4 text-muted-foreground">
        <Markdown>{text}</Markdown>
      </CollapsibleContent>
    </Collapsible>
  );
}

const ARTIFACT_KIND_META: Record<
  WorkspaceArtifactKind,
  { readonly label: string; readonly Icon: typeof FileTextIcon }
> = {
  document: { label: "Doc", Icon: FileTextIcon },
  sheet: { label: "Sheet", Icon: TableIcon },
  slides: { label: "Slides", Icon: PresentationIcon },
  board: { label: "Board", Icon: KanbanIcon },
  media: { label: "Media", Icon: ImagesIcon },
  browser: { label: "Browser", Icon: GlobeIcon },
};

function CanvasArtifactCard({
  card,
  onOpen,
}: {
  readonly card: CanvasArtifactCardData;
  readonly onOpen?: (artifactId: string) => void;
}) {
  const meta = ARTIFACT_KIND_META[card.kind];
  const Icon = meta.Icon;
  return (
    <button
      className="my-2 flex w-full max-w-md cursor-pointer items-center gap-3 rounded-lg border border-border/80 bg-card px-3 py-2.5 text-left transition-colors hover:border-foreground/30 hover:bg-muted/40"
      onClick={() => onOpen?.(card.artifactId)}
      type="button"
    >
      <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted text-foreground">
        <Icon className="size-4" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <span className="truncate text-xs font-semibold text-foreground">
            {card.title}
          </span>
          <Badge className="px-1 py-0 text-[10px]" variant="secondary">
            {meta.label}
          </Badge>
          <Badge className="px-1 py-0 font-mono text-[10px]" variant="outline">
            v{card.versionNumber}
          </Badge>
        </div>
        {card.summary ? (
          <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
            {card.summary}
          </p>
        ) : null}
      </div>
      <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-muted-foreground">
        <PanelRightOpenIcon className="size-3.5" />
        Open
      </span>
    </button>
  );
}

function ToolGroup({
  canRespond,
  isSettled,
  onRespond,
  parts,
}: {
  readonly canRespond: boolean;
  readonly isSettled: boolean;
  readonly onRespond: (answers: readonly Answer[]) => void | Promise<void>;
  readonly parts: readonly EveToolPart[];
}) {
  const shouldOpen = parts.some(needsInputResponse);
  const [open, setOpen] = useState(shouldOpen);
  const status = getSettledToolStatus(getToolGroupStatus(parts), isSettled && !shouldOpen);
  const label = summarizeToolGroup(parts, status);
  const canExpand =
    parts.length > 1 ? parts.some(hasToolDetails) : hasToolDetails(parts[0]!);

  useEffect(() => {
    if (shouldOpen) {
      setOpen(true);
    }
  }, [shouldOpen]);

  return (
    <Collapsible
      className="my-2 px-3"
      onOpenChange={canExpand ? setOpen : undefined}
      open={canExpand ? open : false}
    >
      <CollapsibleTrigger
        className={cn(
          "group flex max-w-full items-center gap-2 py-0.5 text-left text-sm leading-6 text-muted-foreground transition-colors",
          canExpand ? "cursor-pointer hover:text-foreground" : "cursor-default",
        )}
        disabled={!canExpand}
      >
        <ToolStatusIcon status={status} />
        <span className="truncate">{label}</span>
        <span className="sr-only">{toolStatusLabel(status)}</span>
        {canExpand ? (
          <ChevronRightIcon
            className={cn(
              "size-3 shrink-0 self-center transition-all",
              open ? "rotate-90 opacity-100" : "opacity-0 group-hover:opacity-100",
            )}
          />
        ) : null}
      </CollapsibleTrigger>
      {canExpand ? (
        <CollapsibleContent className="ml-2 border-l border-border/40 pl-3 pt-0.5 pb-1">
          {parts.length === 1 ? (
            <ToolDetails
              canRespond={canRespond}
              onRespond={onRespond}
              part={parts[0]!}
            />
          ) : (
            parts.map((part) => (
              <ToolCallItem
                canRespond={canRespond}
                isSettled={isSettled}
                key={part.callId}
                onRespond={onRespond}
                part={part}
              />
            ))
          )}
        </CollapsibleContent>
      ) : null}
    </Collapsible>
  );
}

function ToolCallItem({
  canRespond,
  isSettled,
  onRespond,
  part,
}: {
  readonly canRespond: boolean;
  readonly isSettled: boolean;
  readonly onRespond: (answers: readonly Answer[]) => void | Promise<void>;
  readonly part: EveToolPart;
}) {
  const shouldOpen = needsInputResponse(part);
  const [open, setOpen] = useState(shouldOpen);
  const status = getSettledToolStatus(getToolStatus(part), isSettled && !shouldOpen);
  const canExpand = hasToolDetails(part);

  useEffect(() => {
    if (shouldOpen) {
      setOpen(true);
    }
  }, [shouldOpen]);

  const button = (
    <button
      className={cn(
        "flex w-full items-center gap-2 py-0.5 text-left text-sm leading-6 text-muted-foreground transition-colors",
        canExpand ? "cursor-pointer hover:text-foreground" : "cursor-default",
      )}
      type="button"
    >
      <ToolStatusIcon status={status} />
      <ToolNameLabel part={part} />
      <span className="truncate text-foreground/80">{describeToolAction(part, status)}</span>
      {canExpand ? (
        <ChevronRightIcon
          className={cn("ml-auto size-3 shrink-0 self-center transition-transform", open ? "rotate-90" : "")}
        />
      ) : null}
    </button>
  );

  if (!canExpand) {
    return <div className="py-0.5">{button}</div>;
  }

  return (
    <Collapsible className="py-0.5" onOpenChange={setOpen} open={open}>
      <CollapsibleTrigger asChild>{button}</CollapsibleTrigger>
      <CollapsibleContent className="mt-1 ml-5">
        <ToolDetails
          canRespond={canRespond}
          onRespond={onRespond}
          part={part}
        />
      </CollapsibleContent>
    </Collapsible>
  );
}

function ToolDetails({
  canRespond,
  onRespond,
  part,
}: {
  readonly canRespond: boolean;
  readonly onRespond: (answers: readonly Answer[]) => void | Promise<void>;
  readonly part: EveToolPart;
}) {
  const hasOutput = part.state === "completed" || part.state === "failed";
  const inputValue = part.state === "streaming" ? part.inputText : part.input;

  return (
    <div className="space-y-1.5">
      {part.interaction ? (
        <InteractionCard
          canRespond={canRespond}
          interaction={part.interaction}
          onRespond={onRespond}
        />
      ) : null}
      <ToolPayload label="input" value={inputValue} />
      {hasOutput ? (
        <ToolPayload
          label={part.state === "failed" ? "error" : "result"}
          tone={part.state === "failed" ? "destructive" : "default"}
          value={
            part.state === "failed"
              ? (part.error?.message ?? "Tool execution failed")
              : part.output
          }
        />
      ) : null}
    </div>
  );
}

function ToolStatusIcon({ status }: { readonly status: ToolStatus }) {
  const className = "size-3 shrink-0";

  if (status === "waiting-for-input") {
    return (
      <span className="flex size-4 shrink-0 items-center justify-center self-center">
        <span className="size-2 rounded-full bg-amber-500 animate-pulse" />
      </span>
    );
  }

  if (status === "running") {
    return (
      <span className="flex size-4 shrink-0 items-center justify-center self-center">
        <Loader2Icon className={cn(className, "animate-spin")} />
      </span>
    );
  }

  if (status === "error" || status === "denied") {
    return (
      <span className="flex size-4 shrink-0 items-center justify-center self-center">
        <XIcon className={cn(className, "text-destructive")} />
      </span>
    );
  }

  return (
    <span className="flex size-4 shrink-0 items-center justify-center self-center">
      <CheckIcon className={cn(className, "text-emerald-500")} />
    </span>
  );
}

function ToolNameLabel({ part }: { readonly part: EveToolPart }) {
  return (
    <span className="shrink-0 rounded bg-muted/60 px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
      {formatToolName(resolveToolName(part))}
    </span>
  );
}

function ToolPayload({
  label,
  tone = "default",
  value,
}: {
  readonly label: string;
  readonly tone?: "default" | "destructive";
  readonly value: unknown;
}) {
  const [expanded, setExpanded] = useState(false);

  if (value === undefined) {
    return null;
  }

  const formatted = formatPayload(value);
  const lines = formatted.split("\n");
  const shouldCollapse =
    tone !== "destructive" && lines.length > TOOL_OUTPUT_COLLAPSE_LINE_THRESHOLD;
  const displayText =
    shouldCollapse && !expanded
      ? lines.slice(0, TOOL_OUTPUT_PREVIEW_LINES).join("\n")
      : formatted;

  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[11px] text-muted-foreground">{label}</p>
        {shouldCollapse ? (
          <button
            className="text-[11px] font-medium text-muted-foreground transition-colors hover:text-foreground"
            onClick={() => setExpanded((prev) => !prev)}
            type="button"
          >
            {expanded ? "Collapse" : `Show more (${lines.length} lines)`}
          </button>
        ) : null}
      </div>
      <pre
        className={cn(
          "max-h-56 overflow-auto rounded bg-muted/30 p-2 font-mono text-[11px] leading-5 text-muted-foreground",
          tone === "destructive" ? "bg-destructive/10 text-destructive" : undefined,
        )}
      >
        {displayText}
      </pre>
    </div>
  );
}

export function InteractionCard({
  canRespond,
  interaction,
  onRespond,
}: {
  readonly canRespond: boolean;
  readonly interaction: Interaction;
  readonly onRespond: (answers: readonly Answer[]) => void | Promise<void>;
}) {
  const [freeformText, setFreeformText] = useState("");
  const [skipping, setSkipping] = useState(false);
  const request = interaction.request;
  const parsedForm = useMemo(
    () => (request.kind === "sign-in" ? null : parseInputFormSpec(request.prompt)),
    [request.kind, request.prompt],
  );
  const [formValues, setFormValues] = useState<InputFormValues>(() =>
    parsedForm ? getInitialInputFormValues(parsedForm.spec.fields) : {},
  );
  const [formTouched, setFormTouched] = useState(false);

  if (request.signIn?.waitsOn) {
    return null;
  }

  const signIn = request.signIn;
  const isSignIn = request.kind === "sign-in" || Boolean(signIn);
  const displayName = signIn?.displayName ?? signIn?.name ?? request.title ?? "the requested service";

  if (interaction.status === "settled") {
    if (isSignIn) {
      const ending = signInEnding(interaction.outcome ?? "accepted");
      return (
        <div className="flex items-center gap-2 rounded-md border border-border bg-background px-3 py-2 text-xs text-muted-foreground">
          <PlugIcon className="size-3.5 shrink-0" />
          <span>
            Connection <span className="font-medium text-foreground">{displayName}</span>: {ending}
          </span>
        </div>
      );
    }

    const answer = interaction.answer;
    const selectedOption = request.options?.find(
      (option) => option.id === answer?.optionId,
    );
    const formSummary =
      parsedForm && answer?.text
        ? parseInputFormResponseSummary(parsedForm.spec.fields, answer.text)
        : null;

    if (formSummary) {
      return (
        <div className="space-y-1 rounded-md border border-border bg-background px-3 py-2 text-xs">
          <p className="text-muted-foreground">Submitted:</p>
          <dl className="grid grid-cols-1 gap-1 sm:grid-cols-2">
            {formSummary.map((item) => (
              <div key={item.label}>
                <dt className="text-[11px] text-muted-foreground">{item.label}</dt>
                <dd className="font-medium text-foreground">{item.displayValue}</dd>
              </div>
            ))}
          </dl>
        </div>
      );
    }

    return (
      <div className="rounded-md border border-border bg-background px-3 py-2 text-sm">
        <span className="text-muted-foreground">Responded: </span>
        <span className="font-medium">
          {selectedOption?.label ??
            answer?.text ??
            answer?.optionId ??
            interaction.outcome ??
            "Done"}
        </span>
      </div>
    );
  }

  if (isSignIn) {
    const connectUrl = signIn?.url ?? request.link?.url;
    const safeUrl = connectUrl && isSafeExternalUrl(connectUrl) ? connectUrl : undefined;
    const description =
      signIn?.instructions ??
      request.prompt ??
      `Connect ${displayName} to let eve continue.`;

    return (
      <div className="w-full max-w-md rounded-lg border border-border/70 bg-muted/20 p-3 text-sm shadow-sm">
        <div className="flex gap-3">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-md border border-border bg-background text-muted-foreground">
            <PlugIcon className="size-4" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="font-medium text-foreground">Connect {displayName}</p>
            <p className="mt-1 text-muted-foreground">{description}</p>
            {signIn?.userCode ? (
              <p className="mt-2 inline-flex rounded bg-muted px-2 py-0.5 font-mono text-xs text-foreground">
                {signIn.userCode}
              </p>
            ) : null}
            <div className="mt-2.5 flex flex-wrap items-center gap-2">
              {safeUrl ? (
                <Button asChild size="xs" type="button">
                  <a href={safeUrl} rel="noreferrer" target="_blank">
                    Connect
                    <ExternalLinkIcon className="size-3" />
                  </a>
                </Button>
              ) : null}
              <Button
                disabled={!canRespond || skipping}
                onClick={async () => {
                  setSkipping(true);
                  try {
                    await onRespond([
                      {
                        interactionId: interaction.interactionId,
                        optionId: DENY_OPTION_ID,
                      },
                    ]);
                  } finally {
                    setSkipping(false);
                  }
                }}
                size="xs"
                type="button"
                variant="outline"
              >
                {skipping ? "Skipping..." : "Skip"}
              </Button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (parsedForm) {
    const validation = validateInputFormValues(parsedForm.spec.fields, formValues);
    const submitForm = () => {
      setFormTouched(true);
      if (!validation.valid || !canRespond) {
        return;
      }
      const text = serializeInputFormResponse(parsedForm.spec.fields, formValues);
      void onRespond([{ interactionId: interaction.interactionId, text }]);
    };

    return (
      <div className="space-y-3 rounded-md border border-amber-500/30 bg-amber-500/5 p-3">
        {parsedForm.promptText ? (
          <p className="text-sm text-muted-foreground">{parsedForm.promptText}</p>
        ) : null}
        <div className="space-y-2.5">
          {parsedForm.spec.fields.map((field) => {
            const fieldError = formTouched ? validation.errors[field.name] : undefined;
            const rawValue = formValues[field.name];
            return (
              <div className="space-y-1" key={field.name}>
                <label className="flex items-center gap-1 text-xs font-medium text-foreground">
                  <span>{field.label}</span>
                  {field.required ? <span className="text-destructive">*</span> : null}
                </label>
                {field.kind === "multi-select" ? (
                  <div className="flex flex-wrap gap-2">
                    {field.options.map((opt) => {
                      const selected = Array.isArray(rawValue) ? rawValue : [];
                      const checked = selected.includes(opt.id);
                      return (
                        <label
                          className={cn(
                            "flex cursor-pointer items-center gap-1.5 rounded-md border px-2 py-1 text-xs transition-colors",
                            checked
                              ? "border-foreground/40 bg-muted text-foreground"
                              : "border-border bg-background text-muted-foreground hover:text-foreground",
                          )}
                          key={opt.id}
                        >
                          <input
                            checked={checked}
                            disabled={!canRespond}
                            onChange={(event) => {
                              setFormValues((prev) => {
                                const current = Array.isArray(prev[field.name])
                                  ? (prev[field.name] as string[])
                                  : [];
                                const next = event.target.checked
                                  ? [...current, opt.id]
                                  : current.filter((id) => id !== opt.id);
                                return { ...prev, [field.name]: next };
                              });
                            }}
                            type="checkbox"
                          />
                          {opt.label}
                        </label>
                      );
                    })}
                  </div>
                ) : (
                  <Input
                    disabled={!canRespond}
                    max={field.kind === "number" ? field.max : undefined}
                    maxLength={field.kind === "text" ? field.maxLength : undefined}
                    min={field.kind === "number" ? field.min : undefined}
                    minLength={field.kind === "text" ? field.minLength : undefined}
                    onChange={(event) =>
                      setFormValues((prev) => ({
                        ...prev,
                        [field.name]: event.target.value,
                      }))
                    }
                    placeholder={field.kind === "text" ? field.placeholder : undefined}
                    step={field.kind === "number" ? field.step : undefined}
                    type={field.kind === "number" ? "number" : "text"}
                    value={typeof rawValue === "string" ? rawValue : ""}
                  />
                )}
                {fieldError ? (
                  <p className="text-[11px] text-destructive">{fieldError}</p>
                ) : null}
              </div>
            );
          })}
        </div>
        <Button
          disabled={!canRespond || (formTouched && !validation.valid)}
          onClick={submitForm}
          size="sm"
          type="button"
        >
          Submit
        </Button>
      </div>
    );
  }

  const sendTextResponse = () => {
    const text = freeformText.trim();
    if (!text) {
      return;
    }
    void onRespond([{ interactionId: interaction.interactionId, text }]);
    setFreeformText("");
  };

  const safeLink =
    request.link?.url && isSafeExternalUrl(request.link.url) ? request.link : undefined;

  return (
    <div className="space-y-3 rounded-md border border-amber-500/30 bg-amber-500/5 p-3">
      {request.title ? (
        <p className="text-sm font-medium text-foreground">{request.title}</p>
      ) : null}
      <p className="text-sm text-muted-foreground">{request.prompt}</p>
      {safeLink ? (
        <Button asChild size="xs" type="button" variant="outline">
          <a href={safeLink.url} rel="noreferrer" target="_blank">
            {safeLink.label ?? "Open link"}
            <ExternalLinkIcon className="size-3" />
          </a>
        </Button>
      ) : null}
      {request.options?.length ? (
        <div className="flex flex-wrap gap-2">
          {request.options.map((option) => (
            <Button
              disabled={!canRespond}
              key={option.id}
              onClick={() => {
                void onRespond([
                  {
                    interactionId: interaction.interactionId,
                    optionId: option.id,
                  },
                ]);
              }}
              size="sm"
              type="button"
              variant={option.style === "danger" ? "destructive" : "default"}
            >
              {option.label}
            </Button>
          ))}
        </div>
      ) : null}
      {request.allowFreeform || request.display === "text" ? (
        <div className="flex gap-2">
          <Input
            disabled={!canRespond}
            onChange={(event) => setFreeformText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                sendTextResponse();
              }
            }}
            placeholder="Type a response"
            value={freeformText}
          />
          <Button
            disabled={!canRespond || freeformText.trim().length === 0}
            onClick={sendTextResponse}
            type="button"
          >
            Reply
          </Button>
        </div>
      ) : null}
    </div>
  );
}

type ToolStatus = "completed" | "denied" | "error" | "running" | "waiting-for-input";

export function needsInputResponse(part: EveToolPart) {
  return Boolean(part.interaction && part.interaction.status === "open");
}

function hasToolDetails(part: EveToolPart) {
  if (isConnectionSearchTool(part)) {
    return false;
  }

  const hasInput =
    part.state === "streaming"
      ? part.inputText.trim().length > 0
      : part.input !== undefined && formatPayload(part.input).trim().length > 0;
  const hasOutput =
    part.state === "completed" && formatPayload(part.output).trim().length > 0;
  const hasError =
    part.state === "failed" && Boolean(part.error?.message?.trim());

  return hasInput || hasOutput || hasError || Boolean(part.interaction);
}

function isConnectionSearchTool(part: EveToolPart) {
  const normalized = normalizeToolName(resolveToolName(part));

  return normalized.includes("connection") && normalized.includes("search");
}

function getToolStatus(part: EveToolPart): ToolStatus {
  if (needsInputResponse(part)) {
    return "waiting-for-input";
  }

  switch (part.state) {
    case "streaming":
    case "requested":
    case "running":
      return "running";
    case "approval":
    case "blocked":
      return "waiting-for-input";
    case "completed":
      return "completed";
    case "rejected":
      return "denied";
    case "failed":
    case "cancelled":
      return "error";
  }
}

function getSettledToolStatus(status: ToolStatus, isSettled: boolean): ToolStatus {
  if (status === "waiting-for-input") {
    return "waiting-for-input";
  }
  return isSettled && status === "running" ? "completed" : status;
}

function getToolGroupStatus(parts: readonly EveToolPart[]): ToolStatus {
  const statuses = parts.map(getToolStatus);

  if (statuses.includes("waiting-for-input")) {
    return "waiting-for-input";
  }

  if (statuses.includes("error")) {
    return "error";
  }

  if (statuses.includes("denied")) {
    return "denied";
  }

  if (statuses.includes("running")) {
    return "running";
  }

  return "completed";
}

function toolStatusLabel(status: ToolStatus) {
  switch (status) {
    case "completed":
      return "Complete";
    case "denied":
      return "Denied";
    case "error":
      return "Error";
    case "running":
      return "Running";
    case "waiting-for-input":
      return "Input needed";
  }
}

function summarizeToolGroup(parts: readonly EveToolPart[], status: ToolStatus) {
  if (parts.length === 1) {
    return describeToolAction(parts[0]!, status);
  }

  const counts = new Map<string, number>();

  for (const part of parts) {
    const category = toolCategory(resolveToolName(part));
    counts.set(category, (counts.get(category) ?? 0) + 1);
  }

  const labels: string[] = [];
  const order: [string, string, string, string][] = [
    ["searched", "Searched", "thing", "things"],
    ["read", "Read", "item", "items"],
    ["wrote", "Wrote", "item", "items"],
    ["ran", "Ran", "action", "actions"],
  ];

  for (const [key, verb, singular, plural] of order) {
    const count = counts.get(key);

    if (count) {
      labels.push(`${verb} ${count} ${count === 1 ? singular : plural}`);
    }
  }

  return labels.join(", ") || `Used ${parts.length} tools`;
}

function toolCategory(name: string) {
  const normalized = normalizeToolName(name);

  if (normalized.includes("search") || normalized.includes("grep")) {
    return "searched";
  }

  if (normalized.includes("read") || normalized.includes("fetch")) {
    return "read";
  }

  if (normalized.includes("write") || normalized.includes("edit")) {
    return "wrote";
  }

  return "ran";
}

function describeToolAction(part: EveToolPart, status = getToolStatus(part)) {
  const name = resolveToolName(part);
  const normalized = normalizeToolName(name);
  const input = part.state === "streaming" ? null : asRecord(part.input);
  const query = readString(input, ["query", "q", "search", "pattern", "prompt", "text"]);
  const path = readString(input, ["path", "filePath", "filename"]);
  const command = readString(input, ["command", "cmd"]);
  const url = readString(input, ["url", "href"]);
  const connection = readString(input, ["connection", "connectionName", "connector", "source"]);

  if (normalized.includes("connection") && normalized.includes("search")) {
    const verb = status === "running" ? "Searching" : "Searched";
    const connectionName = resolveConnectionName(name, connection);

    if (connectionName) {
      return `${verb} ${formatDisplayName(connectionName)}`;
    }

    if (query && query !== "*") {
      return `${verb} ${truncateInline(query, 72)}`;
    }

    return `${verb} connections`;
  }

  if (normalized.includes("search") || normalized.includes("grep")) {
    return query ? `Searched ${truncateInline(query, 72)}` : `Searched ${formatToolName(name)}`;
  }

  if (normalized.includes("read")) {
    return path ? `Read ${shortenPath(path)}` : `Read ${formatToolName(name)}`;
  }

  if (normalized.includes("write") || normalized.includes("edit")) {
    return path ? `Changed ${shortenPath(path)}` : `Changed ${formatToolName(name)}`;
  }

  if (normalized.includes("fetch")) {
    return url ? `Fetched ${truncateInline(url, 72)}` : `Fetched ${formatToolName(name)}`;
  }

  if (command) {
    return truncateInline(command, 72);
  }

  if (path) {
    return shortenPath(path);
  }

  if (query) {
    return truncateInline(query, 72);
  }

  return `Used ${formatToolName(name)}`;
}

function resolveToolName(part: EveToolPart) {
  return part.label || part.name;
}

function formatToolName(name: string) {
  return normalizeToolName(name)
    .replace(/^connection search$/, "connection search")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeToolName(name: string) {
  return name
    .replace(/__/g, " ")
    .replace(/[_-]/g, " ")
    .trim()
    .toLowerCase();
}

function formatDisplayName(value: string) {
  const cleaned = value
    .replace(/^mcp\./, "")
    .replace(/\.com(?:\/.*)?$/, "")
    .replace(/[_-]/g, " ");

  return cleaned
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function resolveConnectionName(toolName: string, inputConnection?: string | null) {
  if (inputConnection && inputConnection !== "*") {
    return inputConnection;
  }

  const tokens = normalizeToolName(toolName).split(/\s+/).filter(Boolean);

  if (tokens[0] !== "connection" || tokens.length <= 2) {
    return null;
  }

  const connectionTokens = tokens
    .slice(1)
    .filter((token) => token !== "search" && token !== "tool" && token !== "tools");

  if (connectionTokens.length === 0) {
    return null;
  }

  return [...new Set(connectionTokens)].join(" ");
}

function shortenPath(filepath: string) {
  const parts = filepath.split("/").filter(Boolean);

  if (parts.length <= 2) {
    return filepath;
  }

  return `.../${parts.slice(-2).join("/")}`;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }

  return value as Record<string, unknown>;
}

function readString(source: Record<string, unknown> | null, keys: readonly string[]) {
  if (!source) {
    return null;
  }

  for (const key of keys) {
    const value = source[key];

    if (typeof value === "string" && value.trim()) {
      return value.trim();
    }
  }

  return null;
}

function formatPayload(value: unknown): string {
  if (typeof value === "string") {
    return truncateText(value, 4000);
  }

  try {
    return truncateText(JSON.stringify(value, null, 2), 4000);
  } catch {
    return truncateText(String(value), 4000);
  }
}

function truncateInline(text: string, maxLength: number) {
  const normalized = text.replace(/\s+/g, " ").trim();

  if (normalized.length <= maxLength) {
    return normalized;
  }

  return `${normalized.slice(0, maxLength - 1)}...`;
}

function truncateText(text: string, maxLength: number) {
  if (text.length <= maxLength) {
    return text;
  }

  return `${text.slice(0, maxLength)}\n...`;
}

function partKey(part: EveMessagePart, index: number): string {
  switch (part.type) {
    case "tool":
      return part.callId;
    case "interaction":
      return `interaction:${part.interactionId}`;
    case "text":
    case "reasoning":
      return part.id || `${part.type}:${index}`;
    default:
      return `${part.type}:${index}`;
  }
}
