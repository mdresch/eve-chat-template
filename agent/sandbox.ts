import { DefaultSandbox, defineSandbox } from "eve/sandbox";
import { recordChatSandboxContainer } from "@/lib/db/queries";

// DefaultSandbox picks Vercel Sandbox when deployed on Vercel
// (`process.env.VERCEL` is set — Docker can't run in Vercel's build or
// runtime environments), Docker when reachable, and just-bash in development.
export const environment = DefaultSandbox.environment();

function readSandboxContainerId(sandbox: unknown): string | undefined {
  if (!sandbox || typeof sandbox !== "object") {
    return undefined;
  }
  const record = sandbox as Record<string, unknown>;
  for (const key of ["id", "containerName", "containerId"]) {
    const value = record[key];
    if (typeof value === "string" && value.trim().length > 0) {
      return value;
    }
  }
  return undefined;
}

export default defineSandbox(async ({ session }) => {
  const sandbox = await environment.open();

  // Record the container name as soon as the sandbox opens, not only when
  // the model happens to call bash (agent/tools/bash.ts does the same
  // recording there, redundantly, for sessions that reuse an existing
  // sandbox without going through the selector again). Only meaningful on the
  // Docker path: Vercel Sandbox has no attachable local container.
  const containerName = readSandboxContainerId(sandbox);
  if (!process.env.VERCEL && containerName) {
    void recordChatSandboxContainer({
      containerName,
      sessionId: session.parent?.rootSessionId ?? session.id,
    }).catch((error) => {
      console.warn("Failed to record sandbox container name", error);
    });
  }

  return sandbox;
});
