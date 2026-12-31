"use client";

import type { ClientSessionState, SessionStreamEvent } from "eve/client";
import { activeTurn, openInteractions, type Answer } from "eve/events";
import {
  useEveAgent,
  type EveMessage,
  type UseEveAgentSnapshot,
} from "eve/react";
import {
  AlertCircleIcon,
  ChevronDownIcon,
  ExternalLinkIcon,
  LockIcon,
  RefreshCwIcon,
  XIcon,
} from "lucide-react";
import { useRouter } from "next/navigation";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  checkModelFallbackNoticeAction,
  checkSendLimitAction,
  clearChatPendingMessageAction,
  createChatAction,
  markChatPendingMessageAction,
} from "@/app/actions/chat";
import {
  useChatShell,
  type EnabledConnections,
} from "@/app/_components/chat-shell-context";
import { ActivityStatusPill } from "@/components/chat/activity-status-pill";
import {
  ChatConversation,
  ChatConversationContent,
  ChatScrollButton,
} from "@/components/chat/conversation";
import { IntegrationsMenu } from "@/components/chat/integrations-menu";
import { AgentMessage, InteractionCard } from "@/components/chat/message";
import { SandboxTelemetryBadge } from "@/components/chat/sandbox-telemetry-badge";
import {
  TaskProgressIndicator,
  type PlannedStepInput,
} from "@/components/chat/task-progress";
import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  buildCanvasClientContext,
  extractCanvasArtifactCard,
  type CanvasClientContextPayload,
} from "@/lib/canvas/types";
import { getStreamEventSignature } from "@/lib/chat/event-merge";
import {
  CHAT_EVENT_HTTP_CHUNK_MAX_BYTES,
  CHAT_EVENT_HTTP_CHUNK_MAX_ROWS,
  chunkByCountAndBytes,
  isStreamTurnBoundaryEvent,
  resolveSnapshotDeltaStartIndex,
  shouldResumeSavedChat,
} from "@/lib/chat/events";
import { getChatMessageLengthError } from "@/lib/chat/limits";
import { isProvisionalChatId } from "@/lib/chat/provisional-chat";
import { extractTurnDetailsMap } from "@/lib/chat/safe-links";
import {
  findLatestSandboxContainerName,
  findSandboxContainerNameFromEvents,
} from "@/lib/chat/sandbox";
import type { ActiveChat, SetupStatus, Viewer } from "@/lib/chat/types";
import {
  buildAttachmentsClientContext,
  type ComposerAttachment,
} from "@/lib/chat/attachments";
import {
  deriveSystemActivityState,
  type SystemActivityState,
} from "@/lib/chat/activity-state";
import {
  buildTemplateClientContext,
  type TemplateExecutionMetadata,
} from "@/lib/templates/execution";

export type DraftHandlers = {
  readonly clearDraft: () => void;
  readonly restoreDraft: (value: string) => void;
};

export type AgentChatController = {
  readonly reset: () => void;
  readonly sendMessage: (
    text: string,
    draftHandlers: DraftHandlers,
    options?: {
      readonly templateMeta?: TemplateExecutionMetadata;
      readonly attachments?: readonly ComposerAttachment[];
    },
  ) => Promise<void>;
  readonly stop: () => void;
};

export type AgentChatControllerStatus = {
  readonly disabledReason?: string;
  readonly isBusy: boolean;
  readonly isDisabled: boolean;
  readonly isEmpty: boolean;
  readonly isFinalizing?: boolean;
  readonly isWaitingForInput?: boolean;
};

const IDLE_CONTROLLER_STATUS: AgentChatControllerStatus = {
  isBusy: false,
  isDisabled: false,
  isEmpty: true,
  isFinalizing: false,
  isWaitingForInput: false,
};

const THINKING_EXIT_DURATION_MS = 180;
const EVENT_FLUSH_DEBOUNCE_MS = 500;
const EVENT_FLUSH_MAX_BATCH = 25;
const STREAM_IDLE_TIMEOUT_MS = 120_000;
const LIVE_STREAM_WATCHDOG_POLL_MS = 5_000;
const SANDBOX_POLL_INTERVAL_MS = 4_000;
const CHAT_PERSIST_TIMEOUT_MS = 15_000;

const VFS_ARTIFACT_MUTATION_TOOLS = new Set([
  "vfs_write",
  "vfs_copy",
  "vfs_copy_from_sandbox",
]);

type ChatEventBatchEntry = {
  readonly event: SessionStreamEvent;
  readonly eventIndex: number;
};

async function postChatEvents(
  chatId: string,
  events: readonly ChatEventBatchEntry[],
  session?: ClientSessionState,
) {
  const response = await fetch(`/api/chats/${chatId}/events`, {
    body: JSON.stringify({
      events,
      ...(session?.sessionId ? { session } : {}),
    }),
    headers: { "Content-Type": "application/json" },
    method: "POST",
    signal: AbortSignal.timeout(CHAT_PERSIST_TIMEOUT_MS),
  });

  if (!response.ok) {
    throw new Error(await readResponseError(response));
  }
}

async function postChatSnapshot(
  chatId: string,
  events: readonly SessionStreamEvent[],
  session: ClientSessionState,
  startIndex = 0,
) {
  const totalEvents = startIndex + events.length;
  const indexedEntries: ChatEventBatchEntry[] = events.map((event, offset) => ({
    event,
    eventIndex: startIndex + offset,
  }));
  const chunks = chunkByCountAndBytes(indexedEntries, {
    maxItems: CHAT_EVENT_HTTP_CHUNK_MAX_ROWS,
    maxBytes: CHAT_EVENT_HTTP_CHUNK_MAX_BYTES,
    estimateBytes: (entry) => JSON.stringify(entry.event).length + 64,
  });

  if (chunks.length === 0) {
    const response = await fetch(`/api/chats/${chatId}/snapshot`, {
      body: JSON.stringify({
        events: [],
        session,
        startIndex: totalEvents,
        totalEvents,
      }),
      headers: { "Content-Type": "application/json" },
      method: "POST",
      signal: AbortSignal.timeout(CHAT_PERSIST_TIMEOUT_MS),
    });

    if (!response.ok) {
      throw new Error(await readResponseError(response));
    }
    return;
  }

  for (let i = 0; i < chunks.length - 1; i += 1) {
    await postChatEvents(chatId, chunks[i]!);
  }

  const lastChunk = chunks[chunks.length - 1]!;
  const response = await fetch(`/api/chats/${chatId}/snapshot`, {
    body: JSON.stringify({
      events: lastChunk.map((entry) => entry.event),
      session,
      startIndex: lastChunk[0]!.eventIndex,
      totalEvents,
    }),
    headers: { "Content-Type": "application/json" },
    method: "POST",
    signal: AbortSignal.timeout(CHAT_PERSIST_TIMEOUT_MS),
  });

  if (!response.ok) {
    throw new Error(await readResponseError(response));
  }
}

async function readResponseError(response: Response) {
  const body = await response.text();
  if (body.length > 0) {
    try {
      const parsed = JSON.parse(body) as { readonly error?: unknown };
      if (typeof parsed.error === "string") {
        return parsed.error;
      }
    } catch {}
    return body;
  }
  return `Server returned ${response.status}.`;
}

export function AgentChatSession({
  activeChat,
  canvasContext,
  chatId,
  emptyComposer,
  headerActions,
  onActiveChatUpdated,
  onCanvasArtifactEvent,
  onOpenArtifact,
  onOpenScreenshotInBrowser,
  onOpenScreenshotInMedia,
  onPromoteTableToSheet,
  onPromoteToDocument,
  onPendingUserMessageSettled,
  onControllerChange,
  pendingUserMessage,
}: {
  readonly activeChat: ActiveChat | null;
  readonly canvasContext?: CanvasClientContextPayload | null;
  readonly chatId?: string | null;
  readonly emptyComposer?: ReactNode;
  readonly headerActions?: ReactNode;
  readonly onActiveChatUpdated?: (activeChat: ActiveChat) => void;
  readonly onCanvasArtifactEvent?: (artifactId: string) => void;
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
  readonly onPendingUserMessageSettled?: (message?: string) => void;
  readonly onControllerChange: (
    controller: AgentChatController | null,
    status: AgentChatControllerStatus,
  ) => void;
  readonly pendingUserMessage?: string | null;
}) {
  const {
    activeChatId: shellActiveChatId,
    enabledConnections,
    requestSignIn,
    setActiveChatId: setShellActiveChatId,
    setupStatus,
    touchChat,
    viewer,
  } = useChatShell();
  const router = useRouter();

  const resolvedRealChatId =
    activeChat?.id ?? (chatId && !isProvisionalChatId(chatId) ? chatId : null);
  const [activeChatId, setActiveChatId] = useState(resolvedRealChatId);
  const [currentTitle, setCurrentTitle] = useState(
    activeChat?.title ?? "New chat",
  );
  const [clientError, setClientError] = useState<string | null>(null);
  const [dismissedError, setDismissedError] = useState<string | null>(null);
  const [providerNotice, setProviderNotice] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isFinalizingTurn, setIsFinalizingTurn] = useState(false);
  const [polledSandboxContainerName, setPolledSandboxContainerName] = useState<
    string | null
  >(null);
  const [activeTemplateMeta, setActiveTemplateMeta] =
    useState<TemplateExecutionMetadata | null>(null);

  const activeChatIdRef = useRef(resolvedRealChatId);
  const currentTitleRef = useRef(activeChat?.title ?? "New chat");
  const eventIndexRef = useRef(activeChat?.events.length ?? 0);
  const lastConfirmedSnapshotRef = useRef<{
    count: number;
    tailSignature: string | null;
  }>({
    count: activeChat?.events.length ?? 0,
    tailSignature:
      activeChat && activeChat.events.length > 0
        ? getStreamEventSignature(activeChat.events[activeChat.events.length - 1]!)
        : null,
  });
  const seenEventKeysRef = useRef<Set<string>>(
    new Set((activeChat?.events ?? []).map(getStreamEventSignature)),
  );
  const callNamesRef = useRef<Map<string, string>>(
    (() => {
      const map = new Map<string, string>();
      for (const event of activeChat?.events ?? []) {
        if (
          event.type === "call.requested" &&
          event.data?.callId &&
          event.data?.capability?.name
        ) {
          map.set(event.data.callId, event.data.capability.name);
        }
      }
      return map;
    })(),
  );
  const pendingEventBatchRef = useRef<ChatEventBatchEntry[]>([]);
  const eventFlushTimeoutRef = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  const lastLiveStreamProgressAtRef = useRef<number | null>(null);
  const lastPersistedSessionIdRef = useRef<string | null>(
    activeChat?.session?.sessionId ?? null,
  );
  const latestSessionRef = useRef<ClientSessionState | undefined>(
    activeChat?.session,
  );

  const isSetupReady = setupStatus.appReady;

  const flushPendingChatEvents = useCallback(
    (forceSession = false) => {
      if (eventFlushTimeoutRef.current !== undefined) {
        clearTimeout(eventFlushTimeoutRef.current);
        eventFlushTimeoutRef.current = undefined;
      }

      const batch = pendingEventBatchRef.current;
      const session = latestSessionRef.current;
      const sessionToSend =
        batch.length > 0 || forceSession
          ? session?.sessionId
            ? session
            : undefined
          : undefined;

      if (batch.length === 0 && !sessionToSend) {
        return;
      }

      pendingEventBatchRef.current = [];
      const targetChatId = activeChatIdRef.current;
      if (!targetChatId || !viewer) {
        return;
      }

      if (sessionToSend?.sessionId) {
        lastPersistedSessionIdRef.current = sessionToSend.sessionId;
      }

      void postChatEvents(targetChatId, batch, sessionToSend).catch((error) => {
        setClientError(
          error instanceof Error
            ? error.message
            : "Failed to save stream progress.",
        );
      });
    },
    [viewer],
  );

  const handleSessionChange = useCallback(
    (session: ClientSessionState | undefined) => {
      latestSessionRef.current = session;
      if (!session?.sessionId) {
        return;
      }
      // Persist immediately ONLY when a new sessionId is established. Subsequent
      // streamIndex increments piggyback on the debounced events route POST so
      // streaming never triggers per-line Server Action RSC re-renders.
      if (session.sessionId !== lastPersistedSessionIdRef.current) {
        flushPendingChatEvents(true);
      }
    },
    [flushPendingChatEvents],
  );

  const handleEvent = useCallback(
    (event: SessionStreamEvent) => {
      lastLiveStreamProgressAtRef.current = Date.now();

      if (
        event.type === "call.requested" &&
        event.data?.callId &&
        event.data?.capability?.name
      ) {
        callNamesRef.current.set(event.data.callId, event.data.capability.name);
      }

      if (event.type === "call.settled" && event.data?.outcome === "completed") {
        const toolName = callNamesRef.current.get(event.data.callId);
        if (
          toolName === "canvas_create_artifact" ||
          toolName === "canvas_update_artifact"
        ) {
          const card = extractCanvasArtifactCard(event.data.output);
          if (card) {
            onCanvasArtifactEvent?.(card.artifactId);
          }
        } else if (
          toolName &&
          VFS_ARTIFACT_MUTATION_TOOLS.has(toolName) &&
          event.data.output &&
          typeof event.data.output === "object"
        ) {
          const artifactId = (event.data.output as { artifactId?: unknown })
            .artifactId;
          if (typeof artifactId === "string" && artifactId.length > 0) {
            onCanvasArtifactEvent?.(artifactId);
          }
        }
      }

      const key = getStreamEventSignature(event);
      if (seenEventKeysRef.current.has(key)) {
        return;
      }
      seenEventKeysRef.current.add(key);

      const targetChatId = activeChatIdRef.current;
      if (!viewer || !targetChatId) {
        return;
      }

      const eventIndex = eventIndexRef.current;
      eventIndexRef.current += 1;
      pendingEventBatchRef.current.push({ event, eventIndex });

      const isBoundary = isStreamTurnBoundaryEvent(event);
      if (
        isBoundary ||
        pendingEventBatchRef.current.length >= EVENT_FLUSH_MAX_BATCH
      ) {
        const shouldForceSession =
          event.type === "turn.paused" || event.type === "interaction.opened";
        flushPendingChatEvents(shouldForceSession);
        if (shouldForceSession) {
          setIsFinalizingTurn(false);
        }
        return;
      }

      if (eventFlushTimeoutRef.current === undefined) {
        eventFlushTimeoutRef.current = setTimeout(() => {
          eventFlushTimeoutRef.current = undefined;
          flushPendingChatEvents();
        }, EVENT_FLUSH_DEBOUNCE_MS);
      }
    },
    [flushPendingChatEvents, onCanvasArtifactEvent, viewer],
  );

  const handleFinish = useCallback(
    async (snapshot: UseEveAgentSnapshot) => {
      setIsFinalizingTurn(true);
      if (eventFlushTimeoutRef.current !== undefined) {
        clearTimeout(eventFlushTimeoutRef.current);
        eventFlushTimeoutRef.current = undefined;
      }
      pendingEventBatchRef.current = [];

      const targetChatId = activeChatIdRef.current;
      if (!viewer || !targetChatId || !snapshot.session?.sessionId) {
        setIsFinalizingTurn(false);
        return;
      }

      try {
        const startIndex = resolveSnapshotDeltaStartIndex(
          snapshot.events,
          lastConfirmedSnapshotRef.current,
          getStreamEventSignature,
        );
        const deltaEvents =
          startIndex > 0 ? snapshot.events.slice(startIndex) : snapshot.events;
        await postChatSnapshot(
          targetChatId,
          deltaEvents,
          snapshot.session,
          startIndex,
        );
        lastConfirmedSnapshotRef.current = {
          count: snapshot.events.length,
          tailSignature:
            snapshot.events.length > 0
              ? getStreamEventSignature(
                  snapshot.events[snapshot.events.length - 1]!,
                )
              : null,
        };
        eventIndexRef.current = snapshot.events.length;
        latestSessionRef.current = snapshot.session;
        lastPersistedSessionIdRef.current = snapshot.session.sessionId;

        void checkModelFallbackNoticeAction(snapshot.session.sessionId).then(
          (provider) => {
            if (provider) {
              setProviderNotice(
                "Your selected AI provider was unavailable for this reply — used the default instead.",
              );
            }
          },
        );

        const nextSandboxContainerName =
          findLatestSandboxContainerName(snapshot.messages) ??
          findSandboxContainerNameFromEvents(snapshot.events) ??
          polledSandboxContainerName ??
          activeChat?.sandboxContainerName ??
          null;

        touchChat({
          id: targetChatId,
          sandboxContainerName: nextSandboxContainerName,
          status: "ready",
          title: currentTitleRef.current,
          updatedAt: new Date().toISOString(),
        });
        onActiveChatUpdated?.({
          events: snapshot.events,
          id: targetChatId,
          pendingUserMessage: null,
          sandboxContainerName: nextSandboxContainerName,
          session: snapshot.session,
          title: currentTitleRef.current,
        });
        onPendingUserMessageSettled?.();
      } catch (error) {
        if (!snapshot.error) {
          setClientError(
            error instanceof Error ? error.message : "Failed to save chat.",
          );
        }
      } finally {
        setIsFinalizingTurn(false);
      }
    },
    [
      activeChat?.sandboxContainerName,
      onActiveChatUpdated,
      onPendingUserMessageSettled,
      polledSandboxContainerName,
      touchChat,
      viewer,
    ],
  );

  const handleAgentError = useCallback(
    (error: Error) => {
      setClientError(error.message);
      setIsSubmitting(false);
      setIsFinalizingTurn(false);
      const targetChatId = activeChatIdRef.current;
      if (targetChatId) {
        void clearChatPendingMessageAction(targetChatId).catch(() => {});
      }
      onPendingUserMessageSettled?.();
    },
    [onPendingUserMessageSettled],
  );

  const agent = useEveAgent({
    initialEvents: activeChat?.events ?? [],
    initialSession: activeChat?.session,
    onError: handleAgentError,
    onEvent: handleEvent,
    onFinish: (snapshot) => {
      void handleFinish(snapshot);
    },
    onSessionChange: handleSessionChange,
    optimistic: true,
    resume: shouldResumeSavedChat(activeChat),
  });

  useEffect(() => {
    return () => {
      flushPendingChatEvents();
    };
  }, [flushPendingChatEvents]);

  useEffect(() => {
    currentTitleRef.current = currentTitle;
  }, [currentTitle]);

  const currentTurn = activeTurn(agent.view);
  const openInteractionList = openInteractions(agent.view);
  const isWaitingForAuthorization = openInteractionList.some(
    (item) => item.request.kind === "sign-in",
  );
  const isWaitingForInput = openInteractionList.some(
    (item) => item.request.kind !== "sign-in",
  );
  const isBusy =
    agent.status === "busy" ||
    agent.status === "resuming" ||
    isSubmitting ||
    isFinalizingTurn;
  const isStreamingReply =
    agent.status === "busy" && !isWaitingForInput && !isWaitingForAuthorization;
  const hasOpenTurn = Boolean(currentTurn);

  const sandboxContainerName = useMemo(
    () =>
      findLatestSandboxContainerName(agent.messages) ??
      findSandboxContainerNameFromEvents(agent.events) ??
      polledSandboxContainerName ??
      activeChat?.sandboxContainerName ??
      null,
    [
      activeChat?.sandboxContainerName,
      agent.events,
      agent.messages,
      polledSandboxContainerName,
    ],
  );

  const turnDetailsByTurnId = useMemo(
    () => extractTurnDetailsMap(agent.events),
    [agent.events],
  );

  // Poll the server for the sandbox container name while a turn runs without
  // one yet so the header/sidebar badge appears before the turn completes.
  useEffect(() => {
    const targetChatId = activeChatIdRef.current;
    if (!isBusy || sandboxContainerName || !targetChatId) {
      return;
    }

    let cancelled = false;
    let inFlight = false;
    let activeController: AbortController | null = null;

    const poll = async () => {
      if (cancelled || inFlight) {
        return;
      }
      inFlight = true;
      const controller = new AbortController();
      activeController = controller;
      const timeoutId = window.setTimeout(() => controller.abort(), 5_000);

      try {
        const response = await fetch(
          `/api/chats/${encodeURIComponent(targetChatId)}`,
          { signal: controller.signal },
        );
        if (!response.ok || cancelled) {
          return;
        }
        const data = (await response.json()) as {
          readonly chat: ActiveChat | null;
        };
        const nextName = data.chat?.sandboxContainerName ?? null;
        if (cancelled || !nextName) {
          return;
        }
        setPolledSandboxContainerName(nextName);
        touchChat({
          id: targetChatId,
          sandboxContainerName: nextName,
          title: currentTitleRef.current,
          updatedAt: new Date().toISOString(),
        });
      } catch {
        // Best effort — retried on the next tick.
      } finally {
        window.clearTimeout(timeoutId);
        if (activeController === controller) {
          activeController = null;
        }
        inFlight = false;
      }
    };

    void poll();
    const interval = window.setInterval(() => void poll(), SANDBOX_POLL_INTERVAL_MS);

    return () => {
      cancelled = true;
      window.clearInterval(interval);
      activeController?.abort();
    };
  }, [isBusy, sandboxContainerName, touchChat]);

  // Stall watchdog: if a live stream stops delivering events entirely while
  // still reporting busy, reload so the client recovers from the durable run.
  useEffect(() => {
    if (agent.status !== "busy" || isWaitingForInput || isWaitingForAuthorization) {
      lastLiveStreamProgressAtRef.current = null;
      return;
    }

    lastLiveStreamProgressAtRef.current ??= Date.now();
    const interval = window.setInterval(() => {
      const lastProgressAt = lastLiveStreamProgressAtRef.current;
      if (
        lastProgressAt !== null &&
        Date.now() - lastProgressAt >= STREAM_IDLE_TIMEOUT_MS
      ) {
        window.location.reload();
      }
    }, LIVE_STREAM_WATCHDOG_POLL_MS);

    return () => window.clearInterval(interval);
  }, [agent.status, isWaitingForAuthorization, isWaitingForInput]);

  const sendMessage = useCallback(
    async (
      rawText: string,
      draftHandlers: DraftHandlers,
      options?: {
        readonly templateMeta?: TemplateExecutionMetadata;
        readonly attachments?: readonly ComposerAttachment[];
      },
    ) => {
      const trimmed = rawText.trim();
      if (!trimmed) {
        return;
      }

      if (!viewer) {
        requestSignIn();
        return;
      }

      if (!isSetupReady) {
        setClientError(getSetupRequiredReason(setupStatus));
        return;
      }

      const lengthError = getChatMessageLengthError(trimmed);
      if (lengthError) {
        setClientError(lengthError);
        return;
      }

      setIsSubmitting(true);
      try {
        const limitResult = await checkSendLimitAction({ message: trimmed });
        if (!limitResult.allowed) {
          setClientError(limitResult.message);
          return;
        }

        setClientError(null);
        setDismissedError(null);
        setProviderNotice(null);

        let targetChatId = activeChatIdRef.current;
        try {
          if (!targetChatId) {
            const created = await createChatAction({
              pendingUserMessage: trimmed,
            });
            targetChatId = created.id;
            activeChatIdRef.current = created.id;
            currentTitleRef.current = created.title;
            setActiveChatId(created.id);
            setCurrentTitle(created.title);
            setShellActiveChatId(created.id);
            window.history.replaceState(null, "", `/chat/${created.id}`);
            touchChat({
              id: created.id,
              status: "generating",
              title: created.title,
              updatedAt: created.updatedAt,
            });
          } else {
            const updated = await markChatPendingMessageAction({
              chatId: targetChatId,
              message: trimmed,
            });
            currentTitleRef.current = updated.title;
            setCurrentTitle(updated.title);
            touchChat({
              id: targetChatId,
              status: "generating",
              title: updated.title,
              updatedAt: updated.updatedAt,
            });
          }
        } catch (error) {
          setClientError(
            error instanceof Error ? error.message : "Failed to start chat.",
          );
          return;
        }

        if (options?.templateMeta) {
          setActiveTemplateMeta(options.templateMeta);
        }

        const contextParts: string[] = [
          `Active workspace chatId: ${targetChatId}.`,
          createConnectionClientContext(enabledConnections),
        ];
        if (canvasContext) {
          contextParts.push(buildCanvasClientContext(canvasContext));
        }
        const attachmentsContext = buildAttachmentsClientContext(
          options?.attachments,
        );
        if (attachmentsContext) {
          contextParts.push(attachmentsContext);
        }
        if (options?.templateMeta) {
          contextParts.push(buildTemplateClientContext(options.templateMeta));
        }

        draftHandlers.clearDraft();
        lastLiveStreamProgressAtRef.current = Date.now();

        try {
          const delivery = await agent.send(trimmed, {
            clientContext: contextParts,
            metadata: { chatId: targetChatId },
          });
          if (delivery?.sessionId) {
            handleSessionChange({
              sessionId: delivery.sessionId,
              streamIndex: latestSessionRef.current?.streamIndex ?? 0,
              ...(latestSessionRef.current?.inbox
                ? { inbox: latestSessionRef.current.inbox }
                : {}),
            });
          }
          // Clear pendingUserMessage immediately once accepted so paused turns
          // or follow-ups cannot stall the Prompt Queue; agent.messages already
          // displays the optimistic user message.
          onPendingUserMessageSettled?.(trimmed);
        } catch (error) {
          draftHandlers.restoreDraft(trimmed);
          setClientError(
            error instanceof Error ? error.message : "Failed to send message.",
          );
          if (targetChatId) {
            void clearChatPendingMessageAction(targetChatId).catch(() => {});
          }
        }
      } finally {
        setIsSubmitting(false);
      }
    },
    [
      agent,
      canvasContext,
      enabledConnections,
      handleSessionChange,
      isSetupReady,
      onPendingUserMessageSettled,
      requestSignIn,
      setShellActiveChatId,
      setupStatus,
      touchChat,
      viewer,
    ],
  );

  const handleRespond = useCallback(
    async (answers: readonly Answer[]) => {
      setClientError(null);
      setIsSubmitting(true);
      lastLiveStreamProgressAtRef.current = Date.now();

      try {
        await agent.respond(answers);
      } catch (error) {
        setClientError(
          error instanceof Error ? error.message : "Failed to submit response.",
        );
      } finally {
        setIsSubmitting(false);
      }
    },
    [agent],
  );

  const handleStop = useCallback(() => {
    if (activeTurn(agent.view) || agent.status === "busy") {
      void agent.cancel().catch(() => {});
    }

    setIsSubmitting(false);
    setIsFinalizingTurn(false);
    onPendingUserMessageSettled?.();

    const targetChatId = activeChatIdRef.current;
    if (targetChatId) {
      void clearChatPendingMessageAction(targetChatId).catch(() => {});
      touchChat({
        id: targetChatId,
        sandboxContainerName,
        status: "ready",
        title: currentTitleRef.current,
        updatedAt: new Date().toISOString(),
      });
    }
  }, [agent, onPendingUserMessageSettled, sandboxContainerName, touchChat]);

  const resetSession = useCallback(() => {
    agent.newSession();
    activeChatIdRef.current = null;
    currentTitleRef.current = "New chat";
    eventIndexRef.current = 0;
    lastConfirmedSnapshotRef.current = { count: 0, tailSignature: null };
    seenEventKeysRef.current = new Set();
    callNamesRef.current = new Map();
    pendingEventBatchRef.current = [];
    lastPersistedSessionIdRef.current = null;
    latestSessionRef.current = undefined;
    setActiveChatId(null);
    setCurrentTitle("New chat");
    setClientError(null);
    setDismissedError(null);
    setProviderNotice(null);
    setIsSubmitting(false);
    setIsFinalizingTurn(false);
    setActiveTemplateMeta(null);
    setPolledSandboxContainerName(null);
    setShellActiveChatId(null);
    router.push("/");
  }, [agent, router, setShellActiveChatId]);

  const displayError = clientError ?? agent.error?.message ?? null;
  const toastError =
    displayError && displayError !== dismissedError ? displayError : null;

  useEffect(() => {
    setDismissedError(null);
  }, [displayError]);

  const renderedInteractionIds = useMemo(() => {
    const ids = new Set<string>();
    for (const message of agent.messages) {
      for (const part of message.parts) {
        if (part.type === "interaction") {
          ids.add(part.interactionId);
        } else if (part.type === "tool" && part.interaction) {
          ids.add(part.interaction.interactionId);
        }
      }
    }
    return ids;
  }, [agent.messages]);

  const unrenderedOpenInteractions = useMemo(
    () =>
      openInteractionList.filter(
        (item) =>
          !renderedInteractionIds.has(item.interactionId) &&
          !item.request.signIn?.waitsOn,
      ),
    [openInteractionList, renderedInteractionIds],
  );

  const disabledReason = isWaitingForAuthorization
    ? getConnectionAuthorizationDisabledReason(openInteractionList)
    : undefined;

  const visibleMessages = useMemo((): readonly EveMessage[] => {
    const trimmedPending = pendingUserMessage?.trim();
    if (!trimmedPending || hasLatestUserMessage(agent.messages, trimmedPending)) {
      return agent.messages;
    }
    const optimistic: EveMessage = {
      id: `${activeChatId ?? chatId ?? "pending"}:pending-user-message`,
      metadata: {
        optimistic: true,
        status: "submitted",
      },
      parts: [
        {
          state: "done",
          text: trimmedPending,
          type: "text",
        },
      ],
      role: "user",
    };
    return [...agent.messages, optimistic];
  }, [activeChatId, agent.messages, chatId, pendingUserMessage]);

  const isEmpty =
    visibleMessages.length === 0 &&
    !hasOpenTurn &&
    openInteractionList.length === 0;

  const isChatRoute = Boolean(shellActiveChatId || chatId || activeChatId);
  const showThinking =
    !isWaitingForAuthorization &&
    !isWaitingForInput &&
    (isStreamingReply || Boolean(pendingUserMessage));
  const awaitingNextTurn = !hasOpenTurn && showThinking;
  const thinkingPresence = useThinkingPresence(showThinking);
  const activeToolNames = useMemo(() => {
    const names: string[] = [];
    const lastMsg = agent.messages[agent.messages.length - 1];
    if (lastMsg && lastMsg.role === "assistant") {
      for (const part of lastMsg.parts) {
        if (
          part.type === "tool" &&
          part.state !== "completed" &&
          part.state !== "failed"
        ) {
          names.push(part.name);
        }
      }
    }
    return names;
  }, [agent.messages]);
  const activityState = useMemo<SystemActivityState>(
    () =>
      deriveSystemActivityState({
        isWaitingForInput: isWaitingForInput || isWaitingForAuthorization,
        hasErrorRecovery: Boolean(toastError),
        activeToolNames,
        isBusy: isBusy || Boolean(pendingUserMessage),
        isFinalizing: isFinalizingTurn,
      }),
    [
      activeToolNames,
      isBusy,
      isFinalizingTurn,
      isWaitingForAuthorization,
      isWaitingForInput,
      pendingUserMessage,
      toastError,
    ],
  );

  useEffect(() => {
    onControllerChange(
      {
        reset: resetSession,
        sendMessage,
        stop: handleStop,
      },
      {
        disabledReason,
        isBusy,
        isDisabled: !isSetupReady || isWaitingForAuthorization,
        isEmpty,
        isFinalizing: isFinalizingTurn,
        isWaitingForInput,
      },
    );
  }, [
    disabledReason,
    handleStop,
    isBusy,
    isEmpty,
    isFinalizingTurn,
    isSetupReady,
    isWaitingForAuthorization,
    isWaitingForInput,
    onControllerChange,
    resetSession,
    sendMessage,
  ]);

  useEffect(() => {
    return () => {
      onControllerChange(null, IDLE_CONTROLLER_STATUS);
    };
  }, [onControllerChange]);

  return (
    <>
      {toastError ? (
        <ErrorToast
          message={toastError}
          onDismiss={() => setDismissedError(toastError)}
        />
      ) : null}

      {!toastError && providerNotice ? (
        <NoticeToast
          message={providerNotice}
          onDismiss={() => setProviderNotice(null)}
        />
      ) : null}

      {isEmpty && !activeChatId && !isChatRoute && emptyComposer ? (
        <EmptyChatBody composer={emptyComposer} />
      ) : (
        <>
          {isChatRoute ? (
            <SessionHeader
              actions={headerActions}
              activityState={activityState}
              containerName={sandboxContainerName}
              isRunning={isBusy}
            />
          ) : null}
          {isEmpty ? (
            <BlankChatBody />
          ) : (
            <ChatConversation>
              <ChatConversationContent>
                {visibleMessages.map((message, index) => {
                  const isLastMessage = index === visibleMessages.length - 1;
                  const isAssistant = message.role === "assistant";
                  const turnId =
                    typeof message.metadata?.turnId === "string"
                      ? message.metadata.turnId
                      : undefined;
                  const precedingUserText = isAssistant
                    ? findPrecedingUserMessageText(visibleMessages, index)
                    : null;
                  const canRunAgain =
                    Boolean(precedingUserText) &&
                    !isBusy &&
                    !isWaitingForAuthorization &&
                    Boolean(viewer) &&
                    isSetupReady;
                  const showFollowUps =
                    isLastMessage &&
                    isAssistant &&
                    !isBusy &&
                    !isWaitingForAuthorization &&
                    !isWaitingForInput &&
                    Boolean(activeTemplateMeta?.followUps.length);

                  return (
                    <AgentMessage
                      canRespond={Boolean(viewer) && isSetupReady}
                      canRunAgain={canRunAgain}
                      chatId={activeChatId ?? chatId ?? undefined}
                      followUpSuggestions={
                        showFollowUps ? activeTemplateMeta?.followUps : undefined
                      }
                      isStreaming={isStreamingReply && isLastMessage}
                      key={message.id}
                      message={message}
                      onOpenArtifact={onOpenArtifact}
                      onOpenScreenshotInBrowser={onOpenScreenshotInBrowser}
                      onOpenScreenshotInMedia={onOpenScreenshotInMedia}
                      onPromoteTableToSheet={onPromoteTableToSheet}
                      onPromoteToDocument={onPromoteToDocument}
                      onRespond={handleRespond}
                      onRunAgain={
                        precedingUserText
                          ? () => {
                              void sendMessage(precedingUserText, {
                                clearDraft: () => {},
                                restoreDraft: () => {},
                              });
                            }
                          : undefined
                      }
                      onSelectFollowUp={
                        showFollowUps
                          ? (prompt) => {
                              void sendMessage(prompt, {
                                clearDraft: () => {},
                                restoreDraft: () => {},
                              });
                            }
                          : undefined
                      }
                      sandboxContainerName={sandboxContainerName}
                      turnDetails={
                        turnId ? turnDetailsByTurnId.get(turnId) : undefined
                      }
                    />
                  );
                })}
                {unrenderedOpenInteractions.map((item) => (
                  <div className="my-2 px-3" key={item.interactionId}>
                    <InteractionCard
                      canRespond={Boolean(viewer) && isSetupReady}
                      interaction={item}
                      onRespond={handleRespond}
                    />
                  </div>
                ))}
                {agent.error && !isBusy ? (
                  <TurnRetryPrompt
                    onRetry={() => {
                      void agent.resume();
                    }}
                  />
                ) : null}
                {thinkingPresence.shouldRender ? (
                  <ThinkingMessage
                    awaitingNextTurn={awaitingNextTurn}
                    containerName={sandboxContainerName}
                    events={agent.events}
                    isStreaming={isBusy}
                    isVisible={thinkingPresence.isVisible}
                    plannedSteps={activeTemplateMeta?.plannedSteps}
                  />
                ) : null}
              </ChatConversationContent>
              <ChatScrollButton />
            </ChatConversation>
          )}
        </>
      )}
    </>
  );
}

function getConnectionAuthorizationDisabledReason(
  interactions: ReturnType<typeof openInteractions>,
) {
  const signIn = interactions.find((item) => item.request.kind === "sign-in");
  const displayName =
    signIn?.request.signIn?.displayName ??
    signIn?.request.signIn?.name ??
    "the requested service";

  return `Connect ${displayName} to continue this turn, or skip it.`;
}

function TurnRetryPrompt({ onRetry }: { readonly onRetry: () => void }) {
  return (
    <article aria-live="polite" className="flex w-full justify-start px-3">
      <div className="w-full max-w-md rounded-lg border border-border/70 bg-muted/20 p-3 text-sm shadow-sm">
        <div className="flex gap-3">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-md border border-border bg-background text-muted-foreground">
            <RefreshCwIcon className="size-4" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="font-medium text-foreground">
              This reply didn&apos;t finish
            </p>
            <p className="mt-1 text-muted-foreground">
              The connection to the model was interrupted before it could
              respond. Try again?
            </p>
            <div className="mt-2.5">
              <Button onClick={onRetry} size="xs" type="button">
                Retry
              </Button>
            </div>
          </div>
        </div>
      </div>
    </article>
  );
}

const CONNECTION_LABELS = {
  linear: "Linear",
  notion: "Notion",
  sentry: "Sentry",
  atlassian: "Atlassian",
  shortcut: "Shortcut",
} satisfies Record<keyof EnabledConnections, string>;

function createConnectionClientContext(
  enabledConnections: EnabledConnections,
) {
  const entries = Object.entries(CONNECTION_LABELS) as [
    keyof EnabledConnections,
    string,
  ][];
  const enabled = entries
    .filter(([connection]) => enabledConnections[connection])
    .map(([, label]) => label);
  const disabled = entries
    .filter(([connection]) => !enabledConnections[connection])
    .map(([, label]) => label);

  if (enabled.length > 0) {
    const disabledContext =
      disabled.length > 0
        ? ` Do not use disabled connections unless the user enables them first: ${disabled.join(", ")}.`
        : "";

    return `The user has enabled these external connections for this turn: ${enabled.join(", ")}. Use an enabled connection when it is relevant to the user's request.${disabledContext}`;
  }

  return "The user has disabled all external connections for this turn. Do not search or call connection tools unless the user enables a connection first.";
}

function useThinkingPresence(active: boolean) {
  const [shouldRender, setShouldRender] = useState(active);
  const [isVisible, setIsVisible] = useState(active);

  useEffect(() => {
    if (active) {
      setShouldRender(true);

      const frame = window.requestAnimationFrame(() => {
        setIsVisible(true);
      });

      return () => {
        window.cancelAnimationFrame(frame);
      };
    }

    setIsVisible(false);

    const timeout = window.setTimeout(() => {
      setShouldRender(false);
    }, THINKING_EXIT_DURATION_MS);

    return () => {
      window.clearTimeout(timeout);
    };
  }, [active]);

  return { isVisible, shouldRender };
}

function ThinkingMessage({
  awaitingNextTurn = false,
  containerName,
  events,
  isStreaming = false,
  isVisible,
  plannedSteps,
}: {
  readonly awaitingNextTurn?: boolean;
  readonly containerName?: string | null;
  readonly events: readonly SessionStreamEvent[];
  readonly isStreaming?: boolean;
  readonly isVisible: boolean;
  readonly plannedSteps?: readonly PlannedStepInput[];
}) {
  return (
    <article
      aria-live={isVisible ? "polite" : "off"}
      className={[
        "flex w-full justify-start overflow-hidden px-3 transition-[opacity,transform] duration-200 ease-out",
        isVisible
          ? "translate-y-0 opacity-100"
          : "-translate-y-1 opacity-0 pointer-events-none",
      ].join(" ")}
      role="status"
    >
      <TaskProgressIndicator
        awaitingNextTurn={awaitingNextTurn}
        containerName={containerName}
        events={events}
        isStreaming={isStreaming}
        plannedSteps={plannedSteps}
      />
    </article>
  );
}

function SessionHeader({
  actions,
  activityState = "finished",
  containerName,
  isRunning = false,
}: {
  readonly actions?: ReactNode;
  readonly activityState?: SystemActivityState;
  readonly containerName: string | null;
  readonly isRunning?: boolean;
}) {
  if (!containerName && !actions && activityState === "finished") {
    return <div className="h-12 shrink-0" />;
  }

  const vsCodeAttachHref = containerName
    ? `vscode://vscode-remote/attached-container+${encodeURIComponent(containerName)}/workspace`
    : null;

  return (
    <div className="flex shrink-0 items-center justify-end gap-1.5 px-3 pt-14 pb-2 md:pt-8">
      {activityState !== "finished" ? (
        <ActivityStatusPill compact state={activityState} />
      ) : null}
      {containerName ? (
        <SandboxTelemetryBadge
          containerName={containerName}
          isRunning={isRunning}
        />
      ) : null}
      {containerName && vsCodeAttachHref && !containerName.startsWith("hv:") ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              asChild
              aria-label="Open in VS Code"
              className="text-muted-foreground hover:text-foreground"
              size="icon-sm"
              variant="ghost"
            >
              <a href={vsCodeAttachHref}>
                <ExternalLinkIcon className="size-4" />
              </a>
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom">
            Open <span className="font-mono">{containerName}</span> in VS Code —
            unofficial deep link, requires the Dev Containers extension
          </TooltipContent>
        </Tooltip>
      ) : null}
      {actions}
    </div>
  );
}

function BlankChatBody() {
  return <div className="min-h-0 flex-1" />;
}

export function EmptyChatBody({ composer }: { readonly composer?: ReactNode }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col pt-14 md:pt-8">
      <div className="flex min-h-0 flex-1 items-center justify-center">
        <div className="w-full max-w-2xl space-y-8 sm:space-y-10 md:space-y-12">
          <h1 className="flex justify-center">
            <img
              alt="eve"
              className="size-16 select-none invert sm:size-20 md:size-24 dark:invert-0"
              draggable={false}
              src="/eve.svg"
            />
          </h1>
          {composer}
        </div>
      </div>
    </div>
  );
}

export function ErrorToast({
  message,
  onDismiss,
}: {
  readonly message: string;
  readonly onDismiss: () => void;
}) {
  return (
    <div
      aria-live="assertive"
      className="fixed top-3 right-3 z-50 flex w-[calc(100vw-1.5rem)] max-w-sm items-start gap-3 rounded-md border border-destructive/30 bg-background/95 p-3 text-sm shadow-lg backdrop-blur sm:top-4 sm:right-4"
      role="alert"
    >
      <AlertCircleIcon className="mt-0.5 size-4 shrink-0 text-destructive" />
      <div className="min-w-0 flex-1">
        <p className="font-medium">Request failed</p>
        <p className="mt-0.5 text-muted-foreground">{message}</p>
      </div>
      <Button
        aria-label="Dismiss error"
        className="-mt-1 -mr-1 text-muted-foreground hover:text-foreground"
        onClick={onDismiss}
        size="icon-xs"
        type="button"
        variant="ghost"
      >
        <XIcon className="size-3.5" />
      </Button>
    </div>
  );
}

export function NoticeToast({
  message,
  onDismiss,
}: {
  readonly message: string;
  readonly onDismiss: () => void;
}) {
  return (
    <div
      aria-live="polite"
      className="fixed top-3 right-3 z-50 flex w-[calc(100vw-1.5rem)] max-w-sm items-start gap-3 rounded-md border border-border bg-background/95 p-3 text-sm shadow-lg backdrop-blur sm:top-4 sm:right-4"
      role="status"
    >
      <AlertCircleIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
      <div className="min-w-0 flex-1">
        <p className="text-muted-foreground">{message}</p>
      </div>
      <Button
        aria-label="Dismiss notice"
        className="-mt-1 -mr-1 text-muted-foreground hover:text-foreground"
        onClick={onDismiss}
        size="icon-xs"
        type="button"
        variant="ghost"
      >
        <XIcon className="size-3.5" />
      </Button>
    </div>
  );
}

export function ComposerFooterControls({
  setupStatus,
}: {
  readonly setupStatus: SetupStatus;
}) {
  const { enabledConnections, setConnectionEnabled } = useChatShell();

  return (
    <div className="flex min-w-0 max-w-full items-center gap-1.5 overflow-hidden">
      <ComposerHint setupStatus={setupStatus} />
      <IntegrationsMenu
        enabledConnections={enabledConnections}
        onConnectionEnabledChange={setConnectionEnabled}
        setupStatus={setupStatus}
      />
    </div>
  );
}

function ComposerHint({ setupStatus }: { readonly setupStatus: SetupStatus }) {
  if (!setupStatus.appReady) {
    const reason = getSetupRequiredReason(setupStatus);

    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <span
            className="inline-flex h-8 min-w-0 max-w-full items-center gap-1 rounded-md px-2 text-[15px] text-muted-foreground/50"
            tabIndex={0}
          >
            <LockIcon className="size-3.5 shrink-0" />
            <span className="truncate">Setup required</span>
            <ChevronDownIcon className="size-3.5 shrink-0" />
          </span>
        </TooltipTrigger>
        <TooltipContent side="top">{reason}</TooltipContent>
      </Tooltip>
    );
  }

  return null;
}

function getSetupRequiredReason(setupStatus: SetupStatus) {
  if (!setupStatus.databaseConfigured) {
    return "Connect Neon Postgres before chatting.";
  }

  if (!setupStatus.databaseSchemaReady) {
    return "Run database migrations before chatting.";
  }

  if (!setupStatus.authReady) {
    return setupStatus.missing.length
      ? `Finish auth setup. Missing: ${setupStatus.missing.join(", ")}.`
      : "Finish auth setup before chatting.";
  }

  if (!setupStatus.rateLimitReady) {
    return "Provision Upstash Redis before chatting.";
  }

  return "Finish setup before chatting.";
}

function hasLatestUserMessage(
  messages: readonly EveMessage[],
  text: string,
): boolean {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message?.role !== "user") {
      continue;
    }
    return getMessageText(message) === text;
  }
  return false;
}

function findPrecedingUserMessageText(
  messages: readonly EveMessage[],
  assistantIndex: number,
): string | null {
  for (let i = assistantIndex - 1; i >= 0; i -= 1) {
    const candidate = messages[i];
    if (candidate?.role === "user") {
      return getMessageText(candidate);
    }
  }
  return null;
}

function getMessageText(message: EveMessage) {
  const text = message.parts
    .filter((part) => part.type === "text")
    .map((part) => part.text)
    .join("\n")
    .trim();

  return text || null;
}
