"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  CameraIcon,
  ExternalLinkIcon,
  FileTextIcon,
  GlobeIcon,
  ImagesIcon,
  Loader2Icon,
  MonitorIcon,
  PresentationIcon,
  RefreshCwIcon,
  SmartphoneIcon,
  SparklesIcon,
  TableIcon,
  TabletIcon,
} from "lucide-react";
import type { CanvasEditorProps } from "@/components/canvas/registry";
import { RemoteBrowserView } from "@/components/canvas/remote-browser-view";
import { Markdown } from "@/components/chat/markdown";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  getExternalIframeSandbox,
  isLocalPreviewUrl,
  navigateBrowserHistory,
  pushBrowserHistory,
  validateBrowserUrl,
} from "@/lib/canvas/browser-url";
import type { BrowserCanvasContent } from "@/lib/canvas/types";
import { cn } from "@/lib/utils";

type SnapshotResponse = {
  readonly url: string;
  readonly title: string;
  readonly excerptMarkdown: string;
  readonly links: readonly { readonly text: string; readonly href: string }[];
  readonly frameBlocked: boolean;
  readonly capturedAt: string;
  readonly error?: string;
};

const VIEWPORT_WIDTHS: Record<BrowserCanvasContent["viewport"], string> = {
  desktop: "w-full",
  tablet: "w-[768px] max-w-full",
  mobile: "w-[390px] max-w-full",
};

export default function BrowserCanvas({
  activeVersion,
  artifact,
  onAskEve,
  onChangeContent,
  onCrossArtifactAction,
  onSelectionChange,
}: CanvasEditorProps) {
  const content = activeVersion.content as BrowserCanvasContent;
  const [urlInput, setUrlInput] = useState(content.url);
  const [urlError, setUrlError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [fetchingSnapshot, setFetchingSnapshot] = useState(false);
  const [frameHint, setFrameHint] = useState<string | null>(null);
  const [probingUrl, setProbingUrl] = useState<string | null>(null);
  const [blockedUrls, setBlockedUrls] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [overrideBlockedUrls, setOverrideBlockedUrls] = useState<
    ReadonlySet<string>
  >(() => new Set());
  const checkedUrlsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    setUrlInput(content.url);
  }, [content.url]);

  useEffect(() => {
    if (content.url || content.snapshot?.excerptMarkdown) {
      onSelectionChange?.({
        url: content.url || undefined,
        summary: content.title || content.url || "Browser view",
        excerpt: content.snapshot?.excerptMarkdown,
      });
    } else {
      onSelectionChange?.(undefined);
    }
  }, [
    content.snapshot?.excerptMarkdown,
    content.title,
    content.url,
    onSelectionChange,
  ]);

  const runSnapshotFetch = useCallback(
    async (
      targetUrl: string,
      baseContent: BrowserCanvasContent,
      options?: {
        readonly forceSnapshotMode?: boolean;
        readonly quiet?: boolean;
      },
    ) => {
      const check = validateBrowserUrl(targetUrl, { allowLocalPreview: false });
      if (!check.ok) {
        if (!options?.quiet) {
          setUrlError(check.error);
        }
        return;
      }

      if (options?.quiet) {
        setProbingUrl(check.url);
      } else {
        setFetchingSnapshot(true);
        setUrlError(null);
        setFrameHint(null);
      }

      try {
        const response = await fetch("/api/canvas/snapshot", {
          body: JSON.stringify({ url: check.url }),
          headers: { "Content-Type": "application/json" },
          method: "POST",
        });
        const data = (await response.json()) as SnapshotResponse;

        if (data.frameBlocked) {
          setBlockedUrls((prev) => {
            const next = new Set(prev);
            next.add(check.url);
            if (data.url) next.add(data.url);
            return next;
          });
        }

        if (!response.ok) {
          if (!options?.quiet) {
            setUrlError(data.error ?? "Failed to capture page snapshot.");
          }
          return;
        }

        const hostname = (() => {
          try {
            return new URL(data.url || check.url).hostname;
          } catch {
            return "This site";
          }
        })();

        const shouldSwitchToSnapshot =
          Boolean(options?.forceSnapshotMode) || Boolean(data.frameBlocked);

        if (data.frameBlocked && baseContent.mode === "embed") {
          setFrameHint(
            `${hostname} blocks iframe embedding (X-Frame-Options / CSP) — switched to Snapshot view.`,
          );
        }

        // Only write back to artifact state when explicitly requested or switching to snapshot,
        // so a quiet embed probe on an embeddable site doesn't create an extra autosave version.
        if (shouldSwitchToSnapshot) {
          const nextContent: BrowserCanvasContent = {
            ...baseContent,
            mode: "snapshot",
            url: data.url || check.url,
            title: data.title || baseContent.title,
            snapshot: {
              capturedAt: data.capturedAt,
              screenshotDataUrl: baseContent.snapshot?.screenshotDataUrl,
              excerptMarkdown: data.excerptMarkdown,
              consoleErrors: baseContent.snapshot?.consoleErrors,
            },
          };
          onChangeContent(nextContent, `Snapshot of ${data.title || data.url}`);
        }
      } catch (error) {
        if (!options?.quiet) {
          setUrlError(
            error instanceof Error ? error.message : "Failed to fetch snapshot.",
          );
        }
      } finally {
        if (options?.quiet) {
          setProbingUrl((current) => (current === check.url ? null : current));
        } else {
          setFetchingSnapshot(false);
        }
      }
    },
    [onChangeContent],
  );

  const handleNavigateSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const check = validateBrowserUrl(urlInput, { allowLocalPreview: true });
    if (!check.ok) {
      setUrlError(check.error);
      return;
    }

    setUrlError(null);
    setFrameHint(null);
    const updated = pushBrowserHistory(content, check.url);
    onChangeContent(updated, `Navigated to ${check.url}`);

    if (content.mode === "snapshot") {
      void runSnapshotFetch(check.url, updated, { forceSnapshotMode: true });
    } else if (content.mode === "remote") {
      void fetch("/api/canvas/browser/session", {
        body: JSON.stringify({
          action: "navigate",
          artifactId: artifact.id,
          url: check.url,
        }),
        headers: { "Content-Type": "application/json" },
        method: "POST",
      }).catch(() => {});
    } else {
      setReloadNonce((n) => n + 1);
    }
  };

  const handleBack = () => {
    const prev = navigateBrowserHistory(content, -1);
    if (prev !== content) {
      onChangeContent(prev);
      setUrlError(null);
    }
  };

  const handleForward = () => {
    const next = navigateBrowserHistory(content, 1);
    if (next !== content) {
      onChangeContent(next);
      setUrlError(null);
    }
  };

  const handleRefresh = () => {
    if (content.url) {
      checkedUrlsRef.current.delete(content.url);
      setOverrideBlockedUrls((prev) => {
        if (!prev.has(content.url)) return prev;
        const next = new Set(prev);
        next.delete(content.url);
        return next;
      });
    }
    if (content.mode === "snapshot" && content.url) {
      void runSnapshotFetch(content.url, content, { forceSnapshotMode: true });
    } else {
      setReloadNonce((n) => n + 1);
    }
  };

  const handleModeSwitch = (nextMode: BrowserCanvasContent["mode"]) => {
    setFrameHint(null);
    const nextContent: BrowserCanvasContent = {
      ...content,
      mode: nextMode,
    };
    onChangeContent(nextContent);
    if (
      nextMode === "snapshot" &&
      content.url &&
      !content.snapshot?.excerptMarkdown
    ) {
      void runSnapshotFetch(content.url, nextContent, {
        forceSnapshotMode: true,
      });
    }
  };

  const canGoBack = content.historyIndex > 0;
  const canGoForward =
    content.historyIndex >= 0 &&
    content.historyIndex < content.history.length - 1;
  const safeExternalCheck = content.url
    ? validateBrowserUrl(content.url, { allowLocalPreview: true })
    : null;
  const safeUrl = safeExternalCheck?.ok ? safeExternalCheck.url : "";
  const safeHostname = (() => {
    if (!safeUrl) return "";
    try {
      return new URL(safeUrl).hostname;
    } catch {
      return safeUrl;
    }
  })();
  const isBlockedPreview =
    Boolean(safeUrl) &&
    blockedUrls.has(safeUrl) &&
    !overrideBlockedUrls.has(safeUrl);
  const externalSandbox = safeUrl
    ? getExternalIframeSandbox(
        safeUrl,
        typeof window !== "undefined" ? window.location.origin : undefined,
      )
    : "allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox";

  useEffect(() => {
    if (
      content.mode !== "embed" ||
      content.html ||
      !safeUrl ||
      isLocalPreviewUrl(safeUrl) ||
      checkedUrlsRef.current.has(safeUrl)
    ) {
      return;
    }
    checkedUrlsRef.current.add(safeUrl);
    void runSnapshotFetch(safeUrl, content, { quiet: true });
  }, [content, runSnapshotFetch, safeUrl, reloadNonce]);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* Browser chrome bar */}
      <div className="flex flex-wrap items-center gap-1.5 border-b border-border/70 bg-muted/20 px-2.5 py-1.5">
        <div className="flex items-center gap-0.5">
          <Button
            aria-label="Back"
            disabled={!canGoBack}
            onClick={handleBack}
            size="icon-xs"
            type="button"
            variant="ghost"
          >
            <ArrowLeftIcon className="size-3.5" />
          </Button>
          <Button
            aria-label="Forward"
            disabled={!canGoForward}
            onClick={handleForward}
            size="icon-xs"
            type="button"
            variant="ghost"
          >
            <ArrowRightIcon className="size-3.5" />
          </Button>
          <Button
            aria-label="Refresh"
            disabled={fetchingSnapshot}
            onClick={handleRefresh}
            size="icon-xs"
            type="button"
            variant="ghost"
          >
            {fetchingSnapshot ? (
              <Loader2Icon className="size-3.5 animate-spin" />
            ) : (
              <RefreshCwIcon className="size-3.5" />
            )}
          </Button>
        </div>

        <form className="flex min-w-44 flex-1 items-center" onSubmit={handleNavigateSubmit}>
          <Input
            aria-label="Browser URL"
            className="h-7 flex-1 bg-background font-mono text-[11px]"
            onChange={(event) => {
              setUrlInput(event.target.value);
              if (urlError) setUrlError(null);
            }}
            placeholder="https://example.com or http://localhost:3000"
            value={urlInput}
          />
        </form>

        {/* Mode toggle */}
        <div className="flex items-center gap-0.5 rounded-md border border-border/70 bg-background p-0.5">
          <Button
            className="h-6 px-2 text-[11px]"
            onClick={() => handleModeSwitch("embed")}
            size="xs"
            type="button"
            variant={content.mode === "embed" ? "secondary" : "ghost"}
          >
            Preview
          </Button>
          <Button
            className="h-6 px-2 text-[11px]"
            onClick={() => handleModeSwitch("snapshot")}
            size="xs"
            type="button"
            variant={content.mode === "snapshot" ? "secondary" : "ghost"}
          >
            Snapshot
          </Button>
          <Button
            className="h-6 px-2 text-[11px]"
            onClick={() => handleModeSwitch("remote")}
            size="xs"
            type="button"
            variant={content.mode === "remote" ? "secondary" : "ghost"}
          >
            Remote
          </Button>
        </div>

        {/* Viewport toggle */}
        <div className="hidden items-center gap-0.5 rounded-md border border-border/70 bg-background p-0.5 sm:flex">
          {(
            [
              { id: "desktop", label: "Desktop", Icon: MonitorIcon },
              { id: "tablet", label: "Tablet", Icon: TabletIcon },
              { id: "mobile", label: "Mobile", Icon: SmartphoneIcon },
            ] as const
          ).map(({ id, label, Icon }) => (
            <Tooltip key={id}>
              <TooltipTrigger asChild>
                <Button
                  aria-label={label}
                  className="size-6"
                  onClick={() =>
                    onChangeContent({ ...content, viewport: id })
                  }
                  size="icon-xs"
                  type="button"
                  variant={content.viewport === id ? "secondary" : "ghost"}
                >
                  <Icon className="size-3.5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="bottom">{label}</TooltipContent>
            </Tooltip>
          ))}
        </div>

        {content.url ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                aria-label="Capture snapshot"
                disabled={fetchingSnapshot}
                onClick={() =>
                  void runSnapshotFetch(content.url, content, {
                    forceSnapshotMode: true,
                  })
                }
                size="icon-xs"
                type="button"
                variant="ghost"
              >
                <CameraIcon className="size-3.5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="bottom">Capture Snapshot</TooltipContent>
          </Tooltip>
        ) : null}

        {safeUrl ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                asChild
                aria-label="Open in new tab"
                size="icon-xs"
                variant="ghost"
              >
                <a href={safeUrl} rel="noopener noreferrer" target="_blank">
                  <ExternalLinkIcon className="size-3.5" />
                </a>
              </Button>
            </TooltipTrigger>
            <TooltipContent side="bottom">Open in new tab</TooltipContent>
          </Tooltip>
        ) : null}
      </div>

      {urlError ? (
        <div className="border-b border-destructive/40 bg-destructive/10 px-3 py-1.5 text-xs text-destructive">
          {urlError}
        </div>
      ) : null}
      {frameHint ? (
        <div className="border-b border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-xs text-amber-800 dark:text-amber-300">
          {frameHint}
        </div>
      ) : null}

      {/* Main viewport */}
      <div className="flex min-h-0 flex-1 flex-col overflow-auto bg-muted/25">
        {content.mode === "remote" ? (
          <RemoteBrowserView
            artifactId={artifact.id}
            initialUrl={content.url}
            onPinSnapshot={({ screenshotDataUrl, sandboxId, url, consoleErrors }) => {
              const pinned: BrowserCanvasContent = {
                ...content,
                url: url || content.url,
                sandboxId: sandboxId || content.sandboxId,
                snapshot: {
                  capturedAt: new Date().toISOString(),
                  screenshotDataUrl:
                    screenshotDataUrl ?? content.snapshot?.screenshotDataUrl,
                  excerptMarkdown: content.snapshot?.excerptMarkdown,
                  consoleErrors:
                    consoleErrors ?? content.snapshot?.consoleErrors,
                },
              };
              if (onCrossArtifactAction) {
                void onCrossArtifactAction({
                  type: "pin_browser_snapshot",
                  artifactId: artifact.id,
                  content: pinned,
                  summary: `Pinned remote snapshot (${sandboxId ?? "sandbox"})`,
                });
              } else {
                onChangeContent(pinned, "Pinned remote snapshot");
              }
            }}
            onSwitchToPreview={() => handleModeSwitch("embed")}
            onSwitchToSnapshot={() => handleModeSwitch("snapshot")}
            sandboxId={content.sandboxId}
          />
        ) : content.mode === "embed" ? (
          content.html ? (
            <div className="flex min-h-0 flex-1 justify-center p-2">
              <div
                className={cn(
                  "flex min-h-0 flex-1 overflow-hidden rounded-md border border-border bg-white shadow-sm transition-all",
                  VIEWPORT_WIDTHS[content.viewport],
                )}
              >
                {/* Security: deliberately omit allow-same-origin for untrusted srcDoc HTML */}
                <iframe
                  className="h-full min-h-[360px] w-full border-0 bg-white"
                  sandbox="allow-scripts"
                  srcDoc={content.html}
                  title={content.title || "HTML Preview"}
                />
              </div>
            </div>
          ) : safeUrl ? (
            probingUrl === safeUrl ? (
              <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center text-xs text-muted-foreground">
                <Loader2Icon className="size-5 animate-spin" />
                <p>Checking embed support for {safeHostname}…</p>
              </div>
            ) : isBlockedPreview ? (
              <div className="flex flex-1 flex-col items-center justify-center p-6">
                <div className="max-w-md space-y-3 rounded-lg border border-border bg-card p-5 text-center shadow-xs">
                  <GlobeIcon className="mx-auto size-7 text-muted-foreground/70" />
                  <div className="space-y-1">
                    <p className="text-sm font-medium text-foreground">
                      {safeHostname} blocks iframe previews
                    </p>
                    <p className="text-xs leading-relaxed text-muted-foreground">
                      This site sends <code className="rounded bg-muted px-1 py-0.5 font-mono">X-Frame-Options</code>{" "}
                      or <code className="rounded bg-muted px-1 py-0.5 font-mono">CSP frame-ancestors</code>{" "}
                      headers that prevent embedding inside Preview mode.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    <Button
                      disabled={fetchingSnapshot}
                      onClick={() =>
                        void runSnapshotFetch(safeUrl, content, {
                          forceSnapshotMode: true,
                        })
                      }
                      size="xs"
                      type="button"
                    >
                      {fetchingSnapshot ? (
                        <Loader2Icon className="size-3 animate-spin" />
                      ) : (
                        <CameraIcon className="size-3" />
                      )}
                      View Snapshot
                    </Button>
                    <Button
                      onClick={() => handleModeSwitch("remote")}
                      size="xs"
                      type="button"
                      variant="secondary"
                    >
                      Open in Remote Browser
                    </Button>
                    <Button asChild size="xs" variant="outline">
                      <a href={safeUrl} rel="noopener noreferrer" target="_blank">
                        <ExternalLinkIcon className="size-3" />
                        Open in New Tab
                      </a>
                    </Button>
                  </div>
                  <button
                    className="cursor-pointer text-[11px] text-muted-foreground underline hover:text-foreground"
                    onClick={() =>
                      setOverrideBlockedUrls((prev) => {
                        const next = new Set(prev);
                        next.add(safeUrl);
                        return next;
                      })
                    }
                    type="button"
                  >
                    Try iframe anyway
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex min-h-0 flex-1 flex-col">
                <div className="flex min-h-0 flex-1 justify-center p-2">
                  <div
                    className={cn(
                      "flex min-h-0 flex-1 overflow-hidden rounded-md border border-border bg-white shadow-sm transition-all",
                      VIEWPORT_WIDTHS[content.viewport],
                    )}
                  >
                    <iframe
                      className="h-full min-h-[360px] w-full border-0 bg-white"
                      key={`${safeUrl}:${reloadNonce}`}
                      referrerPolicy="no-referrer"
                      sandbox={externalSandbox}
                      src={safeUrl}
                      title={content.title || safeUrl}
                    />
                  </div>
                </div>
                <div className="flex shrink-0 items-center justify-between gap-2 border-t border-border/60 bg-background/80 px-3 py-1.5 text-[11px] text-muted-foreground">
                  <span>Blank preview? Some sites block iframe embedding.</span>
                  <Button
                    className="h-6 text-[11px]"
                    disabled={fetchingSnapshot}
                    onClick={() =>
                      void runSnapshotFetch(safeUrl, content, {
                        forceSnapshotMode: true,
                      })
                    }
                    size="xs"
                    type="button"
                    variant="outline"
                  >
                    Switch to Snapshot
                  </Button>
                </div>
              </div>
            )
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center">
              <GlobeIcon className="size-7 text-muted-foreground/60" />
              <p className="text-sm font-medium text-foreground">
                Browser canvas
              </p>
              <p className="max-w-xs text-xs text-muted-foreground">
                Enter an <code className="rounded bg-muted px-1 py-0.5 font-mono">https://</code>{" "}
                URL (or <code className="rounded bg-muted px-1 py-0.5 font-mono">http://localhost</code>{" "}
                preview) above, or open a Hyper-V screenshot from chat.
              </p>
            </div>
          )
        ) : (
          <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4">
            {content.sandboxId ? (
              <div className="flex items-center gap-2">
                <Badge className="font-mono text-[10px]" variant="secondary">
                  {content.sandboxId}
                </Badge>
                {content.snapshot?.capturedAt ? (
                  <span className="text-[11px] text-muted-foreground">
                    Captured {new Date(content.snapshot.capturedAt).toLocaleString()}
                  </span>
                ) : null}
              </div>
            ) : content.snapshot?.capturedAt ? (
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
                <span>
                  Snapshot captured{" "}
                  {new Date(content.snapshot.capturedAt).toLocaleString()}
                </span>
                {safeUrl ? (
                  <a
                    className="underline hover:text-foreground"
                    href={safeUrl}
                    rel="noopener noreferrer"
                    target="_blank"
                  >
                    {safeUrl}
                  </a>
                ) : null}
              </div>
            ) : null}

            {content.snapshot?.screenshotDataUrl &&
            /^data:image\/(?:png|jpeg|webp);base64,/i.test(
              content.snapshot.screenshotDataUrl,
            ) ? (
              <div className="overflow-hidden rounded-lg border border-border bg-card shadow-xs">
                <img
                  alt={content.title || "Captured screenshot"}
                  className="block h-auto w-full object-contain"
                  src={content.snapshot.screenshotDataUrl}
                />
              </div>
            ) : null}

            {content.snapshot?.excerptMarkdown ? (
              <div className="rounded-lg border border-border bg-card p-4">
                <Markdown>{content.snapshot.excerptMarkdown}</Markdown>
              </div>
            ) : !content.snapshot?.screenshotDataUrl ? (
              <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
                <p className="text-xs text-muted-foreground">
                  {content.url
                    ? "No snapshot captured for this URL yet."
                    : "Enter a URL above and click Capture Snapshot."}
                </p>
                {content.url ? (
                  <Button
                    disabled={fetchingSnapshot}
                    onClick={() =>
                      void runSnapshotFetch(content.url, content, {
                        forceSnapshotMode: true,
                      })
                    }
                    size="sm"
                    type="button"
                  >
                    {fetchingSnapshot ? (
                      <Loader2Icon className="size-3.5 animate-spin" />
                    ) : (
                      <CameraIcon className="size-3.5" />
                    )}
                    Fetch Snapshot
                  </Button>
                ) : null}
              </div>
            ) : null}
          </div>
        )}
      </div>

      {/* Cross-artifact action strip */}
      <div className="canvas-no-print flex shrink-0 flex-wrap items-center justify-between gap-1.5 border-t border-border/70 bg-muted/15 px-3 py-1.5">
        <div className="flex flex-wrap items-center gap-1">
          {onCrossArtifactAction ? (
            <>
              <Button
                className="h-6 text-[11px]"
                onClick={() =>
                  void onCrossArtifactAction({
                    type: "browser_clip_to_document",
                    browser: content,
                  })
                }
                size="xs"
                type="button"
                variant="outline"
              >
                <FileTextIcon className="size-3" />
                Clip to Document
              </Button>
              <Button
                className="h-6 text-[11px]"
                onClick={() =>
                  void onCrossArtifactAction({
                    type: "browser_extract_to_sheet",
                    browser: content,
                    artifactTitle: artifact.title,
                  })
                }
                size="xs"
                type="button"
                variant="outline"
              >
                <TableIcon className="size-3" />
                Extract to Sheet
              </Button>
              <Button
                className="h-6 text-[11px]"
                onClick={() =>
                  void onCrossArtifactAction({
                    type: "browser_add_to_slides",
                    browser: content,
                  })
                }
                size="xs"
                type="button"
                variant="outline"
              >
                <PresentationIcon className="size-3" />
                Add to Slides
              </Button>
              {content.snapshot?.screenshotDataUrl ? (
                <Button
                  className="h-6 text-[11px]"
                  onClick={() =>
                    void onCrossArtifactAction({
                      type: "browser_send_to_media",
                      browser: content,
                    })
                  }
                  size="xs"
                  type="button"
                  variant="outline"
                >
                  <ImagesIcon className="size-3" />
                  Send to Media
                </Button>
              ) : null}
            </>
          ) : null}
        </div>
        {onAskEve ? (
          <Button
            className="h-6 text-[11px]"
            onClick={() =>
              onAskEve(
                `Analyze the page "${content.title || content.url || artifact.title}" in "${artifact.title}": `,
              )
            }
            size="xs"
            type="button"
            variant="ghost"
          >
            <SparklesIcon className="size-3" />
            Ask eve about this page
          </Button>
        ) : null}
      </div>
    </div>
  );
}
