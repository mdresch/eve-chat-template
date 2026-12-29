"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type MouseEvent,
  type WheelEvent,
} from "react";
import Link from "next/link";
import {
  AlertTriangleIcon,
  CameraIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  HandIcon,
  Loader2Icon,
  PlugZapIcon,
  SendIcon,
  SparklesIcon,
  UnplugIcon,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  ALLOWED_REMOTE_SPECIAL_KEYS,
  type RemoteBrowserControl,
  type RemoteBrowserInputEvent,
  type RemoteBrowserPublicState,
} from "@/lib/canvas/remote-browser";
import { cn } from "@/lib/utils";

const SPECIAL_KEY_SET = new Set<string>(ALLOWED_REMOTE_SPECIAL_KEYS);

const STATUS_LABELS: Record<RemoteBrowserPublicState["status"], string> = {
  idle: "Idle",
  connecting: "Connecting…",
  connected: "Connected",
  paused_for_user: "Paused for you",
  error: "Sandbox unavailable",
  closed: "Disconnected",
};

export function RemoteBrowserView({
  artifactId,
  initialUrl,
  onPinSnapshot,
  onSwitchToPreview,
  onSwitchToSnapshot,
  sandboxId,
}: {
  readonly artifactId: string;
  readonly initialUrl: string;
  readonly onPinSnapshot: (payload: {
    readonly screenshotDataUrl?: string;
    readonly sandboxId?: string;
    readonly url?: string;
    readonly consoleErrors?: readonly string[];
  }) => void;
  readonly onSwitchToPreview: () => void;
  readonly onSwitchToSnapshot: () => void;
  readonly sandboxId?: string;
}) {
  const [session, setSession] = useState<RemoteBrowserPublicState | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [consoleOpen, setConsoleOpen] = useState(false);
  const [quickText, setQuickText] = useState("");
  const [sendingInput, setSendingInput] = useState(false);
  const [disconnected, setDisconnected] = useState(false);
  const viewportRef = useRef<HTMLDivElement>(null);

  const startSession = useCallback(async () => {
    setConnecting(true);
    setLocalError(null);
    setDisconnected(false);
    try {
      const response = await fetch("/api/canvas/browser/session", {
        body: JSON.stringify({
          action: "start",
          artifactId,
          url: initialUrl || undefined,
          sandboxId: sandboxId || undefined,
        }),
        headers: { "Content-Type": "application/json" },
        method: "POST",
      });
      const data = (await response.json()) as {
        readonly session?: RemoteBrowserPublicState;
        readonly error?: string;
      };
      if (!response.ok || !data.session) {
        setLocalError(data.error ?? "Failed to connect remote browser.");
        return;
      }
      setSession(data.session);
    } catch (error) {
      setLocalError(
        error instanceof Error
          ? error.message
          : "Failed to connect remote browser.",
      );
    } finally {
      setConnecting(false);
    }
  }, [artifactId, initialUrl, sandboxId]);

  useEffect(() => {
    void startSession();
  }, [startSession]);

  useEffect(() => {
    if (disconnected) return;
    const source = new EventSource(
      `/api/canvas/browser/stream?artifactId=${encodeURIComponent(artifactId)}`,
    );
    const onState = (event: MessageEvent<string>) => {
      try {
        const parsed = JSON.parse(event.data) as RemoteBrowserPublicState;
        if (parsed && typeof parsed === "object" && "status" in parsed) {
          setSession((prev) =>
            parsed.status === "idle" && prev ? prev : parsed,
          );
        }
      } catch {
        // ignore malformed stream payload
      }
    };
    source.addEventListener("state", onState as EventListener);
    source.onerror = () => {
      // Allow browser EventSource retry; surface gracefully if never connected.
    };
    return () => {
      source.removeEventListener("state", onState as EventListener);
      source.close();
    };
  }, [artifactId, disconnected]);

  const sendInput = useCallback(
    async (event: RemoteBrowserInputEvent) => {
      if (!session || session.control !== "user") return;
      setSendingInput(true);
      setLocalError(null);
      try {
        const response = await fetch("/api/canvas/browser/input", {
          body: JSON.stringify({ artifactId, event }),
          headers: { "Content-Type": "application/json" },
          method: "POST",
        });
        const data = (await response.json()) as {
          readonly session?: RemoteBrowserPublicState;
          readonly error?: string;
        };
        if (!response.ok) {
          setLocalError(data.error ?? "Input event rejected.");
          return;
        }
        if (data.session) setSession(data.session);
      } catch (error) {
        setLocalError(
          error instanceof Error ? error.message : "Failed to send input.",
        );
      } finally {
        setSendingInput(false);
      }
    },
    [artifactId, session],
  );

  const toggleControl = async (nextControl: RemoteBrowserControl) => {
    setLocalError(null);
    try {
      const response = await fetch("/api/canvas/browser/session", {
        body: JSON.stringify({
          action: "set_control",
          artifactId,
          control: nextControl,
        }),
        headers: { "Content-Type": "application/json" },
        method: "POST",
      });
      const data = (await response.json()) as {
        readonly session?: RemoteBrowserPublicState;
        readonly error?: string;
      };
      if (!response.ok || !data.session) {
        setLocalError(data.error ?? "Failed to update control state.");
        return;
      }
      setSession(data.session);
      if (nextControl === "user") {
        viewportRef.current?.focus();
      }
    } catch (error) {
      setLocalError(
        error instanceof Error ? error.message : "Failed to switch control.",
      );
    }
  };

  const handleDisconnect = async () => {
    setDisconnected(true);
    try {
      await fetch(
        `/api/canvas/browser/session?artifactId=${encodeURIComponent(artifactId)}`,
        { method: "DELETE" },
      );
    } catch {
      // ignore disconnect error
    }
    setSession((prev) => (prev ? { ...prev, status: "closed" } : null));
  };

  const getNormalizedPoint = (event: MouseEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const x = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
    const y = Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height));
    return { x, y };
  };

  const handlePointerClick = (event: MouseEvent<HTMLDivElement>) => {
    if (session?.control !== "user") return;
    viewportRef.current?.focus();
    const point = getNormalizedPoint(event);
    if (point) {
      void sendInput({ kind: "click", x: point.x, y: point.y });
    }
  };

  const handlePointerDoubleClick = (event: MouseEvent<HTMLDivElement>) => {
    if (session?.control !== "user") return;
    const point = getNormalizedPoint(event);
    if (point) {
      void sendInput({ kind: "dblclick", x: point.x, y: point.y });
    }
  };

  const handleWheel = (event: WheelEvent<HTMLDivElement>) => {
    if (session?.control !== "user") return;
    const clamped = Math.max(-5000, Math.min(5000, Math.round(event.deltaY)));
    void sendInput({ kind: "scroll", deltaY: clamped });
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (session?.control !== "user") return;
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const key = event.key === " " ? "Space" : event.key;
    if (
      SPECIAL_KEY_SET.has(key) ||
      (key.length === 1 && key.charCodeAt(0) >= 0x20 && key.charCodeAt(0) <= 0x7e)
    ) {
      event.preventDefault();
      void sendInput({ kind: "key", key });
    }
  };

  const handleQuickTypeSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const value = quickText;
    if (!value) return;
    setQuickText("");
    void sendInput({ kind: "type", text: value });
  };

  const userHasControl = session?.control === "user";
  const status = session?.status ?? (connecting ? "connecting" : "idle");
  const consoleErrors = session?.consoleErrors ?? [];
  const hasFrame =
    Boolean(session?.lastFrameDataUrl) &&
    /^data:image\/(?:png|jpeg|webp);base64,/i.test(
      session?.lastFrameDataUrl ?? "",
    );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* Remote control header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 bg-muted/25 px-3 py-1.5 text-xs">
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge
            className={cn(
              "gap-1 text-[10px]",
              status === "connected" && "border-emerald-500/40 text-emerald-700 dark:text-emerald-300",
              status === "paused_for_user" && "border-amber-500/40 text-amber-700 dark:text-amber-300",
            )}
            variant={status === "error" ? "destructive" : "outline"}
          >
            <span
              className={cn(
                "size-1.5 rounded-full",
                status === "connected" && "bg-emerald-500",
                status === "paused_for_user" && "bg-amber-500",
                status === "connecting" && "animate-pulse bg-sky-500",
                status === "error" && "bg-destructive",
                (status === "idle" || status === "closed") && "bg-muted-foreground",
              )}
            />
            {STATUS_LABELS[status]}
          </Badge>

          {session?.backend ? (
            <Badge className="text-[10px]" variant="outline">
              {session.backend === "docker" ? "Docker Playwright" : "Hyper-V / MXC"}
            </Badge>
          ) : null}

          {session?.sandboxId ? (
            <Badge className="font-mono text-[10px]" variant="secondary">
              {session.sandboxId}
            </Badge>
          ) : null}

          <button
            className={cn(
              "inline-flex cursor-pointer items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium transition-colors disabled:opacity-50",
              userHasControl
                ? "border-amber-500/50 bg-amber-500/15 text-amber-800 dark:text-amber-200"
                : "border-border bg-background text-foreground hover:bg-muted",
            )}
            disabled={!session || status === "closed" || status === "error"}
            onClick={() => void toggleControl(userHasControl ? "eve" : "user")}
            type="button"
          >
            {userHasControl ? (
              <>
                <HandIcon className="size-3" />
                You have control · Hand back to eve
              </>
            ) : (
              <>
                <SparklesIcon className="size-3" />
                eve driving · Take control
              </>
            )}
          </button>
        </div>

        <div className="flex items-center gap-1">
          <Button
            className="h-6 text-[11px]"
            disabled={!hasFrame}
            onClick={() =>
              onPinSnapshot({
                screenshotDataUrl: session?.lastFrameDataUrl,
                sandboxId: session?.sandboxId,
                url: session?.url,
                consoleErrors,
              })
            }
            size="xs"
            type="button"
            variant="outline"
          >
            <CameraIcon className="size-3" />
            Pin Snapshot
          </Button>
          {status === "closed" || status === "error" ? (
            <Button
              className="h-6 text-[11px]"
              disabled={connecting}
              onClick={() => void startSession()}
              size="xs"
              type="button"
              variant="secondary"
            >
              <PlugZapIcon className="size-3" />
              Reconnect
            </Button>
          ) : (
            <Button
              aria-label="Disconnect remote browser"
              className="h-6 text-[11px]"
              onClick={() => void handleDisconnect()}
              size="xs"
              type="button"
              variant="ghost"
            >
              <UnplugIcon className="size-3" />
            </Button>
          )}
        </div>
      </div>

      {session?.fallbackNotice && status !== "error" ? (
        <div className="border-b border-sky-500/30 bg-sky-500/10 px-3 py-1.5 text-[11px] text-sky-800 dark:text-sky-200">
          {session.fallbackNotice}
        </div>
      ) : null}

      {localError ? (
        <div className="border-b border-destructive/40 bg-destructive/10 px-3 py-1.5 text-xs text-destructive">
          {localError}
        </div>
      ) : null}

      {/* Frame viewport */}
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center overflow-auto bg-muted/30 p-3">
        {hasFrame ? (
          <div
            className={cn(
              "relative w-full max-w-4xl overflow-hidden rounded-lg border bg-black shadow-sm outline-none",
              userHasControl
                ? "cursor-crosshair border-amber-500/70 ring-2 ring-amber-500/20"
                : "border-border",
            )}
            onClick={handlePointerClick}
            onDoubleClick={handlePointerDoubleClick}
            onKeyDown={handleKeyDown}
            onWheel={handleWheel}
            ref={viewportRef}
            tabIndex={0}
          >
            <img
              alt="Remote sandbox browser viewport"
              className="block h-auto w-full select-none object-contain"
              draggable={false}
              src={session?.lastFrameDataUrl}
            />
            {sendingInput ? (
              <div className="pointer-events-none absolute right-2 top-2 rounded bg-background/85 px-1.5 py-0.5 text-[10px] text-muted-foreground shadow-xs">
                <Loader2Icon className="inline size-3 animate-spin" />
              </div>
            ) : null}
          </div>
        ) : connecting ? (
          <div className="flex flex-col items-center gap-2 text-center text-xs text-muted-foreground">
            <Loader2Icon className="size-6 animate-spin" />
            <p>Connecting to isolated remote sandbox…</p>
          </div>
        ) : status === "error" ? (
          <div className="max-w-lg space-y-3 rounded-lg border border-border bg-card p-5 text-center shadow-xs">
            <AlertTriangleIcon className="mx-auto size-6 text-amber-500" />
            <div className="space-y-1.5">
              <p className="text-sm font-medium text-foreground">
                Remote sandbox unavailable
              </p>
              <p className="rounded-md border border-border/70 bg-muted/40 px-3 py-2 text-left font-mono text-[11px] leading-relaxed text-muted-foreground break-words">
                {session?.error ??
                  "No Hyper-V / MXC or local Docker Playwright sandbox responded."}
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2">
              <Button onClick={onSwitchToPreview} size="xs" type="button">
                Switch to Preview
              </Button>
              <Button
                onClick={onSwitchToSnapshot}
                size="xs"
                type="button"
                variant="secondary"
              >
                Switch to Snapshot
              </Button>
              <Button
                onClick={() => void startSession()}
                size="xs"
                type="button"
                variant="outline"
              >
                Retry
              </Button>
              <Button asChild size="xs" variant="ghost">
                <Link href="/settings">Open /settings</Link>
              </Button>
            </div>
          </div>
        ) : (
          <div className="space-y-2 text-center text-xs text-muted-foreground">
            <p>Remote browser disconnected.</p>
            <Button
              onClick={() => void startSession()}
              size="xs"
              type="button"
              variant="secondary"
            >
              Connect
            </Button>
          </div>
        )}
      </div>

      {/* Direct-to-sandbox typing bar (credentials never touch chat logs) */}
      {userHasControl && status !== "closed" && status !== "error" ? (
        <form
          className="flex shrink-0 flex-wrap items-center gap-1.5 border-t border-border/70 bg-amber-500/5 px-3 py-1.5"
          onSubmit={handleQuickTypeSubmit}
        >
          <Input
            aria-label="Send text directly to sandbox"
            className="h-7 min-w-40 flex-1 bg-background text-xs"
            onChange={(event) => setQuickText(event.target.value)}
            placeholder="Type directly into sandbox (never sent to chat)…"
            value={quickText}
          />
          <Button
            className="h-7 text-[11px]"
            disabled={!quickText || sendingInput}
            size="xs"
            type="submit"
            variant="secondary"
          >
            <SendIcon className="size-3" />
            Type
          </Button>
          <span className="hidden text-[10px] text-muted-foreground xl:inline">
            Direct to sandbox — credentials are never sent to chat.
          </span>
        </form>
      ) : null}

      {/* Collapsible console errors drawer */}
      <div className="shrink-0 border-t border-border/60 bg-background">
        <button
          className="flex w-full cursor-pointer items-center justify-between px-3 py-1 text-[11px] text-muted-foreground hover:bg-muted/40"
          onClick={() => setConsoleOpen((prev) => !prev)}
          type="button"
        >
          <span>Console errors ({consoleErrors.length})</span>
          {consoleOpen ? (
            <ChevronDownIcon className="size-3.5" />
          ) : (
            <ChevronUpIcon className="size-3.5" />
          )}
        </button>
        {consoleOpen ? (
          <div className="max-h-28 overflow-y-auto border-t border-border/50 bg-muted/20 px-3 py-1.5 font-mono text-[11px]">
            {consoleErrors.length === 0 ? (
              <p className="text-muted-foreground">No console errors captured.</p>
            ) : (
              consoleErrors.map((err, idx) => (
                <p className="truncate py-0.5 text-destructive" key={`${idx}-${err.slice(0, 12)}`}>
                  {err}
                </p>
              ))
            )}
          </div>
        ) : null}
      </div>
    </div>
  );
}
