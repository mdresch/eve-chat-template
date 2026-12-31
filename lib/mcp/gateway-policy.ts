import { createHash } from "node:crypto";
import { redactSecrets } from "../execution/policy.ts";

export const MCP_AUTH_MODES = [
  "pre_registered_client",
  "client_id_metadata_document",
  "vercel_connect",
  "dcr_deprecated",
] as const;
export type McpAuthMode = (typeof MCP_AUTH_MODES)[number];

export type McpServerConfig = {
  readonly id: string;
  readonly label: string;
  readonly provider: "vercel-connect" | "remote-mcp";
  readonly endpointUrl: string;
  readonly readonlyEndpointUrl?: string;
  readonly authMode: McpAuthMode;
  readonly protectedResourceMetadataUrl?: string;
  readonly expectedAudience?: string;
  readonly allowTokenPassthrough?: boolean;
  readonly allowListed: boolean;
  readonly writeToolsOverride?: readonly string[];
  readonly readOnlyToolsOverride?: readonly string[];
};

export type OAuth21TokenClaims = {
  readonly aud?: string | readonly string[];
  readonly iss?: string;
  readonly exp?: number;
};

export type OAuth21ValidationResult = {
  readonly ok: boolean;
  readonly errors: readonly string[];
};

export type McpGatewayRequest = {
  readonly serverId: string;
  readonly toolName: string;
  readonly args: Readonly<Record<string, unknown>>;
  readonly workspaceAllowedConnections?: readonly string[] | null;
  readonly preferReadOnly?: boolean;
  readonly approvedDigest?: string | null;
  readonly tokenClaims?: OAuth21TokenClaims;
  readonly serverRegistry?: readonly McpServerConfig[];
};

export type McpGatewayDecision = {
  readonly verdict: "allow" | "challenge" | "deny";
  readonly serverId: string;
  readonly toolName: string;
  readonly endpointUrl: string | null;
  readonly isWrite: boolean;
  readonly requiresApproval: boolean;
  readonly actionDigest: string;
  readonly sanitizedArgs: Readonly<Record<string, unknown>>;
  readonly reason: string;
};

export const DEFAULT_MCP_SERVER_REGISTRY: readonly McpServerConfig[] = [
  {
    id: "linear",
    label: "Linear",
    provider: "vercel-connect",
    endpointUrl: "https://mcp.linear.app/mcp",
    readonlyEndpointUrl: "https://mcp.linear.app/mcp/readonly",
    authMode: "vercel_connect",
    expectedAudience: "https://mcp.linear.app",
    allowListed: true,
  },
  {
    id: "notion",
    label: "Notion",
    provider: "vercel-connect",
    endpointUrl: "https://mcp.notion.com/mcp",
    authMode: "vercel_connect",
    expectedAudience: "https://mcp.notion.com",
    allowListed: true,
  },
  {
    id: "sentry",
    label: "Sentry",
    provider: "vercel-connect",
    endpointUrl: "https://mcp.sentry.dev/mcp",
    authMode: "vercel_connect",
    expectedAudience: "https://mcp.sentry.dev",
    allowListed: true,
  },
  {
    id: "atlassian",
    label: "Atlassian (Jira / Confluence)",
    provider: "vercel-connect",
    endpointUrl: "https://mcp.atlassian.com/v1/sse",
    authMode: "vercel_connect",
    expectedAudience: "https://mcp.atlassian.com",
    allowListed: true,
  },
  {
    id: "shortcut",
    label: "Shortcut",
    provider: "vercel-connect",
    endpointUrl: "https://api.app.shortcut.com/mcp",
    authMode: "vercel_connect",
    expectedAudience: "https://api.app.shortcut.com",
    allowListed: true,
  },
  {
    id: "github",
    label: "GitHub MCP",
    provider: "remote-mcp",
    endpointUrl: "https://api.githubcopilot.com/mcp/",
    authMode: "pre_registered_client",
    protectedResourceMetadataUrl:
      "https://api.githubcopilot.com/.well-known/oauth-protected-resource",
    expectedAudience: "https://api.githubcopilot.com/mcp/",
    allowListed: true,
  },
  {
    id: "azure",
    label: "Azure MCP",
    provider: "remote-mcp",
    endpointUrl: "https://mcp.azure.com/mcp",
    authMode: "client_id_metadata_document",
    protectedResourceMetadataUrl:
      "https://mcp.azure.com/.well-known/oauth-protected-resource",
    expectedAudience: "https://mcp.azure.com",
    allowListed: true,
  },
  {
    id: "azure_devops",
    label: "Azure DevOps MCP",
    provider: "remote-mcp",
    endpointUrl: "https://mcp.dev.azure.com/mcp",
    authMode: "pre_registered_client",
    protectedResourceMetadataUrl:
      "https://mcp.dev.azure.com/.well-known/oauth-protected-resource",
    expectedAudience: "https://mcp.dev.azure.com",
    allowListed: true,
  },
  {
    id: "microsoft_365",
    label: "Microsoft 365 MCP",
    provider: "remote-mcp",
    endpointUrl: "https://mcp.microsoft.com/m365",
    authMode: "pre_registered_client",
    protectedResourceMetadataUrl:
      "https://mcp.microsoft.com/.well-known/oauth-protected-resource",
    expectedAudience: "https://mcp.microsoft.com/m365",
    allowListed: true,
  },
  {
    id: "fabric_sql",
    label: "Fabric / SQL MCP",
    provider: "remote-mcp",
    endpointUrl: "https://mcp.fabric.microsoft.com/sql",
    authMode: "client_id_metadata_document",
    protectedResourceMetadataUrl:
      "https://mcp.fabric.microsoft.com/.well-known/oauth-protected-resource",
    expectedAudience: "https://mcp.fabric.microsoft.com/sql",
    allowListed: true,
  },
];

const WRITE_TOOL_PATTERNS = [
  /^create_/i,
  /^update_/i,
  /^delete_/i,
  /^publish_/i,
  /^post_/i,
  /^merge_/i,
  /^archive_/i,
  /^write_/i,
  /^set_/i,
  /^remove_/i,
  /^assign_/i,
  /^close_/i,
  /^comment/i,
  /^transition/i,
  /^push_/i,
  /^upsert_/i,
];

export function isWriteMcpTool(
  toolName: string,
  server?: McpServerConfig,
): boolean {
  const clean = toolName.trim().toLowerCase();
  if (server?.readOnlyToolsOverride?.some((t) => t.toLowerCase() === clean)) {
    return false;
  }
  if (server?.writeToolsOverride?.some((t) => t.toLowerCase() === clean)) {
    return true;
  }
  return WRITE_TOOL_PATTERNS.some((pattern) => pattern.test(clean));
}

function sanitizeArgs(value: unknown): unknown {
  if (typeof value === "string") {
    return redactSecrets(value);
  }
  if (Array.isArray(value)) {
    return value.map(sanitizeArgs);
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value).sort()) {
      if (/(?:token|secret|password|authorization|api[-_]?key)/i.test(key)) {
        out[key] = "[REDACTED]";
      } else {
        out[key] = sanitizeArgs((value as Record<string, unknown>)[key]);
      }
    }
    return out;
  }
  return value;
}

export function computeMcpActionDigest(input: {
  readonly serverId: string;
  readonly toolName: string;
  readonly args: Readonly<Record<string, unknown>>;
}): string {
  const sanitized = sanitizeArgs(input.args) as Record<string, unknown>;
  const canonical = JSON.stringify({
    serverId: input.serverId.trim().toLowerCase(),
    toolName: input.toolName.trim().toLowerCase(),
    args: sanitized,
  });
  return createHash("sha256").update(canonical).digest("hex");
}

function normalizeAudience(aud: string | readonly string[] | undefined): string[] {
  if (!aud) return [];
  return typeof aud === "string" ? [aud] : [...aud];
}

export function validateOAuth21ResourceServer(
  server: McpServerConfig,
  tokenClaims?: OAuth21TokenClaims,
): OAuth21ValidationResult {
  const errors: string[] = [];

  if (server.authMode === "dcr_deprecated") {
    errors.push(
      "Dynamic Client Registration is deprecated (July 2026 MCP spec); use pre_registered_client or client_id_metadata_document.",
    );
  }

  if (server.allowTokenPassthrough) {
    errors.push(
      "Token passthrough to downstream APIs is prohibited by OAuth 2.1 resource-server policy.",
    );
  }

  if (server.provider === "remote-mcp") {
    if (
      !server.protectedResourceMetadataUrl ||
      !/^https:\/\//i.test(server.protectedResourceMetadataUrl)
    ) {
      errors.push(
        "Remote HTTP MCP server must declare an https:// RFC 9728 protectedResourceMetadataUrl.",
      );
    }
  }

  if (tokenClaims) {
    const expected = (server.expectedAudience || server.endpointUrl).replace(
      /\/+$/,
      "",
    );
    const audiences = normalizeAudience(tokenClaims.aud).map((a) =>
      a.replace(/\/+$/, ""),
    );
    if (audiences.length === 0 || !audiences.includes(expected)) {
      errors.push(
        `Token audience mismatch: expected "${expected}", received "${audiences.join(", ") || "(none)"}".`,
      );
    }
    if (
      typeof tokenClaims.exp === "number" &&
      tokenClaims.exp * 1000 <= Date.now()
    ) {
      errors.push("Access token has expired.");
    }
  }

  return {
    ok: errors.length === 0,
    errors,
  };
}

export function evaluateMcpGatewayRequest(
  req: McpGatewayRequest,
): McpGatewayDecision {
  const registry = req.serverRegistry ?? DEFAULT_MCP_SERVER_REGISTRY;
  const serverId = req.serverId.trim().toLowerCase();
  const toolName = req.toolName.trim();
  const sanitizedArgs = sanitizeArgs(req.args) as Record<string, unknown>;
  const actionDigest = computeMcpActionDigest({
    serverId,
    toolName,
    args: req.args,
  });

  const server = registry.find((s) => s.id.toLowerCase() === serverId);
  if (!server || !server.allowListed) {
    return {
      verdict: "deny",
      serverId,
      toolName,
      endpointUrl: null,
      isWrite: isWriteMcpTool(toolName),
      requiresApproval: false,
      actionDigest,
      sanitizedArgs,
      reason: `MCP server "${serverId}" is not on the gateway allow-list.`,
    };
  }

  if (
    Array.isArray(req.workspaceAllowedConnections) &&
    !req.workspaceAllowedConnections.map((c) => c.toLowerCase()).includes(serverId)
  ) {
    return {
      verdict: "deny",
      serverId,
      toolName,
      endpointUrl: null,
      isWrite: isWriteMcpTool(toolName, server),
      requiresApproval: false,
      actionDigest,
      sanitizedArgs,
      reason: `MCP server "${serverId}" is disallowed by the active workspace policy.`,
    };
  }

  const oauth = validateOAuth21ResourceServer(server, req.tokenClaims);
  if (!oauth.ok) {
    return {
      verdict: "deny",
      serverId,
      toolName,
      endpointUrl: null,
      isWrite: isWriteMcpTool(toolName, server),
      requiresApproval: false,
      actionDigest,
      sanitizedArgs,
      reason: oauth.errors.join(" "),
    };
  }

  const isWrite = isWriteMcpTool(toolName, server);
  const preferReadOnly = req.preferReadOnly !== false;
  const endpointUrl =
    !isWrite && preferReadOnly && server.readonlyEndpointUrl
      ? server.readonlyEndpointUrl
      : server.endpointUrl;

  if (isWrite) {
    if (!req.approvedDigest || req.approvedDigest !== actionDigest) {
      return {
        verdict: "challenge",
        serverId,
        toolName,
        endpointUrl,
        isWrite: true,
        requiresApproval: true,
        actionDigest,
        sanitizedArgs,
        reason: `Approval required before mutating tool "${toolName}" executes on "${server.label}".`,
      };
    }
  }

  return {
    verdict: "allow",
    serverId,
    toolName,
    endpointUrl,
    isWrite,
    requiresApproval: false,
    actionDigest,
    sanitizedArgs,
    reason: isWrite
      ? `Approved write call verified against actionDigest.`
      : `Read-only call routed to ${endpointUrl}.`,
  };
}
