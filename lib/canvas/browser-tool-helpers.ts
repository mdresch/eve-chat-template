import {
  getRemoteBrowserSession,
  startOrAttachRemoteBrowserSession,
} from "./remote-browser-server";
import type { BrowserCanvasContent } from "./types";
import {
  checkpointArtifactVersion,
  getArtifactWithVersions,
} from "@/lib/db/artifacts";

export type BrowserToolPausedResult = {
  readonly paused: true;
  readonly control: "user";
  readonly artifactId: string;
  readonly message: string;
};

export async function requireBrowserArtifactForTool(
  userId: string | undefined,
  artifactId: string,
) {
  if (!userId || userId === "anonymous" || userId === "local-dev") {
    throw new Error("A signed-in user is required to control the browser canvas.");
  }
  const artifact = await getArtifactWithVersions(userId, artifactId);
  if (!artifact) {
    throw new Error("Browser artifact not found.");
  }
  if (artifact.kind !== "browser") {
    throw new Error(`Artifact "${artifactId}" is not a browser canvas.`);
  }
  const activeVersion =
    artifact.versions.find((v) => v.id === artifact.activeVersionId) ??
    artifact.versions[0];
  if (!activeVersion) {
    throw new Error("Browser artifact has no active version.");
  }
  return {
    userId,
    artifact,
    content: activeVersion.content as BrowserCanvasContent,
  };
}

export function checkPausedForUser(
  userId: string,
  artifactId: string,
): BrowserToolPausedResult | null {
  const session = getRemoteBrowserSession(userId, artifactId);
  if (session && session.control === "user" && session.status !== "closed") {
    return {
      paused: true,
      control: "user",
      artifactId,
      message:
        "User currently has control of the remote browser. Wait until control is handed back to eve.",
    };
  }
  return null;
}

export async function ensureBrowserSessionForTool(params: {
  readonly userId: string;
  readonly chatId: string;
  readonly artifactId: string;
  readonly content: BrowserCanvasContent;
  readonly title: string;
}) {
  return startOrAttachRemoteBrowserSession({
    userId: params.userId,
    chatId: params.chatId,
    artifactId: params.artifactId,
    url: params.content.url,
    title: params.content.title ?? params.title,
    sandboxId: params.content.sandboxId,
  });
}

export async function checkpointBrowserArtifactUpdate(params: {
  readonly userId: string;
  readonly artifactId: string;
  readonly content: BrowserCanvasContent;
  readonly summary: string;
}) {
  const updated = await checkpointArtifactVersion(params.userId, {
    artifactId: params.artifactId,
    content: params.content,
    author: "eve",
    summary: params.summary,
  });
  return {
    artifactId: updated.id,
    chatId: updated.chatId,
    kind: updated.kind,
    title: updated.title,
    versionNumber: updated.versions[0]?.versionNumber ?? 1,
    summary: updated.versions[0]?.summary ?? params.summary,
  };
}

export function extractMarkdownTables(markdown: string): string[] {
  const lines = markdown.split(/\r?\n/);
  const tables: string[] = [];
  let current: string[] = [];
  for (const line of lines) {
    if (line.trim().startsWith("|") && line.trim().endsWith("|")) {
      current.push(line);
    } else if (current.length > 0) {
      if (current.length >= 2) tables.push(current.join("\n"));
      current = [];
    }
  }
  if (current.length >= 2) tables.push(current.join("\n"));
  return tables;
}
