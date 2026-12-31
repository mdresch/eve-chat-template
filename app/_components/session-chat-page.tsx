"use client";

import { PanelRightIcon, SparklesIcon, XIcon } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import {
  checkpointArtifactAction,
  createArtifactAction,
  deleteArtifactAction,
  renameArtifactAction,
  restoreArtifactVersionAction,
  saveWorkingArtifactAction,
} from "@/app/actions/artifacts";
import { createChatAction } from "@/app/actions/chat";
import {
  AgentChatSession,
  ComposerFooterControls,
  ErrorToast,
  type AgentChatController,
  type AgentChatControllerStatus,
} from "@/app/_components/agent-chat";
import {
  CHAT_ROUTE_SYNC_EVENT,
  type ChatRouteSyncDetail,
} from "@/app/_components/agent-chat-events";
import { useChatShell } from "@/app/_components/chat-shell-context";
import { CanvasHost, type CanvasSaveState } from "@/components/canvas/canvas-host";
import {
  CANVAS_KIND_REGISTRY,
  type CanvasCrossArtifactAction,
} from "@/components/canvas/registry";
import { CopyMoveDialog } from "@/components/library/copy-move-dialog";
import { LibraryPickerDialog } from "@/components/library/library-picker-dialog";
import { ChatComposer, type ChatComposerHandle } from "@/components/chat/composer";
import { PromptQueueBadge } from "@/components/chat/prompt-queue-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  EVE_COMMAND_ACTION_EVENT,
  type CommandActionDetail,
} from "@/components/workspace/command-palette";
import {
  EMPTY_CANVAS_LAYOUT_STATE,
  getCanvasLayoutStorageKey,
  parseCanvasLayoutState,
  reconcileCanvasLayoutState,
  serializeCanvasLayoutState,
  type CanvasSplitMode,
} from "@/lib/canvas/layout-state";
import {
  appendBrowserClipToDocument,
  buildBrowserClipMarkdown,
  buildDocumentFromSlidesContent,
  buildMediaItemFromBrowserContent,
  buildSlideFromBrowserContent,
  formatSelectionChipLabel,
} from "@/lib/canvas/artifact-diff";
import { deriveDocumentTitleFromMarkdown } from "@/lib/canvas/document-markdown";
import {
  extractMarkdownTableToSheet,
  hasMarkdownTable,
} from "@/lib/canvas/markdown-table";
import {
  applyMediaPatches,
  buildMediaCitationMarkdown,
  isSafeMediaSrc,
} from "@/lib/canvas/media-schema";
import {
  type CanvasClientContextPayload,
  type CanvasSelectionContext,
  type DocumentCanvasContent,
  type MediaCanvasContent,
  type SlidesCanvasContent,
  type WorkspaceArtifactContent,
  type WorkspaceArtifactKind,
  type WorkspaceArtifactWithVersionsDto,
} from "@/lib/canvas/types";
import type { ComposerAttachment } from "@/lib/chat/attachments";
import {
  canDispatchQueuedPrompt,
  dequeuePrompt,
  enqueuePrompt,
  getPromptQueueStatusLabel,
  removeQueuedPrompt,
  requeuePromptAtFront,
  type QueuedPrompt,
} from "@/lib/chat/prompt-queue";
import {
  clearPendingChatMessage,
  isProvisionalChatId,
  readPendingChatEntry,
  writePendingChatMessage,
} from "@/lib/chat/provisional-chat";
import { buildTemplateContext } from "@/lib/templates/context";
import type { TemplateExecutionMetadata } from "@/lib/templates/execution";
import type { ActiveChat, SetupStatus } from "@/lib/chat/types";
import { cn } from "@/lib/utils";

const CANVAS_WIDTH_STORAGE_KEY = "eve-canvas-width-pct";
const DEFAULT_CANVAS_WIDTH_PCT = 50;
const MIN_CANVAS_WIDTH_PCT = 35;
const MAX_CANVAS_WIDTH_PCT = 65;
const AUTOSAVE_DEBOUNCE_MS = 800;

const IDLE_CONTROLLER_STATUS: AgentChatControllerStatus = {
  isBusy: false,
  isDisabled: false,
  isEmpty: true,
  isFinalizing: false,
  isWaitingForInput: false,
};

function clampCanvasWidth(pct: number): number {
  if (!Number.isFinite(pct)) return DEFAULT_CANVAS_WIDTH_PCT;
  return Math.min(MAX_CANVAS_WIDTH_PCT, Math.max(MIN_CANVAS_WIDTH_PCT, pct));
}

function ArtifactQuerySync({
  onArtifactParam,
  onSplitParam,
}: {
  readonly onArtifactParam: (artifactId: string) => void;
  readonly onSplitParam: (artifactId: string) => void;
}) {
  const searchParams = useSearchParams();
  const artifactParam = searchParams.get("artifact")?.trim() ?? "";
  const splitParam = searchParams.get("split")?.trim() ?? "";

  useEffect(() => {
    if (artifactParam) {
      onArtifactParam(artifactParam);
    }
  }, [artifactParam, onArtifactParam]);

  useEffect(() => {
    if (splitParam) {
      onSplitParam(splitParam);
    }
  }, [onSplitParam, splitParam]);

  return null;
}

export function SessionChatPage({
  chatId,
  children,
}: {
  readonly chatId: string;
  readonly children: ReactNode;
}) {
  const {
    activeWorkspaceId,
    collapseDesktopSidebar,
    enabledConnections,
    setActiveChatId,
    setupStatus,
    touchChat,
    viewer,
  } = useChatShell();
  const [activeChat, setActiveChat] = useState<ActiveChat | null>(null);
  const [draft, setDraft] = useState("");
  const [attachments, setAttachments] = useState<ComposerAttachment[]>([]);
  const [controllerReady, setControllerReady] = useState(false);
  const [controllerStatus, setControllerStatus] = useState(IDLE_CONTROLLER_STATUS);
  const [pendingUserMessage, setPendingUserMessage] = useState<string | null>(null);
  const [pendingTemplateMeta, setPendingTemplateMeta] = useState<
    TemplateExecutionMetadata | undefined
  >(undefined);
  const [pendingAttachments, setPendingAttachments] = useState<
    readonly ComposerAttachment[] | undefined
  >(undefined);
  const [promptQueue, setPromptQueue] = useState<QueuedPrompt[]>([]);
  const [queuePausedReason, setQueuePausedReason] = useState<string | null>(null);
  const [isDispatchingQueue, setIsDispatchingQueue] = useState(false);
  const [clientError, setClientError] = useState<string | null>(null);
  const [dismissedError, setDismissedError] = useState<string | null>(null);

  // Canvas state
  const [artifacts, setArtifacts] = useState<WorkspaceArtifactWithVersionsDto[]>([]);
  const [canvasOpen, setCanvasOpen] = useState(false);
  const [canvasExpanded, setCanvasExpanded] = useState(false);
  const [activeArtifactId, setActiveArtifactId] = useState<string | null>(null);
  const [openTabIds, setOpenTabIds] = useState<string[]>([]);
  const [secondaryArtifactId, setSecondaryArtifactId] = useState<string | null>(null);
  const [splitMode, setSplitMode] = useState<CanvasSplitMode>("single");
  const [compareTriggerNonce, setCompareTriggerNonce] = useState(0);
  const [mobilePane, setMobilePane] = useState<"chat" | "canvas">("chat");
  const [canvasWidthPct, setCanvasWidthPct] = useState(DEFAULT_CANVAS_WIDTH_PCT);
  const [canvasSaveState, setCanvasSaveState] = useState<CanvasSaveState>("idle");
  const [canvasSelection, setCanvasSelection] = useState<
    CanvasSelectionContext | undefined
  >(undefined);
  const [deepLinkArtifactId, setDeepLinkArtifactId] = useState<string | null>(null);
  const [deepLinkSplitId, setDeepLinkSplitId] = useState<string | null>(null);
  const handledDeepLinkRef = useRef<string | null>(null);
  const handledSplitLinkRef = useRef<string | null>(null);
  const layoutScopeId = activeWorkspaceId || chatId;
  const [libraryPickerOpen, setLibraryPickerOpen] = useState(false);
  const [copyMoveTarget, setCopyMoveTarget] = useState<{
    readonly artifact: {
      readonly id: string;
      readonly title: string;
      readonly folderPath: string;
      readonly fileName: string;
    };
    readonly mode: "copy" | "move";
  } | null>(null);
  const [libraryFolderPaths, setLibraryFolderPaths] = useState<string[]>([]);

  const controllerRef = useRef<AgentChatController | null>(null);
  const composerRef = useRef<ChatComposerHandle>(null);
  const splitContainerRef = useRef<HTMLDivElement>(null);
  const autosaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingSaveRef = useRef<{
    artifactId: string;
    content: WorkspaceArtifactContent;
    summary?: string;
  } | null>(null);
  const currentChatIdRef = useRef(chatId);
  const pendingConsumedRef = useRef(false);
  const isDispatchingRef = useRef(false);
  const provisionalCreateStartedRef = useRef(new Set<string>());
  const settledPendingMessagesRef = useRef(new Set<string>());
  const isProvisionalChat = isProvisionalChatId(chatId);
  const viewerId = viewer?.id ?? null;
  const router = useRouter();
  const toastError = clientError && dismissedError !== clientError ? clientError : null;
  const isLoadingChat = !activeChat;

  useEffect(() => {
    currentChatIdRef.current = chatId;
  }, [chatId]);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(CANVAS_WIDTH_STORAGE_KEY);
      if (saved) {
        setCanvasWidthPct(clampCanvasWidth(Number(saved)));
      }
    } catch {}
  }, []);

  useEffect(() => {
    controllerRef.current = null;
    setControllerReady(false);
    setControllerStatus(IDLE_CONTROLLER_STATUS);
    setActiveChat(null);
    setDraft("");
    setAttachments([]);
    setPendingUserMessage(null);
    setPendingTemplateMeta(undefined);
    setPendingAttachments(undefined);
    setPromptQueue([]);
    setQueuePausedReason(null);
    setIsDispatchingQueue(false);
    setArtifacts([]);
    setActiveArtifactId(null);
    setOpenTabIds([]);
    setSecondaryArtifactId(null);
    setSplitMode("single");
    setCanvasOpen(false);
    setCanvasExpanded(false);
    setMobilePane("chat");
    setCanvasSaveState("idle");
    setCanvasSelection(undefined);
    setDeepLinkArtifactId(null);
    setDeepLinkSplitId(null);
    handledDeepLinkRef.current = null;
    handledSplitLinkRef.current = null;
    pendingSaveRef.current = null;
    if (autosaveTimerRef.current) {
      clearTimeout(autosaveTimerRef.current);
      autosaveTimerRef.current = null;
    }
    pendingConsumedRef.current = false;
    isDispatchingRef.current = false;
    settledPendingMessagesRef.current = new Set();
  }, [chatId]);

  const fetchArtifacts = useCallback(
    async (options?: { readonly openArtifactId?: string; readonly signal?: AbortSignal }) => {
      if (!viewerId || !setupStatus.appReady || isProvisionalChat) {
        return;
      }
      try {
        const response = await fetch(
          `/api/chats/${encodeURIComponent(chatId)}/artifacts`,
          { signal: options?.signal },
        );
        if (!response.ok) {
          return;
        }
        const data = (await response.json()) as {
          readonly artifacts?: WorkspaceArtifactWithVersionsDto[];
        };
        const list = data.artifacts ?? [];
        setArtifacts(list);
        if (options?.openArtifactId) {
          setActiveArtifactId(options.openArtifactId);
          setCanvasOpen(true);
          setMobilePane("canvas");
          if (
            typeof window !== "undefined" &&
            window.innerWidth >= 1024 &&
            window.innerWidth < 1280
          ) {
            collapseDesktopSidebar();
          }
        } else {
          setActiveArtifactId((current) =>
            current && list.some((item) => item.id === current)
              ? current
              : (list[0]?.id ?? null),
          );
        }
      } catch {
        // Ignore transient network errors when fetching optional artifacts.
      }
    },
    [chatId, collapseDesktopSidebar, isProvisionalChat, setupStatus.appReady, viewerId],
  );

  useEffect(() => {
    if (!viewerId || !setupStatus.appReady || isProvisionalChat) {
      return;
    }
    const abortController = new AbortController();
    void fetchArtifacts({ signal: abortController.signal });
    return () => abortController.abort();
  }, [fetchArtifacts, isProvisionalChat, setupStatus.appReady, viewerId]);

  useEffect(() => {
    if (
      !deepLinkArtifactId ||
      handledDeepLinkRef.current === deepLinkArtifactId ||
      artifacts.length === 0
    ) {
      return;
    }
    const target = artifacts.find((item) => item.id === deepLinkArtifactId);
    if (!target) {
      return;
    }
    handledDeepLinkRef.current = deepLinkArtifactId;
    setActiveArtifactId(target.id);
    setCanvasOpen(true);
    setMobilePane("canvas");
    if (
      typeof window !== "undefined" &&
      window.innerWidth >= 1024 &&
      window.innerWidth < 1280
    ) {
      collapseDesktopSidebar();
    }
  }, [artifacts, collapseDesktopSidebar, deepLinkArtifactId]);

  useEffect(() => {
    const restoredPendingEntry = readPendingChatEntry(chatId);

    if (restoredPendingEntry) {
      setPendingUserMessage((current) => current ?? restoredPendingEntry.pendingUserMessage);
      setPendingTemplateMeta((current) => current ?? restoredPendingEntry.templateMeta);
      setPendingAttachments((current) => current ?? restoredPendingEntry.attachments);
      setClientError(null);
    }
  }, [chatId]);

  useEffect(() => {
    if (!isProvisionalChat || !viewer || !setupStatus.appReady) {
      return;
    }

    const pendingEntry = readPendingChatEntry(chatId);

    if (!pendingEntry) {
      setClientError("Message could not be restored. Start a new chat.");
      return;
    }

    const {
      pendingUserMessage: pendingMessage,
      templateMeta,
      attachments: entryAttachments,
    } = pendingEntry;

    setPendingUserMessage((current) => current ?? pendingMessage);
    setPendingTemplateMeta((current) => current ?? templateMeta);
    setPendingAttachments((current) => current ?? entryAttachments);

    if (provisionalCreateStartedRef.current.has(chatId)) {
      return;
    }

    provisionalCreateStartedRef.current.add(chatId);
    setClientError(null);

    void (async () => {
      try {
        const created = await createChatAction({ pendingUserMessage: pendingMessage });

        if (currentChatIdRef.current !== chatId) {
          return;
        }

        writePendingChatMessage(
          created.id,
          pendingMessage,
          templateMeta,
          entryAttachments,
        );
        clearPendingChatMessage(chatId);
        touchChat({ ...created, status: "generating" });
        setActiveChatId(created.id);
        router.replace(`/chat/${created.id}`, { scroll: false });
      } catch (error) {
        if (currentChatIdRef.current !== chatId) {
          return;
        }

        clearPendingChatMessage(chatId);
        setPendingUserMessage(null);
        setPendingTemplateMeta(undefined);

        try {
          window.sessionStorage.setItem("eve-chat-draft", pendingMessage);
        } catch {}

        setClientError(error instanceof Error ? error.message : "Failed to start chat.");
        router.replace("/", { scroll: false });
      }
    })();
  }, [
    chatId,
    isProvisionalChat,
    router,
    setActiveChatId,
    setupStatus.appReady,
    touchChat,
    viewer,
  ]);

  useEffect(() => {
    setActiveChatId(chatId);

    return () => {
      setActiveChatId(null);
    };
  }, [chatId, setActiveChatId]);

  useEffect(() => {
    const applyRouteSync = (detail: ChatRouteSyncDetail) => {
      if (detail.chatId !== chatId) {
        return;
      }
      setActiveChat((current) => {
        if (!detail.activeChat && current?.id === chatId) {
          return current;
        }

        return detail.activeChat;
      });
      setPendingUserMessage((current) => {
        if (detail.activeChat) {
          return getRestorablePendingUserMessage(
            detail.activeChat.pendingUserMessage,
            settledPendingMessagesRef.current,
          );
        }

        return current;
      });
    };
    const target = window as Window & {
      __eveChatRouteSync?: ChatRouteSyncDetail;
    };
    const handleRouteSync = (event: Event) => {
      applyRouteSync((event as CustomEvent<ChatRouteSyncDetail>).detail);
    };

    window.addEventListener(CHAT_ROUTE_SYNC_EVENT, handleRouteSync);
    if (target.__eveChatRouteSync) {
      applyRouteSync(target.__eveChatRouteSync);
    }

    return () => {
      window.removeEventListener(CHAT_ROUTE_SYNC_EVENT, handleRouteSync);
    };
  }, [chatId]);

  useEffect(() => {
    if (!viewerId || !setupStatus.appReady || isProvisionalChat) {
      return;
    }

    const abortController = new AbortController();
    let cancelled = false;

    void (async () => {
      try {
        const response = await fetch(`/api/chats/${encodeURIComponent(chatId)}`, {
          signal: abortController.signal,
        });

        if (cancelled) {
          return;
        }

        if (!response.ok) {
          setClientError(
            response.status === 404
              ? "Chat not found."
              : "Failed to load chat history.",
          );
          return;
        }

        const data = (await response.json()) as { readonly chat: ActiveChat | null };

        if (cancelled) {
          return;
        }

        setActiveChat(data.chat);
        const nextPendingUserMessage = getRestorablePendingUserMessage(
          data.chat?.pendingUserMessage ?? null,
          settledPendingMessagesRef.current,
        );

        setPendingUserMessage(nextPendingUserMessage);

        if (!nextPendingUserMessage) {
          clearPendingChatMessage(chatId);
        }
        setClientError(null);
      } catch (error) {
        if (!cancelled && !abortController.signal.aborted) {
          setClientError(
            error instanceof Error ? error.message : "Failed to load chat history.",
          );
        }
      }
    })();

    return () => {
      cancelled = true;
      abortController.abort();
    };
  }, [chatId, isProvisionalChat, setupStatus.appReady, viewerId]);

  useEffect(() => {
    if (!viewer) {
      return;
    }

    const restoredDraft = window.sessionStorage.getItem("eve-chat-draft");

    if (restoredDraft) {
      setDraft(restoredDraft);
      window.sessionStorage.removeItem("eve-chat-draft");
    }
  }, [viewer]);

  useEffect(() => {
    if (
      pendingConsumedRef.current ||
      isLoadingChat ||
      !controllerReady ||
      controllerStatus.isBusy ||
      controllerStatus.isDisabled
    ) {
      return;
    }

    if (!pendingUserMessage) {
      return;
    }

    const controller = controllerRef.current;

    if (!controller) {
      return;
    }

    pendingConsumedRef.current = true;

    void controller.sendMessage(
      pendingUserMessage,
      {
        clearDraft: () => setDraft(""),
        restoreDraft: (value) => {
          setPendingUserMessage(null);
          setPendingTemplateMeta(undefined);
          setPendingAttachments(undefined);
          setDraft(value);
        },
      },
      pendingTemplateMeta || pendingAttachments?.length
        ? {
            ...(pendingTemplateMeta ? { templateMeta: pendingTemplateMeta } : {}),
            ...(pendingAttachments?.length
              ? { attachments: pendingAttachments }
              : {}),
          }
        : undefined,
    );
  }, [
    chatId,
    controllerReady,
    controllerStatus.isBusy,
    controllerStatus.isDisabled,
    isLoadingChat,
    pendingAttachments,
    pendingTemplateMeta,
    pendingUserMessage,
  ]);

  useEffect(() => {
    if (
      !canDispatchQueuedPrompt({
        queueLength: promptQueue.length,
        isDispatching: isDispatchingQueue || isDispatchingRef.current,
        isPaused: Boolean(queuePausedReason),
        isBusy: controllerStatus.isBusy,
        isFinalizing: Boolean(controllerStatus.isFinalizing),
        isDisabled: controllerStatus.isDisabled,
        isWaitingForInput: Boolean(controllerStatus.isWaitingForInput),
        hasPendingUserMessage: Boolean(pendingUserMessage),
        isLoadingChat,
        controllerReady,
      })
    ) {
      return;
    }

    const controller = controllerRef.current;
    if (!controller) {
      return;
    }

    const { next: nextItem, rest } = dequeuePrompt(promptQueue);
    if (!nextItem) {
      return;
    }

    setPromptQueue(rest);
    isDispatchingRef.current = true;
    setIsDispatchingQueue(true);

    void (async () => {
      try {
        await controller.sendMessage(
          nextItem.text,
          {
            clearDraft: () => {},
            restoreDraft: () => {
              setPromptQueue((prev) => requeuePromptAtFront(prev, nextItem));
              setQueuePausedReason("last send failed — retry when ready");
            },
          },
          nextItem.templateMeta || nextItem.attachments?.length
            ? {
                ...(nextItem.templateMeta
                  ? { templateMeta: nextItem.templateMeta }
                  : {}),
                ...(nextItem.attachments?.length
                  ? { attachments: nextItem.attachments }
                  : {}),
              }
            : undefined,
        );
      } finally {
        isDispatchingRef.current = false;
        setIsDispatchingQueue(false);
      }
    })();
  }, [
    controllerReady,
    controllerStatus.isBusy,
    controllerStatus.isDisabled,
    controllerStatus.isFinalizing,
    controllerStatus.isWaitingForInput,
    isDispatchingQueue,
    isLoadingChat,
    pendingUserMessage,
    promptQueue,
    queuePausedReason,
  ]);

  useEffect(() => {
    setDismissedError(null);
  }, [clientError]);

  const upsertArtifact = useCallback((updated: WorkspaceArtifactWithVersionsDto) => {
    setArtifacts((prev) => {
      const idx = prev.findIndex((item) => item.id === updated.id);
      if (idx === -1) return [...prev, updated];
      const next = [...prev];
      next[idx] = updated;
      return next;
    });
  }, []);

  const openCanvasPanel = useCallback(
    (artifactId?: string) => {
      setCanvasOpen(true);
      setMobilePane("canvas");
      if (artifactId) {
        setActiveArtifactId(artifactId);
      }
      if (
        typeof window !== "undefined" &&
        window.innerWidth >= 1024 &&
        window.innerWidth < 1280
      ) {
        collapseDesktopSidebar();
      }
    },
    [collapseDesktopSidebar],
  );

  const handleToggleCanvas = useCallback(() => {
    setCanvasOpen((prev) => {
      const next = !prev;
      if (next) {
        setMobilePane("canvas");
        if (
          typeof window !== "undefined" &&
          window.innerWidth >= 1024 &&
          window.innerWidth < 1280
        ) {
          collapseDesktopSidebar();
        }
      } else {
        setCanvasExpanded(false);
        setMobilePane("chat");
      }
      return next;
    });
  }, [collapseDesktopSidebar]);

  const handleCreateArtifact = useCallback(
    async (kind: WorkspaceArtifactKind) => {
      if (!viewer || isProvisionalChat) {
        setClientError("Send a message first before creating canvas artifacts.");
        return;
      }
      const reg = CANVAS_KIND_REGISTRY[kind];
      try {
        setCanvasSaveState("saving");
        const created = await createArtifactAction({
          chatId,
          kind,
          title: `Untitled ${reg.label}`,
          content: reg.createDefaultContent(`Untitled ${reg.label}`),
        });
        upsertArtifact(created);
        openCanvasPanel(created.id);
        setCanvasSaveState("saved");
      } catch (error) {
        setCanvasSaveState("error");
        setClientError(
          error instanceof Error ? error.message : "Failed to create artifact.",
        );
      }
    },
    [chatId, isProvisionalChat, openCanvasPanel, upsertArtifact, viewer],
  );

  const flushPendingArtifactSave = useCallback(async () => {
    if (autosaveTimerRef.current) {
      clearTimeout(autosaveTimerRef.current);
      autosaveTimerRef.current = null;
    }
    const payload = pendingSaveRef.current;
    if (!payload) return;
    pendingSaveRef.current = null;

    setCanvasSaveState("saving");
    try {
      const updated = await saveWorkingArtifactAction({
        artifactId: payload.artifactId,
        content: payload.content,
        summary: payload.summary,
      });
      upsertArtifact(updated);
      setCanvasSaveState("saved");
    } catch (error) {
      setCanvasSaveState("error");
      setClientError(
        error instanceof Error ? error.message : "Failed to save artifact.",
      );
    }
  }, [upsertArtifact]);

  const handleChangeArtifactContent = useCallback(
    (
      artifactId: string,
      nextContent: WorkspaceArtifactContent,
      summary?: string,
    ) => {
      // Optimistically update active version content in local state.
      setArtifacts((prev) =>
        prev.map((item) => {
          if (item.id !== artifactId) return item;
          const activeVer =
            item.versions.find((v) => v.id === item.activeVersionId) ??
            item.versions[0];
          if (!activeVer) return item;
          return {
            ...item,
            versions: item.versions.map((ver) =>
              ver.id === activeVer.id ? { ...ver, content: nextContent } : ver,
            ),
          };
        }),
      );

      pendingSaveRef.current = { artifactId, content: nextContent, summary };
      setCanvasSaveState("saving");
      if (autosaveTimerRef.current) {
        clearTimeout(autosaveTimerRef.current);
      }
      autosaveTimerRef.current = setTimeout(() => {
        void flushPendingArtifactSave();
      }, AUTOSAVE_DEBOUNCE_MS);
    },
    [flushPendingArtifactSave],
  );

  const handleCheckpointArtifact = useCallback(
    async (artifactId: string) => {
      await flushPendingArtifactSave();
      const target = artifacts.find((item) => item.id === artifactId);
      const activeVer = target
        ? target.versions.find((v) => v.id === target.activeVersionId) ??
          target.versions[0]
        : null;
      if (!target || !activeVer) return;

      setCanvasSaveState("saving");
      try {
        const updated = await checkpointArtifactAction({
          artifactId,
          content: activeVer.content,
          summary: "Manual checkpoint",
        });
        upsertArtifact(updated);
        setCanvasSaveState("saved");
      } catch (error) {
        setCanvasSaveState("error");
        setClientError(
          error instanceof Error ? error.message : "Failed to save checkpoint.",
        );
      }
    },
    [artifacts, flushPendingArtifactSave, upsertArtifact],
  );

  const handleRenameArtifact = useCallback(
    async (artifactId: string, title: string) => {
      try {
        const updated = await renameArtifactAction({ artifactId, title });
        upsertArtifact(updated);
      } catch (error) {
        setClientError(
          error instanceof Error ? error.message : "Failed to rename artifact.",
        );
      }
    },
    [upsertArtifact],
  );

  const handleRestoreVersion = useCallback(
    async (artifactId: string, versionId: string) => {
      try {
        const updated = await restoreArtifactVersionAction({
          artifactId,
          versionId,
        });
        upsertArtifact(updated);
        setCanvasSaveState("saved");
      } catch (error) {
        setClientError(
          error instanceof Error ? error.message : "Failed to restore version.",
        );
      }
    },
    [upsertArtifact],
  );

  const handleDeleteArtifact = useCallback(
    async (artifactId: string) => {
      try {
        await deleteArtifactAction(artifactId);
        setArtifacts((prev) => {
          const remaining = prev.filter((item) => item.id !== artifactId);
          setActiveArtifactId((current) =>
            current === artifactId ? (remaining[0]?.id ?? null) : current,
          );
          if (remaining.length === 0) {
            setCanvasOpen(false);
            setCanvasExpanded(false);
            setMobilePane("chat");
          }
          return remaining;
        });
      } catch (error) {
        setClientError(
          error instanceof Error ? error.message : "Failed to delete artifact.",
        );
      }
    },
    [],
  );

  const handleOpenArtifact = useCallback(
    (artifactId: string) => {
      if (artifacts.some((item) => item.id === artifactId)) {
        openCanvasPanel(artifactId);
      } else {
        void fetchArtifacts({ openArtifactId: artifactId });
      }
    },
    [artifacts, fetchArtifacts, openCanvasPanel],
  );

  const handleCanvasArtifactEvent = useCallback(
    (artifactId: string) => {
      void fetchArtifacts({ openArtifactId: artifactId });
    },
    [fetchArtifacts],
  );

  const handlePromoteToDocument = useCallback(
    async (markdown: string) => {
      if (!viewer || isProvisionalChat) {
        setClientError("Send a message first before opening content in canvas.");
        return;
      }
      const title = deriveDocumentTitleFromMarkdown(markdown, "Chat Note");
      try {
        setCanvasSaveState("saving");
        const created = await createArtifactAction({
          chatId,
          kind: "document",
          title,
          content: { kind: "document", markdown },
          summary: "Promoted from chat message",
        });
        upsertArtifact(created);
        openCanvasPanel(created.id);
        setCanvasSaveState("saved");
      } catch (error) {
        setCanvasSaveState("error");
        setClientError(
          error instanceof Error ? error.message : "Failed to open in canvas.",
        );
      }
    },
    [chatId, isProvisionalChat, openCanvasPanel, upsertArtifact, viewer],
  );

  const handlePromoteTableToSheet = useCallback(
    async (markdown: string) => {
      if (!viewer || isProvisionalChat) {
        return;
      }
      const extracted = extractMarkdownTableToSheet(markdown, "Table 1");
      if (!extracted) {
        setClientError("No Markdown table found in message.");
        return;
      }
      const title = deriveDocumentTitleFromMarkdown(markdown, "Extracted Table");
      try {
        setCanvasSaveState("saving");
        const created = await createArtifactAction({
          chatId,
          kind: "sheet",
          title,
          content: { kind: "sheet", sheets: [extracted] },
          summary: "Extracted table from chat message",
        });
        upsertArtifact(created);
        openCanvasPanel(created.id);
        setCanvasSaveState("saved");
      } catch (error) {
        setCanvasSaveState("error");
        setClientError(
          error instanceof Error ? error.message : "Failed to extract table.",
        );
      }
    },
    [chatId, isProvisionalChat, openCanvasPanel, upsertArtifact, viewer],
  );

  const handleOpenScreenshotInBrowser = useCallback(
    async ({ sandboxId, dataUrl }: { readonly sandboxId: string; readonly dataUrl: string }) => {
      if (!viewer || isProvisionalChat) {
        return;
      }
      try {
        setCanvasSaveState("saving");
        const created = await createArtifactAction({
          chatId,
          kind: "browser",
          title: `Guest Desktop (${sandboxId})`,
          content: {
            kind: "browser",
            mode: "snapshot",
            url: "",
            title: `Hyper-V ${sandboxId}`,
            history: [],
            historyIndex: -1,
            viewport: "desktop",
            sandboxId,
            snapshot: {
              capturedAt: new Date().toISOString(),
              screenshotDataUrl: dataUrl,
            },
          },
          summary: `Captured from Hyper-V ${sandboxId}`,
        });
        upsertArtifact(created);
        openCanvasPanel(created.id);
        setCanvasSaveState("saved");
      } catch (error) {
        setCanvasSaveState("error");
        setClientError(
          error instanceof Error ? error.message : "Failed to open screenshot in canvas.",
        );
      }
    },
    [chatId, isProvisionalChat, openCanvasPanel, upsertArtifact, viewer],
  );

  const handleOpenScreenshotInMedia = useCallback(
    async ({ sandboxId, dataUrl }: { readonly sandboxId: string; readonly dataUrl: string }) => {
      if (!viewer || isProvisionalChat) return;
      if (!isSafeMediaSrc(dataUrl)) {
        setClientError("Screenshot format or size is not allowed in Media canvas.");
        return;
      }
      const itemId = `mxc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const capturedAt = new Date().toISOString();
      const newItem = {
        id: itemId,
        mediaType: "image" as const,
        title: `${sandboxId} · ${new Date(capturedAt).toLocaleTimeString()}`,
        src: dataUrl,
        sandboxId,
        capturedAt,
      };
      try {
        setCanvasSaveState("saving");
        const existingMedia = artifacts.find((a) => a.kind === "media");
        if (existingMedia) {
          const activeVer =
            existingMedia.versions.find((v) => v.id === existingMedia.activeVersionId) ??
            existingMedia.versions[0];
          if (activeVer?.content.kind === "media") {
            const prevMedia = activeVer.content as MediaCanvasContent;
            const prevActiveId = prevMedia.activeItemId ?? prevMedia.items[0]?.id ?? null;
            const nextMedia = applyMediaPatches(prevMedia, [
              { op: "addItem", item: newItem },
              ...(prevActiveId
                ? [
                    { op: "setMode" as const, mode: "compare" as const },
                    {
                      op: "setComparePair" as const,
                      activeItemId: prevActiveId,
                      compareItemId: itemId,
                    },
                  ]
                : []),
            ]);
            const updated = await checkpointArtifactAction({
              artifactId: existingMedia.id,
              content: nextMedia,
              summary: `Added ${sandboxId} screenshot for comparison`,
            });
            upsertArtifact(updated);
            openCanvasPanel(updated.id);
            setCanvasSaveState("saved");
            return;
          }
        }
        const created = await createArtifactAction({
          chatId,
          kind: "media",
          title: `Hyper-V Captures (${sandboxId})`,
          content: {
            kind: "media",
            mode: "gallery",
            activeItemId: itemId,
            compareItemId: null,
            items: [newItem],
          },
          summary: `Captured from Hyper-V ${sandboxId}`,
        });
        upsertArtifact(created);
        openCanvasPanel(created.id);
        setCanvasSaveState("saved");
      } catch (error) {
        setCanvasSaveState("error");
        setClientError(
          error instanceof Error ? error.message : "Failed to add screenshot to Media.",
        );
      }
    },
    [artifacts, chatId, isProvisionalChat, openCanvasPanel, upsertArtifact, viewer],
  );

  const openCopyMoveDialog = useCallback(
    (artifact: WorkspaceArtifactWithVersionsDto, mode: "copy" | "move") => {
      setCopyMoveTarget({
        mode,
        artifact: {
          id: artifact.id,
          title: artifact.title,
          folderPath: artifact.folderPath ?? "/",
          fileName: artifact.fileName ?? "",
        },
      });
      void fetch("/api/library?recursive=true")
        .then((res) => (res.ok ? res.json() : null))
        .then((data: { readonly folders?: { readonly path: string }[] } | null) => {
          if (data?.folders) {
            setLibraryFolderPaths(data.folders.map((f) => f.path));
          }
        })
        .catch(() => {});
    },
    [],
  );

  const handleAskEve = useCallback((promptHint?: string) => {
    setMobilePane("chat");
    setCanvasExpanded(false);
    if (promptHint) {
      setDraft((current) => (current.trim().length > 0 ? current : promptHint));
    }
    window.requestAnimationFrame(() => {
      composerRef.current?.focus();
    });
  }, []);

  const handleCrossArtifactAction = useCallback(
    async (action: CanvasCrossArtifactAction) => {
      if (!viewer || isProvisionalChat) {
        setClientError("Send a message first before creating canvas artifacts.");
        return;
      }

      try {
        if (action.type === "pin_browser_snapshot") {
          setCanvasSaveState("saving");
          const updated = await checkpointArtifactAction({
            artifactId: action.artifactId,
            content: action.content,
            summary: action.summary,
          });
          upsertArtifact(updated);
          setCanvasSaveState("saved");
          return;
        }

        if (action.type === "browser_clip_to_document") {
          setCanvasSaveState("saving");
          const existingDoc = artifacts.find((a) => a.kind === "document");
          if (existingDoc) {
            const activeVer =
              existingDoc.versions.find((v) => v.id === existingDoc.activeVersionId) ??
              existingDoc.versions[0];
            if (activeVer?.content.kind === "document") {
              const nextDoc = appendBrowserClipToDocument(
                activeVer.content as DocumentCanvasContent,
                action.browser,
              );
              const updated = await checkpointArtifactAction({
                artifactId: existingDoc.id,
                content: nextDoc,
                summary: `Clipped ${action.browser.title || action.browser.url || "page"}`,
              });
              upsertArtifact(updated);
              openCanvasPanel(updated.id);
              setCanvasSaveState("saved");
              return;
            }
          }
          const clipMd = buildBrowserClipMarkdown(action.browser);
          const created = await createArtifactAction({
            chatId,
            kind: "document",
            title: action.browser.title?.trim() || "Web Clip",
            content: { kind: "document", markdown: `${clipMd}\n` },
            summary: "Clipped from browser canvas",
          });
          upsertArtifact(created);
          openCanvasPanel(created.id);
          setCanvasSaveState("saved");
          return;
        }

        if (action.type === "browser_extract_to_sheet") {
          const excerpt = action.browser.snapshot?.excerptMarkdown ?? "";
          if (excerpt && hasMarkdownTable(excerpt)) {
            const extracted = extractMarkdownTableToSheet(excerpt, "Extracted");
            if (extracted) {
              setCanvasSaveState("saving");
              const created = await createArtifactAction({
                chatId,
                kind: "sheet",
                title: `${action.browser.title?.trim() || action.artifactTitle} Data`,
                content: { kind: "sheet", sheets: [extracted] },
                summary: "Extracted table from browser snapshot",
              });
              upsertArtifact(created);
              openCanvasPanel(created.id);
              setCanvasSaveState("saved");
              return;
            }
          }
          handleAskEve(
            `Extract the structured data from "${action.browser.title || action.browser.url || action.artifactTitle}" into a new spreadsheet artifact using canvas_create_artifact with kind "sheet".`,
          );
          return;
        }

        if (action.type === "browser_add_to_slides") {
          setCanvasSaveState("saving");
          const newSlide = buildSlideFromBrowserContent(action.browser);
          const existingDeck = artifacts.find((a) => a.kind === "slides");
          if (existingDeck) {
            const activeVer =
              existingDeck.versions.find((v) => v.id === existingDeck.activeVersionId) ??
              existingDeck.versions[0];
            if (activeVer?.content.kind === "slides") {
              const prevSlides = activeVer.content as SlidesCanvasContent;
              const nextDeck: SlidesCanvasContent = {
                ...prevSlides,
                slides: [...prevSlides.slides, newSlide],
              };
              const updated = await checkpointArtifactAction({
                artifactId: existingDeck.id,
                content: nextDeck,
                summary: `Added slide from ${action.browser.title || "browser"}`,
              });
              upsertArtifact(updated);
              openCanvasPanel(updated.id);
              setCanvasSaveState("saved");
              return;
            }
          }
          const created = await createArtifactAction({
            chatId,
            kind: "slides",
            title: action.browser.title?.trim() || "Web Snapshot Deck",
            content: {
              kind: "slides",
              theme: { id: "clean-light" },
              slides: [newSlide],
            },
            summary: "Created from browser canvas",
          });
          upsertArtifact(created);
          openCanvasPanel(created.id);
          setCanvasSaveState("saved");
          return;
        }

        if (action.type === "browser_send_to_media") {
          const item = buildMediaItemFromBrowserContent(action.browser);
          if (!item) {
            setClientError("No safe screenshot available to send to Media.");
            return;
          }
          setCanvasSaveState("saving");
          const existingMedia = artifacts.find((a) => a.kind === "media");
          if (existingMedia) {
            const activeVer =
              existingMedia.versions.find((v) => v.id === existingMedia.activeVersionId) ??
              existingMedia.versions[0];
            if (activeVer?.content.kind === "media") {
              const prevMedia = activeVer.content as MediaCanvasContent;
              const nextMedia: MediaCanvasContent = {
                ...prevMedia,
                activeItemId: item.id,
                items: [...prevMedia.items, item],
              };
              const updated = await checkpointArtifactAction({
                artifactId: existingMedia.id,
                content: nextMedia,
                summary: `Added screenshot: ${item.title}`,
              });
              upsertArtifact(updated);
              openCanvasPanel(updated.id);
              setCanvasSaveState("saved");
              return;
            }
          }
          const created = await createArtifactAction({
            chatId,
            kind: "media",
            title: "Captured Screenshots",
            content: {
              kind: "media",
              mode: "gallery",
              activeItemId: item.id,
              compareItemId: null,
              items: [item],
            },
            summary: "Created from browser screenshot",
          });
          upsertArtifact(created);
          openCanvasPanel(created.id);
          setCanvasSaveState("saved");
          return;
        }

        if (action.type === "slides_to_document") {
          setCanvasSaveState("saving");
          const memo = buildDocumentFromSlidesContent(
            action.slides,
            action.deckTitle,
          );
          const created = await createArtifactAction({
            chatId,
            kind: "document",
            title: `${action.deckTitle} — Memo`,
            content: memo,
            summary: "Executive memo generated from slides",
          });
          upsertArtifact(created);
          openCanvasPanel(created.id);
          setCanvasSaveState("saved");
          return;
        }

        if (action.type === "document_to_board") {
          handleAskEve(
            `Turn the action items, risks, and milestones from the "${action.title}" document (artifactId: ${action.artifactId}) into a structured board artifact using canvas_create_artifact with kind "board".`,
          );
          return;
        }

        if (action.type === "board_to_document") {
          setCanvasSaveState("saving");
          const created = await createArtifactAction({
            chatId,
            kind: "document",
            title: action.title,
            content: { kind: "document", markdown: action.markdown },
            summary: "Exported register from board canvas",
          });
          upsertArtifact(created);
          openCanvasPanel(created.id);
          setCanvasSaveState("saved");
          return;
        }

        if (action.type === "media_clip_to_document") {
          setCanvasSaveState("saving");
          const citation = buildMediaCitationMarkdown(action.item, action.annotation);
          const existingDoc = artifacts.find((a) => a.kind === "document");
          if (existingDoc) {
            const activeVer =
              existingDoc.versions.find((v) => v.id === existingDoc.activeVersionId) ??
              existingDoc.versions[0];
            if (activeVer?.content.kind === "document") {
              const prevDoc = activeVer.content as DocumentCanvasContent;
              const base = prevDoc.markdown.trimEnd();
              const nextDoc: DocumentCanvasContent = {
                kind: "document",
                markdown: base ? `${base}\n\n---\n\n${citation}\n` : `${citation}\n`,
              };
              const updated = await checkpointArtifactAction({
                artifactId: existingDoc.id,
                content: nextDoc,
                summary: `Clipped media citation: ${action.item.title}`,
              });
              upsertArtifact(updated);
              openCanvasPanel(updated.id);
              setCanvasSaveState("saved");
              return;
            }
          }
          const created = await createArtifactAction({
            chatId,
            kind: "document",
            title: action.item.title,
            content: { kind: "document", markdown: `${citation}\n` },
            summary: "Clipped from media canvas",
          });
          upsertArtifact(created);
          openCanvasPanel(created.id);
          setCanvasSaveState("saved");
          return;
        }

        if (action.type === "media_add_to_slides") {
          if (!isSafeMediaSrc(action.item.src)) {
            setClientError("Media source is not safe to embed in slides.");
            return;
          }
          setCanvasSaveState("saving");
          const slideId = `slide-${Date.now()}`;
          const newSlide = {
            id: slideId,
            layout: "two-column" as const,
            title: action.item.title,
            ...(action.item.sandboxId ? { subtitle: action.item.sandboxId } : {}),
            blocks: [
              {
                id: `${slideId}-img`,
                type: "image" as const,
                src: action.item.src,
                alt: action.item.title,
              },
              ...(action.item.annotations && action.item.annotations.length > 0
                ? [
                    {
                      id: `${slideId}-notes`,
                      type: "bullets" as const,
                      items: action.item.annotations.map(
                        (a) => `${a.label}${a.note ? `: ${a.note}` : ""}`,
                      ),
                    },
                  ]
                : []),
            ],
            speakerNotes: action.item.caption ?? "",
          };
          const existingDeck = artifacts.find((a) => a.kind === "slides");
          if (existingDeck) {
            const activeVer =
              existingDeck.versions.find((v) => v.id === existingDeck.activeVersionId) ??
              existingDeck.versions[0];
            if (activeVer?.content.kind === "slides") {
              const prevSlides = activeVer.content as SlidesCanvasContent;
              const updated = await checkpointArtifactAction({
                artifactId: existingDeck.id,
                content: {
                  ...prevSlides,
                  slides: [...prevSlides.slides, newSlide],
                },
                summary: `Added slide from media: ${action.item.title}`,
              });
              upsertArtifact(updated);
              openCanvasPanel(updated.id);
              setCanvasSaveState("saved");
              return;
            }
          }
          const created = await createArtifactAction({
            chatId,
            kind: "slides",
            title: `${action.item.title} Deck`,
            content: {
              kind: "slides",
              theme: { id: "clean-light" },
              slides: [newSlide],
            },
            summary: "Created from media canvas",
          });
          upsertArtifact(created);
          openCanvasPanel(created.id);
          setCanvasSaveState("saved");
        }
      } catch (error) {
        setCanvasSaveState("error");
        setClientError(
          error instanceof Error
            ? error.message
            : "Cross-artifact action failed.",
        );
      }
    },
    [
      artifacts,
      chatId,
      handleAskEve,
      isProvisionalChat,
      openCanvasPanel,
      upsertArtifact,
      viewer,
    ],
  );

  const handleResizePointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      event.preventDefault();
      const container = splitContainerRef.current;
      if (!container) return;

      const onPointerMove = (moveEvent: PointerEvent) => {
        const rect = container.getBoundingClientRect();
        if (rect.width <= 0) return;
        const pct = ((rect.right - moveEvent.clientX) / rect.width) * 100;
        const clamped = clampCanvasWidth(pct);
        setCanvasWidthPct(clamped);
      };

      const onPointerUp = () => {
        window.removeEventListener("pointermove", onPointerMove);
        window.removeEventListener("pointerup", onPointerUp);
        setCanvasWidthPct((latest) => {
          try {
            window.localStorage.setItem(CANVAS_WIDTH_STORAGE_KEY, String(latest));
          } catch {}
          return latest;
        });
      };

      window.addEventListener("pointermove", onPointerMove);
      window.addEventListener("pointerup", onPointerUp);
    },
    [],
  );

  const handleControllerChange = useCallback(
    (controller: AgentChatController | null, status: AgentChatControllerStatus) => {
      controllerRef.current = controller;
      setControllerReady(Boolean(controller));
      setControllerStatus((current) =>
        current.isBusy === status.isBusy &&
        current.isDisabled === status.isDisabled &&
        current.isEmpty === status.isEmpty &&
        current.isFinalizing === status.isFinalizing &&
        current.isWaitingForInput === status.isWaitingForInput &&
        current.disabledReason === status.disabledReason
          ? current
          : status,
      );
    },
    [],
  );

  const handleRemoveQueueItem = useCallback((id: string) => {
    setPromptQueue((prev) => {
      const removedHead = prev[0]?.id === id;
      const next = removeQueuedPrompt(prev, id);
      if (removedHead || next.length === 0) {
        setQueuePausedReason(null);
      }
      return next;
    });
  }, []);

  const handleClearQueue = useCallback(() => {
    setPromptQueue([]);
    setQueuePausedReason(null);
  }, []);

  const handleResumeQueue = useCallback(() => {
    setQueuePausedReason(null);
  }, []);

  const handleComposerSubmit = useCallback(
    async (text: string, templateMeta?: TemplateExecutionMetadata) => {
      const trimmed = text.trim();
      if (!trimmed) {
        return;
      }

      if (isLoadingChat) {
        setClientError("Chat history is still loading.");
        return;
      }

      const readyAttachments = attachments.filter(
        (item) => item.parseStatus !== "uploading" && item.parseStatus !== "failed",
      );

      if (
        controllerStatus.isBusy ||
        controllerStatus.isFinalizing ||
        Boolean(pendingUserMessage) ||
        isDispatchingQueue ||
        isDispatchingRef.current ||
        promptQueue.length > 0
      ) {
        const queuedItem: QueuedPrompt = {
          id: crypto.randomUUID(),
          text: trimmed,
          ...(templateMeta ? { templateMeta } : {}),
          ...(readyAttachments.length > 0 ? { attachments: readyAttachments } : {}),
        };
        setPromptQueue((prev) => enqueuePrompt(prev, queuedItem));
        setDraft("");
        setAttachments([]);
        return;
      }

      setQueuePausedReason(null);

      const controller = controllerRef.current;

      if (!controller) {
        setClientError("Chat is still getting ready.");
        return;
      }

      await controller.sendMessage(
        trimmed,
        {
          clearDraft: () => {
            setDraft("");
            setAttachments([]);
          },
          restoreDraft: (value) => {
            setDraft(value);
            if (readyAttachments.length > 0) {
              setAttachments(readyAttachments);
            }
          },
        },
        templateMeta || readyAttachments.length > 0
          ? {
              ...(templateMeta ? { templateMeta } : {}),
              ...(readyAttachments.length > 0
                ? { attachments: readyAttachments }
                : {}),
            }
          : undefined,
      );
    },
    [
      attachments,
      controllerStatus.isBusy,
      controllerStatus.isFinalizing,
      isDispatchingQueue,
      isLoadingChat,
      pendingUserMessage,
      promptQueue.length,
    ],
  );

  const enabledConnectionList = useMemo(
    () =>
      Object.entries(enabledConnections)
        .filter(([, enabled]) => enabled)
        .map(([name]) => name),
    [enabledConnections],
  );

  const templateContext = useMemo(
    () =>
      buildTemplateContext({
        viewer,
        chat: activeChat ? { id: activeChat.id, title: activeChat.title } : { id: chatId },
        events: activeChat?.events,
        enabledConnections: enabledConnectionList,
      }),
    [activeChat, chatId, enabledConnectionList, viewer],
  );

  const activeArtifact = useMemo(
    () =>
      artifacts.find((item) => item.id === activeArtifactId) ?? artifacts[0] ?? null,
    [activeArtifactId, artifacts],
  );

  const canvasContext = useMemo<CanvasClientContextPayload | null>(() => {
    if (!canvasOpen && artifacts.length === 0) {
      return null;
    }
    const activeVer = activeArtifact
      ? activeArtifact.versions.find((v) => v.id === activeArtifact.activeVersionId) ??
        activeArtifact.versions[0]
      : null;

    return {
      chatId,
      ...(activeArtifact && activeVer
        ? {
            activeArtifact: {
              artifactId: activeArtifact.id,
              kind: activeArtifact.kind,
              title: activeArtifact.title,
              versionNumber: activeVer.versionNumber,
              ...(canvasSelection ? { selection: canvasSelection } : {}),
            },
          }
        : {}),
      artifacts: artifacts.map((item) => ({
        id: item.id,
        kind: item.kind,
        title: item.title,
      })),
    };
  }, [activeArtifact, artifacts, canvasOpen, canvasSelection, chatId]);

  const handleComposerStop = useCallback(() => {
    controllerRef.current?.stop();
  }, []);

  const handlePendingUserMessageSettled = useCallback(
    (message?: string) => {
      clearPendingChatMessage(chatId);

      if (message) {
        settledPendingMessagesRef.current.add(message);
      }

      setPendingUserMessage((current) =>
        !message || current === message ? null : current,
      );
      setPendingTemplateMeta(undefined);
    },
    [chatId],
  );

  const handleActiveChatUpdated = useCallback((nextActiveChat: ActiveChat) => {
    setActiveChat(nextActiveChat);
    setPendingUserMessage(
      getRestorablePendingUserMessage(
        nextActiveChat.pendingUserMessage,
        settledPendingMessagesRef.current,
      ),
    );
  }, []);

  const composerDisabled =
    !setupStatus.appReady ||
    isLoadingChat ||
    controllerStatus.isDisabled;
  const sessionInstanceKey = activeChat ? `${chatId}:loaded` : `${chatId}:loading`;
  const composerDisabledReason = getSessionComposerDisabledReason({
    controllerStatus,
    isLoadingChat,
    setupStatus,
  });
  const isQueuePaused = Boolean(
    queuePausedReason ||
      controllerStatus.isWaitingForInput ||
      (controllerStatus.isDisabled && controllerStatus.disabledReason),
  );
  const queueStatusLabel = getPromptQueueStatusLabel({
    isWaitingForInput: controllerStatus.isWaitingForInput,
    isDisabled: controllerStatus.isDisabled,
    disabledReason: controllerStatus.disabledReason,
    isFinalizing: controllerStatus.isFinalizing,
    isDispatching: isDispatchingQueue,
    pausedReason: queuePausedReason,
  });

  const canvasToggleButton = (
    <Button
      aria-label={canvasOpen ? "Hide canvas" : "Open canvas"}
      className="h-7 gap-1.5 px-2 text-xs text-muted-foreground hover:text-foreground"
      onClick={handleToggleCanvas}
      size="xs"
      type="button"
      variant={canvasOpen ? "secondary" : "ghost"}
    >
      <PanelRightIcon className="size-3.5" />
      <span className="hidden sm:inline">Canvas</span>
      {artifacts.length > 0 ? (
        <Badge className="px-1 py-0 text-[10px]" variant="outline">
          {artifacts.length}
        </Badge>
      ) : null}
    </Button>
  );

  // Restore persisted canvas layout per workspace/chat scope when artifacts load.
  useEffect(() => {
    if (artifacts.length === 0) return;
    const availableIds = artifacts.map((a) => a.id);
    let stored = EMPTY_CANVAS_LAYOUT_STATE;
    try {
      stored = parseCanvasLayoutState(
        window.localStorage.getItem(getCanvasLayoutStorageKey(layoutScopeId)),
      );
    } catch {}
    const next = reconcileCanvasLayoutState(
      {
        openTabIds:
          openTabIds.length > 0 ? openTabIds : stored.openTabIds.length > 0 ? stored.openTabIds : availableIds,
        primaryArtifactId: activeArtifactId ?? stored.primaryArtifactId,
        secondaryArtifactId: secondaryArtifactId ?? stored.secondaryArtifactId,
        splitMode: splitMode === "split-canvas" ? "split-canvas" : stored.splitMode,
      },
      availableIds,
    );
    if (next.openTabIds.join(",") !== openTabIds.join(",")) {
      setOpenTabIds([...next.openTabIds]);
    }
    if (next.secondaryArtifactId !== secondaryArtifactId) {
      setSecondaryArtifactId(next.secondaryArtifactId);
    }
    if (next.splitMode !== splitMode) {
      setSplitMode(next.splitMode);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [artifacts.length, layoutScopeId]);

  useEffect(() => {
    if (artifacts.length === 0) return;
    try {
      window.localStorage.setItem(
        getCanvasLayoutStorageKey(layoutScopeId),
        serializeCanvasLayoutState({
          openTabIds,
          primaryArtifactId: activeArtifactId,
          secondaryArtifactId,
          splitMode,
        }),
      );
    } catch {}
  }, [activeArtifactId, artifacts.length, layoutScopeId, openTabIds, secondaryArtifactId, splitMode]);

  useEffect(() => {
    if (
      !deepLinkSplitId ||
      handledSplitLinkRef.current === deepLinkSplitId ||
      artifacts.length < 2
    ) {
      return;
    }
    if (!artifacts.some((item) => item.id === deepLinkSplitId)) return;
    handledSplitLinkRef.current = deepLinkSplitId;
    setSecondaryArtifactId(deepLinkSplitId);
    setSplitMode("split-canvas");
    setOpenTabIds((prev) =>
      prev.includes(deepLinkSplitId) ? prev : [...prev, deepLinkSplitId],
    );
  }, [artifacts, deepLinkSplitId]);

  // Shallow URL-addressable active tab & split pane state (no server refetch).
  useEffect(() => {
    if (typeof window === "undefined" || isProvisionalChat) return;
    const url = new URL(window.location.href);
    if (canvasOpen && activeArtifactId) {
      url.searchParams.set("artifact", activeArtifactId);
    } else {
      url.searchParams.delete("artifact");
    }
    if (canvasOpen && splitMode === "split-canvas" && secondaryArtifactId) {
      url.searchParams.set("split", secondaryArtifactId);
    } else {
      url.searchParams.delete("split");
    }
    window.history.replaceState(null, "", url.toString());
  }, [activeArtifactId, canvasOpen, isProvisionalChat, secondaryArtifactId, splitMode]);

  // Global Cmd/Ctrl+K command palette actions for the active chat session.
  useEffect(() => {
    const onCommandAction = (event: Event) => {
      const detail = (event as CustomEvent<CommandActionDetail>).detail;
      if (!detail) return;
      switch (detail.type) {
        case "toggle-canvas":
          handleToggleCanvas();
          break;
        case "split-canvas": {
          const other = artifacts.find((a) => a.id !== activeArtifactId);
          if (other) {
            setCanvasOpen(true);
            setSecondaryArtifactId(other.id);
            setSplitMode("split-canvas");
            setOpenTabIds((prev) =>
              prev.includes(other.id) ? prev : [...prev, other.id],
            );
          }
          break;
        }
        case "compare-versions":
          setCanvasOpen(true);
          setCompareTriggerNonce((n) => n + 1);
          break;
        case "open-artifact":
          openCanvasPanel(detail.artifactId);
          setOpenTabIds((prev) =>
            prev.includes(detail.artifactId) ? prev : [...prev, detail.artifactId],
          );
          break;
        case "create-artifact":
          void handleCreateArtifact(detail.kind);
          break;
      }
    };
    window.addEventListener(EVE_COMMAND_ACTION_EVENT, onCommandAction);
    return () => window.removeEventListener(EVE_COMMAND_ACTION_EVENT, onCommandAction);
  });

  const handleAttachArtifactToChat = useCallback(
    (artifact: WorkspaceArtifactWithVersionsDto) => {
      const fullPath =
        artifact.folderPath && artifact.fileName
          ? `${artifact.folderPath.replace(/\/+$/, "")}/${artifact.fileName}`
          : undefined;
      setAttachments((prev) => {
        const key = `lib:${artifact.id}`;
        if (prev.some((item) => item.id === key)) return prev;
        return [
          ...prev,
          {
            id: key,
            source: "library",
            artifactId: artifact.id,
            title: artifact.title,
            mimeType: "application/vnd.eve-artifact",
            sizeBytes: 0,
            parseStatus: "ready",
            ...(fullPath ? { fullPath } : {}),
          },
        ];
      });
    },
    [],
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <Suspense fallback={null}>
        <ArtifactQuerySync
          onArtifactParam={setDeepLinkArtifactId}
          onSplitParam={setDeepLinkSplitId}
        />
      </Suspense>
      {toastError ? (
        <ErrorToast
          message={toastError}
          onDismiss={() => setDismissedError(toastError)}
        />
      ) : null}

      {/* Mobile Chat | Canvas switcher */}
      {canvasOpen ? (
        <div className="flex shrink-0 items-center justify-center gap-1 border-b border-border bg-muted/20 px-3 py-1.5 pt-14 lg:hidden">
          <button
            className={cn(
              "rounded-md px-3 py-1 text-xs font-medium transition-colors",
              mobilePane === "chat"
                ? "bg-background text-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground",
            )}
            onClick={() => setMobilePane("chat")}
            type="button"
          >
            Chat
          </button>
          <button
            className={cn(
              "rounded-md px-3 py-1 text-xs font-medium transition-colors",
              mobilePane === "canvas"
                ? "bg-background text-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground",
            )}
            onClick={() => setMobilePane("canvas")}
            type="button"
          >
            Canvas {artifacts.length > 0 ? `(${artifacts.length})` : ""}
          </button>
        </div>
      ) : null}

      <div
        className="flex min-h-0 flex-1 overflow-hidden"
        ref={splitContainerRef}
      >
        {/* Center: Chat pane */}
        <div
          className={cn(
            "flex min-h-0 min-w-0 flex-1 flex-col",
            canvasOpen && mobilePane === "canvas" && "hidden lg:flex",
            canvasOpen && canvasExpanded && "lg:hidden",
          )}
        >
          <AgentChatSession
            activeChat={activeChat}
            canvasContext={canvasContext}
            chatId={chatId}
            headerActions={canvasToggleButton}
            key={sessionInstanceKey}
            onActiveChatUpdated={handleActiveChatUpdated}
            onCanvasArtifactEvent={handleCanvasArtifactEvent}
            onControllerChange={handleControllerChange}
            onOpenArtifact={handleOpenArtifact}
            onOpenScreenshotInBrowser={handleOpenScreenshotInBrowser}
            onOpenScreenshotInMedia={handleOpenScreenshotInMedia}
            onPromoteTableToSheet={handlePromoteTableToSheet}
            onPromoteToDocument={handlePromoteToDocument}
            onPendingUserMessageSettled={handlePendingUserMessageSettled}
            pendingUserMessage={pendingUserMessage}
          />

          <div className="shrink-0 pb-4 sm:pb-6">
            <div className="mx-auto w-full max-w-2xl px-4 sm:px-6">
              {canvasOpen && activeArtifact && canvasSelection ? (
                <div className="mb-1.5 flex items-center gap-1.5">
                  <button
                    className="inline-flex max-w-full cursor-pointer items-center gap-1.5 rounded-full border border-border/80 bg-muted/60 px-2.5 py-0.5 text-[11px] font-medium text-foreground transition-colors hover:bg-muted"
                    onClick={() => openCanvasPanel(activeArtifact.id)}
                    type="button"
                  >
                    <SparklesIcon className="size-3 shrink-0 text-muted-foreground" />
                    <span className="truncate">
                      {formatSelectionChipLabel(
                        activeArtifact.kind,
                        activeArtifact.title,
                        canvasSelection,
                      )}
                    </span>
                  </button>
                  <button
                    aria-label="Clear canvas selection context"
                    className="cursor-pointer rounded-full p-0.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                    onClick={() => setCanvasSelection(undefined)}
                    type="button"
                  >
                    <XIcon className="size-3" />
                  </button>
                </div>
              ) : null}
              <PromptQueueBadge
                isPaused={isQueuePaused}
                onClearAll={handleClearQueue}
                onRemove={handleRemoveQueueItem}
                onResume={queuePausedReason ? handleResumeQueue : undefined}
                queue={promptQueue}
                statusLabel={queueStatusLabel}
              />
              <ChatComposer
                attachments={attachments}
                blobUserId={viewer?.id ?? null}
                chatId={isProvisionalChat ? null : chatId}
                composerRef={composerRef}
                disabled={composerDisabled}
                disabledReason={composerDisabledReason}
                enableAttachments={Boolean(
                  viewer && setupStatus.appReady && !isLoadingChat,
                )}
                enableTemplates={Boolean(
                  viewer && setupStatus.appReady && !isLoadingChat,
                )}
                enabledConnections={enabledConnectionList}
                footerStart={<ComposerFooterControls setupStatus={setupStatus} />}
                isBusy={
                  controllerStatus.isBusy || Boolean(controllerStatus.isFinalizing)
                }
                onAttachmentsChange={setAttachments}
                onChange={setDraft}
                onStop={handleComposerStop}
                onSubmit={handleComposerSubmit}
                onTemplateSubmit={handleComposerSubmit}
                placeholder="Ask anything..."
                templateContext={templateContext}
                value={draft}
                workspaceId={activeWorkspaceId}
              />
            </div>
          </div>
        </div>

        {/* Desktop resize handle */}
        {canvasOpen && !canvasExpanded ? (
          <div
            aria-label="Resize canvas pane"
            className="hidden w-1 shrink-0 cursor-col-resize bg-border/60 transition-colors hover:bg-foreground/30 lg:block"
            onPointerDown={handleResizePointerDown}
            role="separator"
          />
        ) : null}

        {/* Right: Display & Editor Canvas pane */}
        {canvasOpen ? (
          <section
            className={cn(
              "flex min-h-0 min-w-0 flex-1 flex-col border-border lg:flex-none lg:border-l lg:pt-10",
              !canvasExpanded && "lg:w-[var(--canvas-width)]",
              mobilePane === "chat" && "hidden lg:flex",
            )}
            style={
              canvasExpanded
                ? { width: "100%" }
                : ({ "--canvas-width": `${canvasWidthPct}%` } as CSSProperties)
            }
          >
            <div
              className={cn(
                "flex min-h-0 flex-1 flex-col",
                !canvasExpanded && "lg:w-full",
              )}
            >
              <CanvasHost
                activeArtifactId={activeArtifactId}
                artifacts={artifacts}
                compareTriggerNonce={compareTriggerNonce}
                expanded={canvasExpanded}
                onAskEve={handleAskEve}
                onAttachToChat={handleAttachArtifactToChat}
                onChangeContent={handleChangeArtifactContent}
                onCheckpoint={handleCheckpointArtifact}
                onClose={() => {
                  setCanvasOpen(false);
                  setCanvasExpanded(false);
                  setMobilePane("chat");
                }}
                onCloseSplit={() => {
                  setSplitMode("single");
                  setSecondaryArtifactId(null);
                }}
                onCloseTab={(id) => {
                  setOpenTabIds((prev) => {
                    const next = prev.filter((tabId) => tabId !== id);
                    if (activeArtifactId === id) {
                      setActiveArtifactId(next[0] ?? null);
                    }
                    if (secondaryArtifactId === id) {
                      setSecondaryArtifactId(null);
                      setSplitMode("single");
                    }
                    return next;
                  });
                }}
                onCopyArtifactToLibrary={(art) => openCopyMoveDialog(art, "copy")}
                onCreateArtifact={handleCreateArtifact}
                onCrossArtifactAction={handleCrossArtifactAction}
                onDeleteArtifact={handleDeleteArtifact}
                onMoveArtifact={(art) => openCopyMoveDialog(art, "move")}
                onOpenFromLibrary={() => setLibraryPickerOpen(true)}
                onRenameArtifact={handleRenameArtifact}
                onRestoreVersion={handleRestoreVersion}
                onSelectArtifact={(id) => {
                  setActiveArtifactId(id);
                  setCanvasSelection(undefined);
                  setOpenTabIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
                }}
                onSelectSecondaryArtifact={(id) => {
                  setSecondaryArtifactId(id);
                  setOpenTabIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
                }}
                onSelectionChange={setCanvasSelection}
                onSplitRight={(targetId) => {
                  const candidate =
                    targetId ?? artifacts.find((a) => a.id !== activeArtifactId)?.id ?? null;
                  if (!candidate) return;
                  setSecondaryArtifactId(candidate);
                  setSplitMode("split-canvas");
                  setOpenTabIds((prev) =>
                    prev.includes(candidate) ? prev : [...prev, candidate],
                  );
                }}
                onToggleExpand={() => setCanvasExpanded((prev) => !prev)}
                openTabIds={openTabIds}
                saveState={canvasSaveState}
                secondaryArtifactId={secondaryArtifactId}
                splitMode={splitMode}
              />
            </div>
          </section>
        ) : null}
      </div>

      <LibraryPickerDialog
        chatId={chatId}
        onOpenChange={setLibraryPickerOpen}
        onPicked={(picked) => {
          upsertArtifact(picked);
          openCanvasPanel(picked.id);
        }}
        open={libraryPickerOpen}
      />

      <CopyMoveDialog
        artifact={copyMoveTarget?.artifact ?? null}
        folders={libraryFolderPaths}
        mode={copyMoveTarget?.mode ?? "copy"}
        onComplete={(updated) => {
          upsertArtifact(updated);
          if (copyMoveTarget?.mode === "copy" && updated.chatId === chatId) {
            openCanvasPanel(updated.id);
          }
        }}
        onOpenChange={(open) => {
          if (!open) setCopyMoveTarget(null);
        }}
        open={Boolean(copyMoveTarget)}
        targetChatId={copyMoveTarget?.mode === "copy" ? chatId : null}
      />

      <div className="hidden" aria-hidden>
        {children}
      </div>
    </div>
  );
}

function getRestorablePendingUserMessage(
  pendingUserMessage: string | null | undefined,
  settledMessages: ReadonlySet<string>,
) {
  if (!pendingUserMessage || settledMessages.has(pendingUserMessage)) {
    return null;
  }

  return pendingUserMessage;
}

function getSessionComposerDisabledReason({
  controllerStatus,
  isLoadingChat,
  setupStatus,
}: {
  readonly controllerStatus: AgentChatControllerStatus;
  readonly isLoadingChat: boolean;
  readonly setupStatus: SetupStatus;
}) {
  if (!setupStatus.databaseConfigured) {
    return "Connect Neon Postgres before chatting.";
  }

  if (!setupStatus.databaseSchemaReady) {
    return "Run database migrations: vercel env run -e production -- pnpm db:migrate.";
  }

  if (controllerStatus.disabledReason) {
    return controllerStatus.disabledReason;
  }

  if (isLoadingChat) {
    return "Chat history is still loading.";
  }

  if (!setupStatus.authReady) {
    const missing = setupStatus.missing.length
      ? ` Missing: ${setupStatus.missing.join(", ")}.`
      : "";

    return `Finish auth setup before chatting.${missing}`;
  }

  if (!setupStatus.rateLimitReady) {
    return "Provision Upstash Redis before chatting.";
  }

  if (controllerStatus.isDisabled) {
    return "Chat is unavailable.";
  }

  return undefined;
}
