import { NextResponse } from "next/server";
import { z } from "zod";
import { decideImprovementProposal } from "@/lib/db/improvement";
import { getServerViewer } from "@/lib/session";
import { getSetupStatus } from "@/lib/setup";

const decisionSchema = z.object({
  action: z.enum([
    "approve_to_memory",
    "approve_create_draft",
    "promote_experiment",
    "graduate_winner",
    "reject",
  ]),
  experimentTrafficPct: z.number().min(1).max(100).optional(),
});

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const setupStatus = await getSetupStatus();
  if (!setupStatus.appReady) {
    return NextResponse.json({ error: "App not ready." }, { status: 503 });
  }
  const viewer = await getServerViewer(setupStatus);
  if (!viewer) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const { id } = await context.params;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = decisionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid decision payload." },
      { status: 400 },
    );
  }

  try {
    const proposal = await decideImprovementProposal(
      viewer.id,
      id,
      parsed.data,
    );
    return NextResponse.json({ proposal });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to update proposal.";
    const status = /not found/i.test(message) ? 404 : 400;
    return NextResponse.json({ error: message }, { status });
  }
}
