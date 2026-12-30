import { NextResponse } from "next/server";
import { z } from "zod";
import {
  closeRemoteBrowserSession,
  getRemoteBrowserSession,
  navigateRemoteBrowserSession,
  setRemoteBrowserControl,
  startOrAttachRemoteBrowserSession,
} from "@/lib/canvas/remote-browser-server";
import type { BrowserCanvasContent } from "@/lib/canvas/types";
import { getArtifactWithVersions } from "@/lib/db/artifacts";
import { getServerViewer } from "@/lib/session";
import { getSetupStatus } from "@/lib/setup";

const postSchema = z.object({
  action: z.enum(["start", "set_control", "navigate"]).default("start"),
  artifactId: z.string().min(1),
  url: z.string().max(2_048).optional(),
  sandboxId: z.string().max(120).optional(),
  control: z.enum(["eve", "user"]).optional(),
});

async function requireBrowserArtifact(artifactId: string) {
  const setupStatus = await getSetupStatus();
  if (!setupStatus.appReady) {
    return {
      error: NextResponse.json({ error: "App setup incomplete." }, { status: 503 }),
    };
  }
  const viewer = await getServerViewer(setupStatus);
  if (!viewer) {
    return {
      error: NextResponse.json({ error: "Sign in required." }, { status: 401 }),
    };
  }
  const artifact = await getArtifactWithVersions(viewer.id, artifactId);
  if (!artifact) {
    return {
      error: NextResponse.json({ error: "Artifact not found." }, { status: 404 }),
    };
  }
  if (artifact.kind !== "browser") {
    return {
      error: NextResponse.json(
        { error: "Artifact is not a browser canvas." },
        { status: 400 },
      ),
    };
  }
  return { viewer, artifact };
}

export async function GET(request: Request) {
  const artifactId = new URL(request.url).searchParams.get("artifactId")?.trim() ?? "";
  if (!artifactId) {
    return NextResponse.json({ error: "artifactId is required." }, { status: 400 });
  }
  const ctx = await requireBrowserArtifact(artifactId);
  if ("error" in ctx) return ctx.error;

  const session = getRemoteBrowserSession(ctx.viewer.id, artifactId);
  return NextResponse.json({ session });
}

export async function POST(request: Request) {
  const rawBody = await request.json().catch(() => null);
  const parsed = postSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid remote browser session request." },
      { status: 400 },
    );
  }

  const ctx = await requireBrowserArtifact(parsed.data.artifactId);
  if ("error" in ctx) return ctx.error;

  if (parsed.data.action === "set_control") {
    if (!parsed.data.control) {
      return NextResponse.json(
        { error: "control ('eve' | 'user') is required." },
        { status: 400 },
      );
    }
    const updated = setRemoteBrowserControl(
      ctx.viewer.id,
      parsed.data.artifactId,
      parsed.data.control,
    );
    if (!updated) {
      return NextResponse.json(
        { error: "No active remote browser session found." },
        { status: 404 },
      );
    }
    return NextResponse.json({ session: updated });
  }

  if (parsed.data.action === "navigate") {
    if (!parsed.data.url) {
      return NextResponse.json({ error: "url is required." }, { status: 400 });
    }
    const nav = await navigateRemoteBrowserSession(
      ctx.viewer.id,
      parsed.data.artifactId,
      parsed.data.url,
    );
    if (!nav.ok) {
      return NextResponse.json({ error: nav.error }, { status: nav.status });
    }
    return NextResponse.json({ session: nav.session });
  }

  const activeVer =
    ctx.artifact.versions.find((v) => v.id === ctx.artifact.activeVersionId) ??
    ctx.artifact.versions[0];
  const content = activeVer?.content as BrowserCanvasContent | undefined;

  const session = await startOrAttachRemoteBrowserSession({
    userId: ctx.viewer.id,
    chatId: ctx.artifact.chatId ?? "",
    artifactId: ctx.artifact.id,
    url: parsed.data.url ?? content?.url ?? "",
    title: content?.title ?? ctx.artifact.title,
    sandboxId: parsed.data.sandboxId ?? content?.sandboxId,
  });

  return NextResponse.json({ session });
}

export async function DELETE(request: Request) {
  const urlArtifactId = new URL(request.url).searchParams.get("artifactId")?.trim();
  const body = urlArtifactId ? null : await request.json().catch(() => null);
  const artifactId =
    urlArtifactId ||
    (body && typeof body === "object" && "artifactId" in body && typeof body.artifactId === "string"
      ? body.artifactId.trim()
      : "");

  if (!artifactId) {
    return NextResponse.json({ error: "artifactId is required." }, { status: 400 });
  }

  const ctx = await requireBrowserArtifact(artifactId);
  if ("error" in ctx) return ctx.error;

  const closed = closeRemoteBrowserSession(ctx.viewer.id, artifactId);
  return NextResponse.json({ closed });
}
