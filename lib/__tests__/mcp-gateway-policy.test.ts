import assert from "node:assert/strict";
import test from "node:test";
import {
  computeMcpActionDigest,
  evaluateMcpGatewayRequest,
  validateOAuth21ResourceServer,
  type McpServerConfig,
} from "../mcp/gateway-policy.ts";

test("denies unlisted servers and workspace-disallowed connections", () => {
  const unlisted = evaluateMcpGatewayRequest({
    serverId: "rogue_server",
    toolName: "list_items",
    args: {},
  });
  assert.equal(unlisted.verdict, "deny");

  const disallowed = evaluateMcpGatewayRequest({
    serverId: "notion",
    toolName: "search_pages",
    args: { query: "roadmap" },
    workspaceAllowedConnections: ["linear"],
  });
  assert.equal(disallowed.verdict, "deny");
  assert.match(disallowed.reason, /workspace policy/);
});

test("enforces OAuth 2.1 / RFC 9728 semantics and rejects deprecated DCR and passthrough", () => {
  const dcrServer: McpServerConfig = {
    id: "legacy",
    label: "Legacy",
    provider: "remote-mcp",
    endpointUrl: "https://legacy.example.com/mcp",
    authMode: "dcr_deprecated",
    protectedResourceMetadataUrl:
      "https://legacy.example.com/.well-known/oauth-protected-resource",
    allowListed: true,
  };
  assert.equal(validateOAuth21ResourceServer(dcrServer).ok, false);

  const passthroughServer: McpServerConfig = {
    ...dcrServer,
    authMode: "pre_registered_client",
    allowTokenPassthrough: true,
  };
  assert.equal(validateOAuth21ResourceServer(passthroughServer).ok, false);

  const missingMetadataServer: McpServerConfig = {
    ...dcrServer,
    authMode: "client_id_metadata_document",
    protectedResourceMetadataUrl: undefined,
  };
  assert.equal(validateOAuth21ResourceServer(missingMetadataServer).ok, false);

  const validRemote: McpServerConfig = {
    id: "custom_ok",
    label: "Custom",
    provider: "remote-mcp",
    endpointUrl: "https://ok.example.com/mcp",
    authMode: "client_id_metadata_document",
    protectedResourceMetadataUrl:
      "https://ok.example.com/.well-known/oauth-protected-resource",
    expectedAudience: "https://ok.example.com/mcp",
    allowListed: true,
  };
  assert.equal(
    validateOAuth21ResourceServer(validRemote, {
      aud: "https://wrong.example.com",
    }).ok,
    false,
  );
  assert.equal(
    validateOAuth21ResourceServer(validRemote, {
      aud: "https://ok.example.com/mcp",
      exp: Math.floor(Date.now() / 1000) + 300,
    }).ok,
    true,
  );
});

test("routes read calls to readonly endpoint by default", () => {
  const decision = evaluateMcpGatewayRequest({
    serverId: "linear",
    toolName: "list_issues",
    args: { team: "ENG" },
    workspaceAllowedConnections: ["linear"],
  });
  assert.equal(decision.verdict, "allow");
  assert.equal(decision.isWrite, false);
  assert.equal(decision.endpointUrl, "https://mcp.linear.app/mcp/readonly");
});

test("challenges write tools until exact actionDigest is approved", () => {
  const args = { repo: "org/app", title: "Release Q1", apiKey: "sk-super-secret" };
  const digest = computeMcpActionDigest({
    serverId: "github",
    toolName: "create_pull_request",
    args,
  });

  const challenged = evaluateMcpGatewayRequest({
    serverId: "github",
    toolName: "create_pull_request",
    args,
    workspaceAllowedConnections: ["github"],
  });
  assert.equal(challenged.verdict, "challenge");
  assert.equal(challenged.requiresApproval, true);
  assert.equal(challenged.sanitizedArgs.apiKey, "[REDACTED]");

  const allowed = evaluateMcpGatewayRequest({
    serverId: "github",
    toolName: "create_pull_request",
    args,
    workspaceAllowedConnections: ["github"],
    approvedDigest: digest,
  });
  assert.equal(allowed.verdict, "allow");

  const tampered = evaluateMcpGatewayRequest({
    serverId: "github",
    toolName: "create_pull_request",
    args: { ...args, title: "Tampered Title" },
    workspaceAllowedConnections: ["github"],
    approvedDigest: digest,
  });
  assert.equal(tampered.verdict, "challenge");
});
