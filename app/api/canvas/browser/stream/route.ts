import {
  getRemoteBrowserSession,
  refreshRemoteBrowserFrame,
} from "@/lib/canvas/remote-browser-server";
import { REMOTE_BROWSER_IDLE_TIMEOUT_MS } from "@/lib/canvas/remote-browser";
import { getArtifactWithVersions } from "@/lib/db/artifacts";
import { getServerViewer } from "@/lib/session";
import { getSetupStatus } from "@/lib/setup";

const ACTIVE_INTERVAL_MS = 1_500;
const IDLE_INTERVAL_MS = 4_000;
const IDLE_THRESHOLD_MS = 15_000;

export async function GET(request: Request) {
  const setupStatus = await getSetupStatus();
  if (!setupStatus.appReady) {
    return new Response("App setup incomplete.", { status: 503 });
  }

  const viewer = await getServerViewer(setupStatus);
  if (!viewer) {
    return new Response("Sign in required.", { status: 401 });
  }

  const artifactId = new URL(request.url).searchParams.get("artifactId")?.trim() ?? "";
  if (!artifactId) {
    return new Response("artifactId is required.", { status: 400 });
  }

  const artifact = await getArtifactWithVersions(viewer.id, artifactId);
  if (!artifact || artifact.kind !== "browser") {
    return new Response("Browser artifact not found.", { status: 404 });
  }

  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    start(controller) {
      let closed = false;
      let timer: ReturnType<typeof setTimeout> | null = null;

      const cleanup = () => {
        if (closed) return;
        closed = true;
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
        try {
          controller.close();
        } catch {
          // already closed
        }
      };

      const sendState = (state: unknown) => {
        if (closed) return;
        try {
          controller.enqueue(
            encoder.encode(`event: state\ndata: ${JSON.stringify(state)}\n\n`),
          );
        } catch {
          cleanup();
        }
      };

      const tick = async () => {
        if (closed) return;
        const current = getRemoteBrowserSession(viewer.id, artifactId);
        if (!current || current.status === "closed") {
          sendState({ status: "closed", artifactId });
          cleanup();
          return;
        }

        const idleForMs = Date.now() - current.lastActivityAt;
        if (idleForMs > REMOTE_BROWSER_IDLE_TIMEOUT_MS) {
          sendState({ ...current, status: "closed" });
          cleanup();
          return;
        }

        const nextState =
          current.status === "connected" || current.status === "paused_for_user"
            ? (await refreshRemoteBrowserFrame(viewer.id, artifactId)) ?? current
            : current;
        sendState(nextState);

        if (closed) return;
        const delay = idleForMs > IDLE_THRESHOLD_MS ? IDLE_INTERVAL_MS : ACTIVE_INTERVAL_MS;
        timer = setTimeout(() => {
          void tick();
        }, delay);
      };

      request.signal.addEventListener("abort", cleanup, { once: true });

      const initial = getRemoteBrowserSession(viewer.id, artifactId);
      if (initial) {
        sendState(initial);
      } else {
        sendState({ status: "idle", artifactId });
      }

      timer = setTimeout(() => {
        void tick();
      }, ACTIVE_INTERVAL_MS);
    },
  });

  return new Response(stream, {
    headers: {
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "Content-Type": "text/event-stream; charset=utf-8",
    },
  });
}
