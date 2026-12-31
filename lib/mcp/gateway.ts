import {
  appendExecutionAuditEvent,
  isAuditSchemaMissingError,
} from "@/lib/db/audit";
import {
  DEFAULT_MCP_SERVER_REGISTRY,
  evaluateMcpGatewayRequest,
  validateOAuth21ResourceServer,
  type McpGatewayDecision,
  type McpServerConfig,
  type OAuth21TokenClaims,
} from "@/lib/mcp/gateway-policy";

export type GovernedMcpServerStatus = McpServerConfig & {
  readonly oauthCompliant: boolean;
  readonly oauthErrors: readonly string[];
  readonly workspaceAllowed: boolean;
};

export function listGovernedMcpServers(
  workspaceAllowedConnections?: readonly string[] | null,
  registry: readonly McpServerConfig[] = DEFAULT_MCP_SERVER_REGISTRY,
): GovernedMcpServerStatus[] {
  const allowedSet = Array.isArray(workspaceAllowedConnections)
    ? new Set(workspaceAllowedConnections.map((c) => c.toLowerCase()))
    : null;

  return registry.map((server) => {
    const oauth = validateOAuth21ResourceServer(server);
    return {
      ...server,
      oauthCompliant: oauth.ok,
      oauthErrors: oauth.errors,
      workspaceAllowed: allowedSet ? allowedSet.has(server.id.toLowerCase()) : true,
    };
  });
}

async function safeAuditMcpDecision(input: {
  readonly tenantId: string;
  readonly workspaceId?: string | null;
  readonly runId?: string | null;
  readonly actorType: "human" | "agent" | "workflow" | "sync";
  readonly actorId: string;
  readonly decision: McpGatewayDecision;
  readonly status: "completed" | "blocked" | "challenge" | "failed";
  readonly approvalId?: string | null;
  readonly approverId?: string | null;
}): Promise<void> {
  try {
    await appendExecutionAuditEvent({
      eventName: `mcp.gateway.${input.decision.verdict}`,
      tenantId: input.tenantId,
      workspaceId: input.workspaceId ?? null,
      runId: input.runId ?? null,
      actorType: input.actorType,
      actorId: input.actorId,
      policyId: "mcp-gateway-oauth21",
      policyVersion: "1",
      verdict: input.decision.verdict,
      riskClass: input.decision.isWrite ? "network_egress" : "read_only",
      approvalId: input.approvalId ?? null,
      approverId: input.approverId ?? null,
      actionDigest: input.decision.actionDigest,
      provider: "policy",
      isolationClass: "trusted_internal",
      toolOrCmd: `${input.decision.serverId}:${input.decision.toolName}`,
      target: input.decision.endpointUrl ?? input.decision.serverId,
      sanitizedArgsRef: JSON.stringify(input.decision.sanitizedArgs).slice(0, 900),
      status: input.status,
      credentialRevoked: "confirmed",
      sandboxDeleted: "confirmed",
    });
  } catch (error) {
    if (isAuditSchemaMissingError(error)) {
      return;
    }
    console.warn("Failed to append MCP gateway audit event:", error);
  }
}

export async function invokeGovernedMcpCall<T = unknown>(
  ctx: {
    readonly tenantId: string;
    readonly workspaceId?: string | null;
    readonly runId?: string | null;
    readonly actorType: "human" | "agent" | "workflow" | "sync";
    readonly actorId: string;
  },
  req: {
    readonly serverId: string;
    readonly toolName: string;
    readonly args: Readonly<Record<string, unknown>>;
    readonly workspaceAllowedConnections?: readonly string[] | null;
    readonly preferReadOnly?: boolean;
    readonly approvedDigest?: string | null;
    readonly approvalId?: string | null;
    readonly approverId?: string | null;
    readonly tokenClaims?: OAuth21TokenClaims;
    readonly execute?: (endpointUrl: string) => Promise<T>;
  },
): Promise<{
  readonly decision: McpGatewayDecision;
  readonly executed: boolean;
  readonly result?: T;
}> {
  const decision = evaluateMcpGatewayRequest({
    serverId: req.serverId,
    toolName: req.toolName,
    args: req.args,
    workspaceAllowedConnections: req.workspaceAllowedConnections,
    preferReadOnly: req.preferReadOnly,
    approvedDigest: req.approvedDigest,
    tokenClaims: req.tokenClaims,
  });

  if (decision.verdict !== "allow") {
    await safeAuditMcpDecision({
      tenantId: ctx.tenantId,
      workspaceId: ctx.workspaceId,
      runId: ctx.runId,
      actorType: ctx.actorType,
      actorId: ctx.actorId,
      decision,
      status: decision.verdict === "challenge" ? "challenge" : "blocked",
    });
    return { decision, executed: false };
  }

  if (!req.execute || !decision.endpointUrl) {
    await safeAuditMcpDecision({
      tenantId: ctx.tenantId,
      workspaceId: ctx.workspaceId,
      runId: ctx.runId,
      actorType: ctx.actorType,
      actorId: ctx.actorId,
      decision,
      status: "completed",
      approvalId: req.approvalId,
      approverId: req.approverId,
    });
    return { decision, executed: false };
  }

  try {
    const result = await req.execute(decision.endpointUrl);
    await safeAuditMcpDecision({
      tenantId: ctx.tenantId,
      workspaceId: ctx.workspaceId,
      runId: ctx.runId,
      actorType: ctx.actorType,
      actorId: ctx.actorId,
      decision,
      status: "completed",
      approvalId: req.approvalId,
      approverId: req.approverId,
    });
    return { decision, executed: true, result };
  } catch (error) {
    await safeAuditMcpDecision({
      tenantId: ctx.tenantId,
      workspaceId: ctx.workspaceId,
      runId: ctx.runId,
      actorType: ctx.actorType,
      actorId: ctx.actorId,
      decision,
      status: "failed",
      approvalId: req.approvalId,
      approverId: req.approverId,
    });
    throw error;
  }
}
