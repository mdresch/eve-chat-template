import { NextResponse } from "next/server";
import {
  isAuditSchemaMissingError,
  listExecutionAuditEvents,
  verifyTenantAuditChain,
} from "@/lib/db/audit";
import { getExecutionProviderCapabilities } from "@/lib/execution/service";
import {
  EXECUTION_POLICY_VERDICTS,
  EXECUTION_RISK_CLASSES,
  type ExecutionPolicyVerdict,
  type ExecutionRiskClass,
} from "@/lib/execution/types";
import { getServerViewer } from "@/lib/session";
import { getSetupStatus } from "@/lib/setup";

function isRiskClass(value: string | null): value is ExecutionRiskClass {
  return (
    value !== null &&
    (EXECUTION_RISK_CLASSES as readonly string[]).includes(value)
  );
}

function isVerdict(value: string | null): value is ExecutionPolicyVerdict {
  return (
    value !== null &&
    (EXECUTION_POLICY_VERDICTS as readonly string[]).includes(value)
  );
}

export async function GET(request: Request) {
  const setupStatus = await getSetupStatus();
  if (!setupStatus.appReady) {
    return NextResponse.json({ events: [] }, { status: 503 });
  }
  const viewer = await getServerViewer(setupStatus);
  if (!viewer) {
    return NextResponse.json({ events: [] }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const workspaceId = searchParams.get("workspaceId")?.trim() || undefined;
  const provider = searchParams.get("provider")?.trim() || undefined;
  const riskClassParam = searchParams.get("riskClass");
  const verdictParam = searchParams.get("verdict");
  const rawLimit = Number(searchParams.get("limit") ?? 50);
  const limit = Number.isFinite(rawLimit) ? rawLimit : 50;
  const verify = searchParams.get("verify") === "true";

  try {
    const [events, capabilities] = await Promise.all([
      listExecutionAuditEvents(viewer.id, {
        workspaceId,
        provider,
        riskClass: isRiskClass(riskClassParam) ? riskClassParam : undefined,
        verdict: isVerdict(verdictParam) ? verdictParam : undefined,
        limit,
      }),
      getExecutionProviderCapabilities(),
    ]);

    if (verify) {
      const { verification, latestAnchor } = await verifyTenantAuditChain(
        viewer.id,
      );
      return NextResponse.json({
        events,
        capabilities,
        verification,
        latestAnchor,
      });
    }

    return NextResponse.json({ events, capabilities });
  } catch (error) {
    if (isAuditSchemaMissingError(error)) {
      return NextResponse.json({
        events: [],
        capabilities: await getExecutionProviderCapabilities(),
      });
    }
    throw error;
  }
}
