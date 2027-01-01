"use client";

import {
  ArrowUpRightIcon,
  BarChart3Icon,
  ChevronDownIcon,
  CircleCheckIcon,
  FileTextIcon,
  GitBranchIcon,
  HistoryIcon,
  LayoutTemplateIcon,
  LightbulbIcon,
  Link2Icon,
  Loader2Icon,
  MoreHorizontalIcon,
  PlayIcon,
  PlusIcon,
  RotateCcwIcon,
  ShieldAlertIcon,
  SparklesIcon,
  UsersIcon,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ComposerFooterControls,
  ErrorToast,
  type AgentChatControllerStatus,
} from "@/app/_components/agent-chat";
import { useChatShell } from "@/app/_components/chat-shell-context";
import { ChatComposer, type ChatComposerHandle } from "@/components/chat/composer";
import { WorkspaceIntelligenceCanvas } from "@/components/workspace/intelligence-canvas";
import { TemplateFooterLinks } from "@/components/chat/template-footer-links";
import { Badge } from "@/components/ui/badge";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { WorkspaceArtifactKind } from "@/lib/canvas/types";
import { joinVfsPath } from "@/lib/canvas/vfs";
import type { WorkspaceArtifactSummaryDto } from "@/lib/db/artifacts";
import {
  CANVAS_AGENTS,
  CANVAS_STARTER_MODES,
  DEFAULT_CANVAS_ZONES,
  appendCanvasZoneSnippet,
  applyCanvasPrefill,
  buildCanvasPrompt,
  formatRelativeMemoryTime,
  selectRecentWorkspaceMemory,
  type CanvasModeId,
  type CanvasZoneId,
} from "@/lib/chat/home-canvas";
import type { ComposerAttachment } from "@/lib/chat/attachments";
import { getChatMessageLengthError } from "@/lib/chat/limits";
import { createProvisionalChatId, writePendingChatMessage } from "@/lib/chat/provisional-chat";
import type { SetupStatus } from "@/lib/chat/types";
import { buildTemplateContext } from "@/lib/templates/context";
import type { TemplateExecutionMetadata } from "@/lib/templates/execution";
import type { ChatTemplateWithVersionsDto } from "@/lib/templates/types";
import type {
  WorkspaceCanvasLayout,
  WorkspaceIntelligenceSnapshot,
} from "@/lib/workspace/intelligence-canvas";
import { cn } from "@/lib/utils";

const IDLE_CONTROLLER_STATUS: AgentChatControllerStatus = {
  isBusy: false,
  isDisabled: false,
  isEmpty: true,
};

const MODE_ICONS: Readonly<Record<CanvasModeId, React.ReactNode>> = {
  "analyze-decision": <BarChart3Icon className="size-4" />,
  "build-work-product": <FileTextIcon className="size-4" />,
  "explore-path": <GitBranchIcon className="size-4" />,
};

const ZONE_META: readonly {
  readonly id: CanvasZoneId;
  readonly label: string;
  readonly icon: React.ReactNode;
}[] = [
  { id: "objective", label: "Objective", icon: <CircleCheckIcon className="size-3.5" /> },
  { id: "evidence", label: "Evidence", icon: <Link2Icon className="size-3.5" /> },
  { id: "alternatives", label: "Alternatives", icon: <ShieldAlertIcon className="size-3.5" /> },
  { id: "actions", label: "Actions", icon: <PlayIcon className="size-3.5" /> },
];

const ARTIFACT_KIND_LABELS: Readonly<Record<WorkspaceArtifactKind, string>> = {
  document: "Doc",
  sheet: "Sheet",
  slides: "Slides",
  board: "Board",
  media: "Media",
  browser: "Browser",
};

export function HomeChatPage() {
  const {
    activeWorkspaceId,
    chats,
    enabledConnections,
    isLoadingChats,
    openSidebar,
    requestSignIn,
    setActiveChatId,
    setupStatus,
    viewer,
    workspaces,
  } = useChatShell();
  const [draft, setDraft] = useState("");
  const [activeCanvas, setActiveCanvas] = useState<{
    readonly snapshot: WorkspaceIntelligenceSnapshot;
    readonly layout: WorkspaceCanvasLayout;
  } | null>(null);
  const [canvasLoading, setCanvasLoading] = useState(false);
  const [attachments, setAttachments] = useState<ComposerAttachment[]>([]);
  const [selectedModeId, setSelectedModeId] = useState<CanvasModeId | null>(null);
  const [selectedAgentId, setSelectedAgentId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [clientError, setClientError] = useState<string | null>(null);
  const [dismissedError, setDismissedError] = useState<string | null>(null);
  const [publishedTemplates, setPublishedTemplates] = useState<ChatTemplateWithVersionsDto[]>([]);
  const [templatesLoading, setTemplatesLoading] = useState(false);
  const [memoryTab, setMemoryTab] = useState<"chats" | "artifacts">("chats");
  const [recentArtifacts, setRecentArtifacts] = useState<WorkspaceArtifactSummaryDto[]>([]);
  const [artifactsLoading, setArtifactsLoading] = useState(false);
  const [requestedTemplate, setRequestedTemplate] = useState<{
    readonly template: ChatTemplateWithVersionsDto;
    readonly nonce: number;
  } | null>(null);
  const submittingRef = useRef(false);
  const lastPrefilledDraftRef = useRef("");
  const composerRef = useRef<ChatComposerHandle>(null);
  const setupReady = setupStatus.appReady;
  const pathname = usePathname();
  const router = useRouter();
  const toastError = clientError && dismissedError !== clientError ? clientError : null;

  const enabledConnectionNames = useMemo(
    () =>
      Object.entries(enabledConnections)
        .filter(([, enabled]) => enabled)
        .map(([name]) => name),
    [enabledConnections],
  );

  const templateContext = useMemo(
    () => buildTemplateContext({ viewer, enabledConnections: enabledConnectionNames }),
    [enabledConnectionNames, viewer],
  );

  const activeMode = useMemo(
    () =>
      selectedModeId
        ? CANVAS_STARTER_MODES.find((mode) => mode.id === selectedModeId) ?? null
        : null,
    [selectedModeId],
  );

  const activeAgent = useMemo(
    () =>
      selectedAgentId
        ? CANVAS_AGENTS.find((agent) => agent.id === selectedAgentId) ?? null
        : null,
    [selectedAgentId],
  );

  const activeWorkspace = useMemo(
    () =>
      activeWorkspaceId
        ? workspaces.find((ws) => ws.id === activeWorkspaceId) ?? null
        : null,
    [activeWorkspaceId, workspaces],
  );

  useEffect(() => {
    if (!viewer || !activeWorkspace?.slug) {
      setActiveCanvas(null);
      return;
    }
    let cancelled = false;
    setCanvasLoading(true);
    void fetch(
      `/api/workspaces/${encodeURIComponent(activeWorkspace.slug)}/canvas?compact=1`,
    )
      .then(async (res) => {
        if (!res.ok) return;
        const data = (await res.json()) as {
          snapshot: WorkspaceIntelligenceSnapshot;
          layout: WorkspaceCanvasLayout;
        };
        if (!cancelled) {
          setActiveCanvas(data);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setCanvasLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeWorkspace?.slug, viewer]);

  // Never show one workspace's canvas, or its approve buttons, under another.
  const visibleCanvas =
    activeCanvas && activeCanvas.snapshot.workspace.id === activeWorkspace?.id
      ? activeCanvas
      : null;

  const recentChats = useMemo(() => selectRecentWorkspaceMemory(chats, 5), [chats]);

  useEffect(() => {
    setActiveChatId(null);
  }, [setActiveChatId]);

  useEffect(() => {
    if (pathname === "/") {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }, [pathname]);

  useEffect(() => {
    if (!viewer) return;
    const restoredDraft = window.sessionStorage.getItem("eve-chat-draft");
    if (restoredDraft) {
      setDraft(restoredDraft);
      window.sessionStorage.removeItem("eve-chat-draft");
    }
  }, [viewer]);

  useEffect(() => {
    setDismissedError(null);
  }, [clientError]);

  useEffect(() => {
    if (!viewer || !setupReady) {
      setPublishedTemplates([]);
      setTemplatesLoading(false);
      return;
    }

    const abortController = new AbortController();
    let cancelled = false;
    setTemplatesLoading(true);

    void (async () => {
      try {
        const response = await fetch("/api/templates", {
          signal: abortController.signal,
        });
        if (!response.ok || cancelled) {
          return;
        }
        const data = (await response.json()) as {
          readonly templates?: ChatTemplateWithVersionsDto[];
        };
        if (!cancelled) {
          setPublishedTemplates(data.templates ?? []);
        }
      } catch {
        // Keep the home canvas usable if templates fail to load.
      } finally {
        if (!cancelled) {
          setTemplatesLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
      abortController.abort();
    };
  }, [setupReady, viewer]);

  useEffect(() => {
    if (!viewer || !setupReady) {
      setRecentArtifacts([]);
      setArtifactsLoading(false);
      return;
    }

    const abortController = new AbortController();
    let cancelled = false;
    setArtifactsLoading(true);

    void (async () => {
      try {
        const response = await fetch("/api/artifacts?limit=8", {
          signal: abortController.signal,
        });
        if (!response.ok || cancelled) {
          return;
        }
        const data = (await response.json()) as {
          readonly artifacts?: WorkspaceArtifactSummaryDto[];
        };
        if (!cancelled) {
          setRecentArtifacts(data.artifacts ?? []);
        }
      } catch {
        // Keep home canvas usable if artifacts fail to load.
      } finally {
        if (!cancelled) {
          setArtifactsLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
      abortController.abort();
    };
  }, [setupReady, viewer]);

  const resetWorkspaceDraft = useCallback(() => {
    setDraft("");
    lastPrefilledDraftRef.current = "";
    setSelectedModeId(null);
    setSelectedAgentId(null);
    setClientError(null);
    window.requestAnimationFrame(() => {
      composerRef.current?.focus();
    });
  }, []);

  const handleToggleMode = useCallback(
    (modeId: CanvasModeId) => {
      const nextModeId = selectedModeId === modeId ? null : modeId;
      const nextPrefill = buildCanvasPrompt({
        modeId: nextModeId,
        agentId: selectedAgentId,
      });
      setSelectedModeId(nextModeId);
      setDraft((current) => {
        const updated = applyCanvasPrefill(
          current,
          lastPrefilledDraftRef.current,
          nextPrefill,
        );
        lastPrefilledDraftRef.current = nextPrefill;
        return updated;
      });
      window.requestAnimationFrame(() => {
        composerRef.current?.focus();
      });
    },
    [selectedAgentId, selectedModeId],
  );

  const handleToggleAgent = useCallback(
    (agentId: string) => {
      const nextAgentId = selectedAgentId === agentId ? null : agentId;
      const nextPrefill = buildCanvasPrompt({
        modeId: selectedModeId,
        agentId: nextAgentId,
      });
      setSelectedAgentId(nextAgentId);
      setDraft((current) => {
        const updated = applyCanvasPrefill(
          current,
          lastPrefilledDraftRef.current,
          nextPrefill,
        );
        lastPrefilledDraftRef.current = nextPrefill;
        return updated;
      });
      window.requestAnimationFrame(() => {
        composerRef.current?.focus();
      });
    },
    [selectedAgentId, selectedModeId],
  );

  const handleInsertZone = useCallback((zoneId: CanvasZoneId) => {
    setDraft((current) => appendCanvasZoneSnippet(current, zoneId));
    window.requestAnimationFrame(() => {
      composerRef.current?.focus();
    });
  }, []);

  const handleLaunchTemplate = useCallback((template: ChatTemplateWithVersionsDto) => {
    setRequestedTemplate({ template, nonce: Date.now() });
  }, []);

  const handleSubmit = useCallback(
    (text: string, templateMeta?: TemplateExecutionMetadata) => {
      const message = text.trim();
      if (!message || submittingRef.current) return;
      setClientError(null);
      const lengthError = getChatMessageLengthError(message);
      if (lengthError) {
        setClientError(lengthError);
        return;
      }
      if (!setupReady) {
        setClientError(
          getHomeComposerDisabledReason({ setupStatus, submitting }) ??
            "Finish setup before chatting.",
        );
        return;
      }
      if (!viewer) {
        requestSignIn(message);
        return;
      }
      submittingRef.current = true;
      setSubmitting(true);
      const sentAttachments = attachments.filter(
        (item) => item.parseStatus !== "uploading" && item.parseStatus !== "failed",
      );
      setDraft("");
      setAttachments([]);
      lastPrefilledDraftRef.current = "";
      const provisionalChatId = createProvisionalChatId();
      if (
        !writePendingChatMessage(
          provisionalChatId,
          message,
          templateMeta,
          sentAttachments.length > 0 ? sentAttachments : undefined,
        )
      ) {
        submittingRef.current = false;
        setSubmitting(false);
        setDraft(message);
        setAttachments(sentAttachments);
        setClientError("Failed to start chat.");
        return;
      }
      setActiveChatId(provisionalChatId);
      router.push(`/chat/${provisionalChatId}`, { scroll: false });
    },
    [attachments, requestSignIn, router, setActiveChatId, setupReady, setupStatus, submitting, viewer],
  );

  if (pathname !== "/") return null;
  const composerDisabledReason = getHomeComposerDisabledReason({ setupStatus, submitting });
  const canUseTemplates = Boolean(viewer && setupReady);

  return (
    <div className="flex min-h-0 flex-1 flex-col pt-14 md:pt-8">
      {toastError ? (
        <ErrorToast message={toastError} onDismiss={() => setDismissedError(toastError)} />
      ) : null}
      <div className="mx-auto flex min-h-0 w-full max-w-6xl flex-1 flex-col px-4 pb-4 sm:px-6 sm:pb-6">
        <header className="mb-5 flex items-end justify-between border-b border-border/70 pb-4">
          <div>
            <div className="mb-2 flex items-center gap-2 text-[11px] font-medium uppercase tracking-[0.16em] text-muted-foreground">
              <SparklesIcon className="size-3.5" /> Intelligence canvas
            </div>
            <h1 className="text-2xl font-semibold tracking-tight">What are we working on?</h1>
            <p className="mt-1 text-sm text-muted-foreground">
              Turn a conversation into a living work product.
            </p>
          </div>
          <button
            className="hidden cursor-pointer items-center gap-2 rounded-md border border-border bg-card px-3 py-2 text-xs font-medium shadow-sm transition-colors hover:bg-muted sm:flex"
            onClick={resetWorkspaceDraft}
            type="button"
          >
            <PlusIcon className="size-3.5" /> New workspace
          </button>
        </header>

        <main className="grid min-h-0 flex-1 gap-4 overflow-auto pb-5 lg:grid-cols-[minmax(0,1fr)_260px]">
          <section className="space-y-4">
            {activeWorkspace ? (
              canvasLoading && !visibleCanvas ? (
                <div className="rounded-lg border border-border bg-card px-4 py-8 text-center text-xs text-muted-foreground">
                  Loading workspace intelligence canvas…
                </div>
              ) : visibleCanvas ? (
                <WorkspaceIntelligenceCanvas
                  compact
                  initialLayout={visibleCanvas.layout}
                  initialSnapshot={visibleCanvas.snapshot}
                  key={visibleCanvas.snapshot.workspace.id}
                  onSelectPrompt={(prompt) => {
                    setDraft(prompt);
                    composerRef.current?.focus();
                  }}
                />
              ) : null
            ) : (
              <>
            <div className="rounded-lg border border-border bg-card shadow-sm">
              <div className="flex items-center justify-between border-b border-border/70 px-4 py-3">
                <div className="flex items-center gap-2">
                  <span className="flex size-7 items-center justify-center rounded-md bg-foreground text-background">
                    <LightbulbIcon className="size-3.5" />
                  </span>
                  <div>
                    <p className="text-sm font-semibold">Start with an objective</p>
                    <p className="text-xs text-muted-foreground">
                      Your next message becomes a structured workspace.
                    </p>
                  </div>
                </div>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <button
                      aria-label="More options"
                      className="cursor-pointer rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                      type="button"
                    >
                      <MoreHorizontalIcon className="size-4" />
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-48">
                    <DropdownMenuItem
                      disabled={!canUseTemplates}
                      onSelect={() => composerRef.current?.openTemplates()}
                    >
                      <LayoutTemplateIcon className="size-3.5" />
                      Browse templates
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => router.push("/templates")}>
                      <ArrowUpRightIcon className="size-3.5" />
                      Open Template Studio
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={openSidebar}>
                      <HistoryIcon className="size-3.5" />
                      Workspace history
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onSelect={resetWorkspaceDraft}>
                      <RotateCcwIcon className="size-3.5" />
                      Reset workspace draft
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
              <div className="grid gap-3 p-4 sm:grid-cols-3">
                {CANVAS_STARTER_MODES.map((mode) => (
                  <CanvasPrompt
                    active={selectedModeId === mode.id}
                    icon={MODE_ICONS[mode.id]}
                    key={mode.id}
                    onClick={() => handleToggleMode(mode.id)}
                    text={mode.description}
                    title={mode.title}
                  />
                ))}
              </div>
            </div>

            <div className="rounded-lg border border-dashed border-border bg-card/60 p-5 sm:p-6">
              <div className="mb-5 flex items-center justify-between gap-2">
                <div>
                  <p className="text-sm font-semibold">A message can become more</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Click a section to add its heading to your message.
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  {activeMode || activeAgent ? (
                    <button
                      className="cursor-pointer rounded-md px-2 py-1 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                      onClick={resetWorkspaceDraft}
                      type="button"
                    >
                      Clear
                    </button>
                  ) : null}
                  <span className="rounded-full border border-border px-2 py-1 text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                    {activeMode ? activeMode.title : "Structure"}
                  </span>
                </div>
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                {ZONE_META.map((zone) => (
                  <WorkspaceZone
                    icon={zone.icon}
                    key={zone.id}
                    label={zone.label}
                    onClick={() => handleInsertZone(zone.id)}
                    value={activeMode?.zones[zone.id] ?? DEFAULT_CANVAS_ZONES[zone.id]}
                  />
                ))}
              </div>
            </div>
              </>
            )}

            <div className="rounded-lg border border-border bg-card p-4 shadow-sm sm:p-5">
              <div className="mb-4 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <UsersIcon className="size-4 text-muted-foreground" />
                  <span className="text-sm font-semibold">Agent collaboration</span>
                </div>
                <span className="text-xs text-muted-foreground">
                  {activeAgent
                    ? activeAgent.label
                    : `${CANVAS_AGENTS.length} specialists · ${enabledConnectionNames.length} connections`}
                </span>
              </div>
              <div className="flex flex-wrap gap-2">
                {CANVAS_AGENTS.map((agent) => (
                  <Tooltip key={agent.id}>
                    <TooltipTrigger asChild>
                      <button
                        aria-pressed={selectedAgentId === agent.id}
                        className={cn(
                          "inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs transition-colors",
                          selectedAgentId === agent.id
                            ? "border-foreground/45 bg-muted font-medium text-foreground"
                            : "border-border text-foreground/85 hover:border-foreground/30 hover:bg-muted/50 hover:text-foreground",
                        )}
                        onClick={() => handleToggleAgent(agent.id)}
                        type="button"
                      >
                        <span
                          className={cn(
                            "size-1.5 rounded-full",
                            selectedAgentId === agent.id ? "bg-foreground" : "bg-emerald-500",
                          )}
                        />
                        {agent.shortLabel ?? agent.label}
                      </button>
                    </TooltipTrigger>
                    <TooltipContent className="max-w-64" side="top">
                      {agent.description}
                    </TooltipContent>
                  </Tooltip>
                ))}
              </div>
            </div>
          </section>

          <aside className="hidden space-y-3 lg:block">
            <div className="rounded-lg border border-border bg-card p-4">
              <div className="mb-3 flex items-center justify-between gap-2">
                <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                  Workspace memory
                </p>
                {viewer ? (
                  <div className="flex items-center rounded-md border border-border/70 bg-muted/30 p-0.5 text-[10px]">
                    <button
                      className={cn(
                        "cursor-pointer rounded px-1.5 py-0.5 font-medium transition-colors",
                        memoryTab === "chats"
                          ? "bg-background text-foreground shadow-xs"
                          : "text-muted-foreground hover:text-foreground",
                      )}
                      onClick={() => setMemoryTab("chats")}
                      type="button"
                    >
                      Chats
                    </button>
                    <button
                      className={cn(
                        "cursor-pointer rounded px-1.5 py-0.5 font-medium transition-colors",
                        memoryTab === "artifacts"
                          ? "bg-background text-foreground shadow-xs"
                          : "text-muted-foreground hover:text-foreground",
                      )}
                      onClick={() => setMemoryTab("artifacts")}
                      type="button"
                    >
                      Artifacts
                    </button>
                  </div>
                ) : null}
              </div>
              {!viewer ? (
                <div className="space-y-2.5">
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    Sign in to access your recent workspaces and saved templates.
                  </p>
                  <button
                    className="cursor-pointer rounded-md border border-border bg-background px-2.5 py-1.5 text-xs font-medium transition-colors hover:bg-muted"
                    onClick={() => requestSignIn()}
                    type="button"
                  >
                    Sign in
                  </button>
                </div>
              ) : memoryTab === "artifacts" ? (
                artifactsLoading ? (
                  <div className="space-y-2">
                    <div className="h-8 animate-pulse rounded bg-muted/50" />
                    <div className="h-8 animate-pulse rounded bg-muted/50" />
                    <div className="h-8 animate-pulse rounded bg-muted/50" />
                  </div>
                ) : recentArtifacts.length === 0 ? (
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    No canvas artifacts yet. Open a chat and create a Doc, Sheet, Slides, or Browser artifact.
                  </p>
                ) : (
                  <div>
                    {recentArtifacts.map((artifact) => {
                      const relativeTime = formatRelativeMemoryTime(artifact.updatedAt);
                      return (
                        <Link
                          className="flex w-full items-center gap-2 border-b border-border/60 py-2 text-left text-xs text-foreground/85 transition-colors last:border-0 hover:text-foreground"
                          href={
                            artifact.chatId
                              ? `/chat/${artifact.chatId}?artifact=${encodeURIComponent(artifact.id)}`
                              : `/library?path=${encodeURIComponent(
                                  joinVfsPath(artifact.folderPath, artifact.fileName),
                                )}`
                          }
                          key={artifact.id}
                          onClick={() => {
                            if (artifact.chatId) {
                              setActiveChatId(artifact.chatId);
                            }
                          }}
                        >
                          <Badge
                            className="shrink-0 px-1.5 py-0 text-[9px]"
                            variant="secondary"
                          >
                            {ARTIFACT_KIND_LABELS[artifact.kind]}
                          </Badge>
                          <span className="min-w-0 flex-1 truncate">
                            {artifact.title}
                          </span>
                          {relativeTime ? (
                            <span className="shrink-0 text-[10px] text-muted-foreground">
                              {relativeTime}
                            </span>
                          ) : null}
                        </Link>
                      );
                    })}
                  </div>
                )
              ) : isLoadingChats ? (
                <div className="space-y-2">
                  <div className="h-8 animate-pulse rounded bg-muted/50" />
                  <div className="h-8 animate-pulse rounded bg-muted/50" />
                  <div className="h-8 animate-pulse rounded bg-muted/50" />
                </div>
              ) : recentChats.length === 0 ? (
                <p className="text-xs leading-relaxed text-muted-foreground">
                  No workspaces yet. Send a message below to create one.
                </p>
              ) : (
                <>
                  <div>
                    {recentChats.map((chat) => {
                      const relativeTime = formatRelativeMemoryTime(chat.updatedAt);
                      return (
                        <Link
                          className="flex w-full items-center gap-2 border-b border-border/60 py-2 text-left text-xs text-foreground/85 transition-colors last:border-0 hover:text-foreground"
                          href={`/chat/${chat.id}`}
                          key={chat.id}
                          onClick={() => setActiveChatId(chat.id)}
                        >
                          {chat.status === "generating" ? (
                            <Loader2Icon className="size-3 shrink-0 animate-spin text-muted-foreground" />
                          ) : (
                            <Link2Icon className="size-3 shrink-0 text-muted-foreground" />
                          )}
                          <span className="min-w-0 flex-1 truncate">{chat.title}</span>
                          {relativeTime ? (
                            <span className="shrink-0 text-[10px] text-muted-foreground">
                              {relativeTime}
                            </span>
                          ) : null}
                          <ChevronDownIcon className="size-3 shrink-0 -rotate-90 text-muted-foreground" />
                        </Link>
                      );
                    })}
                  </div>
                  <button
                    className="mt-2 flex cursor-pointer items-center gap-1 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
                    onClick={openSidebar}
                    type="button"
                  >
                    View all <ArrowUpRightIcon className="size-3" />
                  </button>
                </>
              )}
            </div>

            <div className="rounded-lg border border-border bg-card p-4">
              <div className="mb-3 flex items-center justify-between gap-2">
                <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                  Templates
                </p>
                <Link
                  className="flex items-center gap-1 text-[11px] font-medium text-muted-foreground transition-colors hover:text-foreground"
                  href="/templates"
                >
                  Studio <ArrowUpRightIcon className="size-3" />
                </Link>
              </div>
              {viewer && templatesLoading ? (
                <div className="space-y-2">
                  <div className="h-8 animate-pulse rounded bg-muted/50" />
                  <div className="h-8 animate-pulse rounded bg-muted/50" />
                </div>
              ) : viewer && publishedTemplates.length > 0 ? (
                <div className="space-y-1">
                  {publishedTemplates.slice(0, 3).map((template) => (
                    <button
                      className="flex w-full cursor-pointer items-center gap-2 border-b border-border/60 py-2 text-left text-xs text-foreground/85 transition-colors last:border-0 hover:text-foreground"
                      key={template.id}
                      onClick={() => handleLaunchTemplate(template)}
                      type="button"
                    >
                      <LayoutTemplateIcon className="size-3 shrink-0 text-muted-foreground" />
                      <span className="min-w-0 flex-1 truncate">{template.name}</span>
                      <ChevronDownIcon className="size-3 shrink-0 -rotate-90 text-muted-foreground" />
                    </button>
                  ))}
                  <button
                    className="mt-2 flex cursor-pointer items-center gap-1 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50"
                    disabled={!canUseTemplates}
                    onClick={() => composerRef.current?.openTemplates()}
                    type="button"
                  >
                    Browse all (/) <ArrowUpRightIcon className="size-3" />
                  </button>
                </div>
              ) : (
                <div className="space-y-2.5">
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    Reusable prompts with variables, tool steps, and live preview.
                  </p>
                  <div className="flex items-center gap-2">
                    <Link
                      className="rounded-md border border-border bg-background px-2.5 py-1.5 text-xs font-medium transition-colors hover:bg-muted"
                      href="/templates"
                    >
                      Open Studio
                    </Link>
                    {canUseTemplates ? (
                      <button
                        className="cursor-pointer text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
                        onClick={() => composerRef.current?.openTemplates()}
                        type="button"
                      >
                        Browse (/)
                      </button>
                    ) : null}
                  </div>
                </div>
              )}
            </div>
          </aside>
        </main>

        <div className="mx-auto w-full max-w-3xl shrink-0">
          <ChatComposer
            attachments={attachments}
            autoFocus
            blobUserId={viewer?.id ?? null}
            composerRef={composerRef}
            disabled={!setupReady}
            disabledReason={composerDisabledReason}
            enableAttachments={canUseTemplates}
            enableTemplates={canUseTemplates}
            enabledConnections={enabledConnectionNames}
            footerStart={<ComposerFooterControls setupStatus={setupStatus} />}
            isBusy={IDLE_CONTROLLER_STATUS.isBusy}
            isPreparing={submitting}
            onAttachmentsChange={setAttachments}
            onChange={setDraft}
            onStop={() => {}}
            onSubmit={handleSubmit}
            onTemplateSubmit={handleSubmit}
            placeholder="Describe an objective, decision, or work product..."
            requestedTemplate={requestedTemplate}
            templateContext={templateContext}
            value={draft}
            workspaceId={activeWorkspaceId}
          />
        </div>
        <TemplateFooterLinks />
      </div>
    </div>
  );
}

function CanvasPrompt({
  active,
  icon,
  onClick,
  text,
  title,
}: {
  readonly active: boolean;
  readonly icon: React.ReactNode;
  readonly onClick: () => void;
  readonly text: string;
  readonly title: string;
}) {
  return (
    <button
      aria-pressed={active}
      className={cn(
        "group cursor-pointer rounded-md border p-3 text-left transition-colors",
        active
          ? "border-foreground/45 bg-muted/55"
          : "border-border/80 hover:border-foreground/30 hover:bg-muted/40",
      )}
      onClick={onClick}
      type="button"
    >
      <span
        className={cn(
          "mb-3 flex size-7 items-center justify-center rounded-md transition-colors",
          active
            ? "bg-foreground text-background"
            : "bg-muted text-muted-foreground group-hover:text-foreground",
        )}
      >
        {icon}
      </span>
      <p className="text-xs font-semibold">{title}</p>
      <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">{text}</p>
    </button>
  );
}

function WorkspaceZone({
  icon,
  label,
  onClick,
  value,
}: {
  readonly icon: React.ReactNode;
  readonly label: string;
  readonly onClick: () => void;
  readonly value: string;
}) {
  return (
    <button
      className="flex cursor-pointer gap-2 rounded-md bg-muted/45 p-3 text-left transition-colors hover:bg-muted/75"
      onClick={onClick}
      type="button"
    >
      <span className="mt-0.5 shrink-0 text-muted-foreground">{icon}</span>
      <div className="min-w-0">
        <p className="text-[11px] font-semibold">{label}</p>
        <p className="mt-1 text-[11px] text-muted-foreground">{value}</p>
      </div>
    </button>
  );
}

function getHomeComposerDisabledReason({
  setupStatus,
  submitting,
}: {
  readonly setupStatus: SetupStatus;
  readonly submitting: boolean;
}) {
  if (!setupStatus.databaseConfigured) return "Connect Neon Postgres before chatting.";
  if (!setupStatus.databaseSchemaReady) {
    return "Run database migrations: vercel env run -e production -- pnpm db:migrate.";
  }
  if (!setupStatus.authReady) {
    const missing = setupStatus.missing.length
      ? ` Missing: ${setupStatus.missing.join(", ")}.`
      : "";
    return `Finish auth setup before chatting.${missing}`;
  }
  if (!setupStatus.rateLimitReady) return "Provision Upstash Redis before chatting.";
  if (submitting) return "Preparing chat.";
  return undefined;
}
