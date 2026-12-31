import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { CITATION_FEEDBACK_REASONS } from "@/lib/chat/citations";
import {
  appendExecutionAuditEvent,
  isAuditSchemaMissingError,
} from "@/lib/db/audit";
import { getServerViewer } from "@/lib/session";
import { getSetupStatus } from "@/lib/setup";

const feedbackSchema = z.object({
  chatId: z.string().min(1).max(160).optional(),
  workspaceId: z.string().min(1).max(160).optional(),
  messageId: z.string().min(1).max(200),
  sourceId: z.string().min(1).max(300),
  sourceKind: z.enum(["attachment", "artifact", "folder", "web"]),
  artifactId: z.string().min(1).max(160).optional(),
  attachmentId: z.string().min(1).max(160).optional(),
  reason: z.enum(CITATION_FEEDBACK_REASONS),
  note: z.string().trim().max(500).optional(),
});

export async function POST(request: Request) {
  const setupStatus = await getSetupStatus();
  if (!setupStatus.appReady) {
    return NextResponse.json({ error: "App not ready." }, { status: 503 });
  }

  const viewer = await getServerViewer(setupStatus);
  if (!viewer) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = feedbackSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid feedback payload." },
      { status: 400 },
    );
  }

  const input = parsed.data;
  const actionDigest = createHash("sha256")
    .update(
      JSON.stringify({
        userId: viewer.id,
        messageId: input.messageId,
        sourceId: input.sourceId,
        reason: input.reason,
      }),
    )
    .digest("hex");

  try {
    await appendExecutionAuditEvent({
      eventName: "citation.feedback",
      tenantId: viewer.id,
      workspaceId: input.workspaceId ?? null,
      actorType: "human",
      actorId: viewer.id,
      policyId: "retrieval-feedback",
      policyVersion: "1",
      verdict: "allow",
      riskClass: "read_only",
      actionDigest,
      provider: "policy",
      isolationClass: "trusted_internal",
      retrievalDocIds: [input.sourceId],
      toolOrCmd: "citation_feedback",
      target: input.sourceId,
      affectedResources: [
        {
          messageId: input.messageId,
          chatId: input.chatId ?? null,
          sourceKind: input.sourceKind,
          artifactId: input.artifactId ?? null,
          attachmentId: input.attachmentId ?? null,
          reason: input.reason,
          note: input.note ?? null,
        },
      ],
      status: "completed",
      credentialRevoked: "confirmed",
      sandboxDeleted: "confirmed",
    });
  } catch (error) {
    if (isAuditSchemaMissingError(error)) {
      return NextResponse.json({ ok: true, recorded: false, reason: "audit_table_missing" });
    }
    throw error;
  }

  return NextResponse.json({ ok: true, recorded: true });
}
