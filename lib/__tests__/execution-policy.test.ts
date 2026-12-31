import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  ALLOW_MXC_EXPERIMENTAL_MICROVM_ENV,
  assertNoRealSecretsInGuestEnv,
  buildGuestPlaceholderEnv,
  buildPlaceholderToken,
  classifyCommandRisk,
  computeActionDigest,
  evaluateEgressRequest,
  evaluateExecutionPolicy,
  isMxcExperimentalMicroVmAllowed,
  redactSecrets,
  resolveBackendForIsolationClass,
  resolveBrokeredOutboundRequest,
} from "../execution/policy.ts";

describe("execution policy", () => {
  it("gates experimental MXC microVM behind ALLOW_MXC_EXPERIMENTAL_MICROVM", () => {
    assert.equal(isMxcExperimentalMicroVmAllowed({}), false);
    assert.equal(
      isMxcExperimentalMicroVmAllowed({
        [ALLOW_MXC_EXPERIMENTAL_MICROVM_ENV]: "false",
      }),
      false,
    );
    assert.equal(
      isMxcExperimentalMicroVmAllowed({
        [ALLOW_MXC_EXPERIMENTAL_MICROVM_ENV]: "true",
      }),
      true,
    );

    const denied = resolveBackendForIsolationClass("untrusted_linux", {
      preferredBackend: "mxc",
      allowMxcExperimentalMicroVm: false,
    });
    assert.equal(denied.ok, false);

    const allowed = resolveBackendForIsolationClass("untrusted_linux", {
      preferredBackend: "mxc",
      allowMxcExperimentalMicroVm: true,
    });
    assert.deepEqual(allowed, { ok: true, backend: "mxc" });
  });

  it("blocks shared-kernel docker for untrusted_linux and capability-gates untrusted_windows", () => {
    const dockerUntrusted = resolveBackendForIsolationClass("untrusted_linux", {
      preferredBackend: "docker",
    });
    assert.equal(dockerUntrusted.ok, false);

    const defaultUntrusted = resolveBackendForIsolationClass("untrusted_linux");
    assert.deepEqual(defaultUntrusted, { ok: true, backend: "vercel-sandbox" });

    const winUnavailable = resolveBackendForIsolationClass("untrusted_windows", {
      windowsGuestAvailable: false,
    });
    assert.equal(winUnavailable.ok, false);

    const winAvailable = resolveBackendForIsolationClass("untrusted_windows", {
      windowsGuestAvailable: true,
    });
    assert.deepEqual(winAvailable, { ok: true, backend: "hyperv" });
  });

  it("redacts bearer tokens, URL passwords, token prefixes, and secret env assignments", () => {
    const raw =
      'curl -H "Authorization: Bearer abcdef1234567890" https://user:supersecret@api.example.com DATABASE_URL=postgres://admin:pw@host/db OPENAI_API_KEY="sk-1234567890abcdef"';
    const redacted = redactSecrets(raw);
    assert.equal(redacted.includes("abcdef1234567890"), false);
    assert.equal(redacted.includes("supersecret"), false);
    assert.equal(redacted.includes("sk-1234567890abcdef"), false);
    assert.equal(redacted.includes("postgres://admin:pw@host/db"), false);
    assert.equal(redacted.includes("[REDACTED]"), true);
  });

  it("enforces placeholder-only guest envs and blocks real secrets", () => {
    const bindings = [
      {
        credentialId: "github-main",
        envVar: "GITHUB_TOKEN",
        secretValue: "ghp_realSecretValue123456789",
        allowedHosts: ["api.github.com"],
        scopes: ["repo:read"],
      },
    ];
    const guestEnv = buildGuestPlaceholderEnv(bindings);
    assert.equal(
      guestEnv.GITHUB_TOKEN,
      buildPlaceholderToken("github-main"),
    );
    assert.doesNotThrow(() =>
      assertNoRealSecretsInGuestEnv(guestEnv, [bindings[0]!.secretValue]),
    );
    assert.throws(
      () =>
        assertNoRealSecretsInGuestEnv(
          { GITHUB_TOKEN: bindings[0]!.secretValue },
          [bindings[0]!.secretValue],
        ),
      /real secret value detected/i,
    );
  });

  it("enforces deny-by-default egress policy and metadata IP blocking", () => {
    const policy = {
      policyId: "default-egress",
      version: "v1",
      allowedDomains: ["api.github.com", "*.linear.app"],
    };

    assert.equal(
      evaluateEgressRequest("https://api.github.com/repos", "140.82.121.6", policy).allowed,
      true,
    );
    assert.equal(
      evaluateEgressRequest("https://api.linear.app/graphql", "35.190.1.1", policy).allowed,
      true,
    );
    assert.equal(
      evaluateEgressRequest("http://169.254.169.254/latest/meta-data", "169.254.169.254", policy).allowed,
      false,
    );
    assert.equal(
      evaluateEgressRequest("https://api.github.com/repos", "169.254.169.254", policy).allowed,
      false,
    );
    assert.equal(
      evaluateEgressRequest("https://evil.example.com/exfil", "93.184.216.34", policy).allowed,
      false,
    );
    assert.equal(
      evaluateEgressRequest("https://api.github.com/repos", "10.0.0.5", policy).allowed,
      false,
    );
  });

  it("injects real brokered secrets only for binding-approved hosts", () => {
    const policy = {
      policyId: "default-egress",
      version: "v1",
      allowedDomains: ["api.github.com", "api.other.example"],
    };
    const bindings = [
      {
        credentialId: "github-main",
        envVar: "GITHUB_TOKEN",
        secretValue: "ghp_realSecretValue123456789",
        allowedHosts: ["api.github.com"],
        scopes: ["repo:read"],
      },
    ];
    const placeholder = buildPlaceholderToken("github-main");

    const ok = resolveBrokeredOutboundRequest(
      {
        url: "https://api.github.com/user",
        resolvedIp: "140.82.121.6",
        headers: { Authorization: `Bearer ${placeholder}` },
      },
      bindings,
      policy,
    );
    assert.equal(ok.allowed, true);
    if (ok.allowed) {
      assert.equal(ok.headers.Authorization, `Bearer ${bindings[0]!.secretValue}`);
      assert.deepEqual(ok.injectedCredentialIds, ["github-main"]);
    }

    const blocked = resolveBrokeredOutboundRequest(
      {
        url: "https://api.other.example/steal",
        resolvedIp: "93.184.216.34",
        headers: { Authorization: `Bearer ${placeholder}` },
      },
      bindings,
      policy,
    );
    assert.equal(blocked.allowed, false);
  });

  it("classifies command risk and enforces deny/challenge/allow verdicts", () => {
    assert.equal(classifyCommandRisk("ls -la"), "read_only");
    assert.equal(classifyCommandRisk("npm install zod"), "workspace_write");
    assert.equal(classifyCommandRisk("curl https://example.com"), "network_egress");
    assert.equal(classifyCommandRisk("git reset --hard HEAD~1"), "destructive");
    assert.equal(classifyCommandRisk("vercel --prod"), "deploy");

    assert.equal(
      evaluateExecutionPolicy({
        command: "curl http://169.254.169.254/latest/meta-data",
        isolationClass: "untrusted_linux",
      }).verdict,
      "deny",
    );
    assert.equal(
      evaluateExecutionPolicy({
        command: "ls -la",
        isolationClass: "untrusted_linux",
        preferredBackend: "mxc",
        allowMxcExperimentalMicroVm: false,
      }).verdict,
      "deny",
    );
    assert.equal(
      evaluateExecutionPolicy({
        command: "vercel --prod",
        isolationClass: "trusted_internal",
      }).verdict,
      "challenge",
    );

    const expectedDigest = computeActionDigest({
      toolOrCmd: "vercel --prod",
      isolationClass: "trusted_internal",
    });
    assert.equal(
      evaluateExecutionPolicy({
        command: "vercel --prod",
        isolationClass: "trusted_internal",
        approvedDigest: expectedDigest,
      }).verdict,
      "allow",
    );
  });
});
