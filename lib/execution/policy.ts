import { createHash } from "node:crypto";
import { isBlockedSsrfIp } from "../canvas/browser-url.ts";
import type {
  BrokeredRequest,
  BrokeredRequestResult,
  CredentialBrokerBinding,
  EgressPolicy,
  ExecutionBackend,
  ExecutionPolicyVerdict,
  ExecutionRiskClass,
  IsolationClass,
} from "./types.ts";

export const ALLOW_MXC_EXPERIMENTAL_MICROVM_ENV =
  "ALLOW_MXC_EXPERIMENTAL_MICROVM";
export const DEFAULT_POLICY_ID = "eve-execution-policy";
export const DEFAULT_POLICY_VERSION = "2026-12-31.v1";

export function isMxcExperimentalMicroVmAllowed(
  env: Readonly<Record<string, string | undefined>> = process.env,
): boolean {
  return env[ALLOW_MXC_EXPERIMENTAL_MICROVM_ENV] === "true";
}

export type BackendResolutionResult =
  | { readonly ok: true; readonly backend: ExecutionBackend }
  | { readonly ok: false; readonly reason: string };

/**
 * Maps an isolation class (never a hardcoded runtime in callers) plus runtime
 * capability flags to a governed sandbox backend.
 */
export function resolveBackendForIsolationClass(
  isolationClass: IsolationClass,
  opts?: {
    readonly preferredBackend?: ExecutionBackend;
    readonly isVercelRuntime?: boolean;
    readonly windowsGuestAvailable?: boolean;
    readonly allowMxcExperimentalMicroVm?: boolean;
  },
): BackendResolutionResult {
  const allowMxc =
    opts?.allowMxcExperimentalMicroVm ?? isMxcExperimentalMicroVmAllowed();
  const preferred = opts?.preferredBackend;

  if (preferred === "mxc" && !allowMxc) {
    return {
      ok: false,
      reason: `Backend "mxc" experimental microVM is disabled (set ${ALLOW_MXC_EXPERIMENTAL_MICROVM_ENV}=true to enable).`,
    };
  }

  switch (isolationClass) {
    case "untrusted_windows":
      if (opts?.windowsGuestAvailable === false) {
        return {
          ok: false,
          reason:
            "Isolation class \"untrusted_windows\" requires an available Hyper-V Windows utility VM host.",
        };
      }
      return { ok: true, backend: "hyperv" };

    case "untrusted_linux":
      if (preferred === "mxc") {
        return { ok: true, backend: "mxc" };
      }
      // Standard Docker shares the host kernel and is never allowed for untrusted Linux execution.
      if (preferred === "docker") {
        return {
          ok: false,
          reason:
            "Standard Docker shares the host kernel and cannot satisfy \"untrusted_linux\"; use \"vercel-sandbox\".",
        };
      }
      return { ok: true, backend: "vercel-sandbox" };

    case "trusted_internal":
      if (preferred === "vercel-sandbox") {
        return { ok: true, backend: "vercel-sandbox" };
      }
      if (preferred === "hyperv") {
        return { ok: true, backend: "hyperv" };
      }
      if (preferred === "mxc") {
        return { ok: true, backend: "mxc" };
      }
      return {
        ok: true,
        backend: opts?.isVercelRuntime ? "vercel-sandbox" : "docker",
      };

    case "stateful_devbox":
      if (preferred === "hyperv" && opts?.windowsGuestAvailable !== false) {
        return { ok: true, backend: "hyperv" };
      }
      if (preferred === "mxc") {
        return { ok: true, backend: "mxc" };
      }
      return {
        ok: true,
        backend: opts?.isVercelRuntime ? "vercel-sandbox" : "docker",
      };
  }
}

const SECRET_PATTERNS: readonly RegExp[] = [
  // Authorization headers / Bearer tokens
  /\b(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi,
  // URLs with embedded credentials: scheme://user:pass@host
  /(\b[a-zA-Z][a-zA-Z0-9+.-]*:\/\/[^:\s/@]+:)([^@\s/]+)(@)/g,
  // Common provider token prefixes
  /\b(sk-[A-Za-z0-9_-]{12,}|ghp_[A-Za-z0-9]{16,}|gho_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{16,}|xox[baprs]-[A-Za-z0-9-]{12,}|ntn_[A-Za-z0-9]{16,}|secret_[A-Za-z0-9]{16,}|AIza[0-9A-Za-z_-]{20,})\b/g,
  // Key/token/secret/password/DATABASE_URL assignments
  /\b((?:[A-Z0-9_]*(?:API_KEY|ACCESS_KEY|SECRET|TOKEN|PASSWORD|PASSWD|PRIVATE_KEY)|DATABASE_URL|POSTGRES_URL)\s*=\s*)("[^"]*"|'[^']*'|[^\s;|&]+)/gi,
];

export function redactSecrets(text: string): string {
  if (!text) {
    return "";
  }
  let out = text;
  out = out.replace(SECRET_PATTERNS[0]!, "$1[REDACTED]");
  out = out.replace(SECRET_PATTERNS[1]!, "$1[REDACTED]$3");
  out = out.replace(SECRET_PATTERNS[2]!, "[REDACTED_SECRET]");
  out = out.replace(SECRET_PATTERNS[3]!, "$1[REDACTED]");
  return out;
}

export function buildPlaceholderToken(credentialId: string): string {
  const safeId = credentialId
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_]+/g, "_");
  return `__EVE_CRED_PLACEHOLDER_${safeId}__`;
}

/**
 * Generates placeholder-only environment variables for sandbox guests so real
 * API keys and tokens never enter guest memory or process environments.
 */
export function buildGuestPlaceholderEnv(
  bindings: readonly CredentialBrokerBinding[],
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const binding of bindings) {
    env[binding.envVar] = buildPlaceholderToken(binding.credentialId);
  }
  return env;
}

/**
 * Defense-in-depth assertion verifying that zero real secret values are present
 * in the guest environment map before launching or executing in a sandbox.
 */
export function assertNoRealSecretsInGuestEnv(
  guestEnv: Readonly<Record<string, string>>,
  realSecretValues: readonly string[],
): void {
  const secrets = realSecretValues
    .map((s) => s.trim())
    .filter((s) => s.length >= 6);
  if (secrets.length === 0) {
    return;
  }

  for (const [key, value] of Object.entries(guestEnv)) {
    for (const secret of secrets) {
      if (value.includes(secret)) {
        throw new Error(
          `Blocked sandbox execution: real secret value detected in guest environment variable "${key}".`,
        );
      }
    }
  }
}

function hostMatchesPattern(hostname: string, pattern: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/\.$/, "");
  const pat = pattern.trim().toLowerCase().replace(/\.$/, "");
  if (!host || !pat) {
    return false;
  }
  if (pat.startsWith("*.")) {
    const suffix = pat.slice(1); // includes leading dot
    return host.endsWith(suffix) && host.length > suffix.length;
  }
  return host === pat;
}

export type EgressEvaluationResult =
  | { readonly allowed: true; readonly matchedDomain: string }
  | { readonly allowed: false; readonly reason: string };

/**
 * Deny-by-default external egress policy check. Blocks private, loopback,
 * link-local, and cloud metadata IPs (`169.254.169.254`, etc.) and denies any
 * hostname not explicitly present in `policy.allowedDomains`.
 */
export function evaluateEgressRequest(
  targetUrl: string,
  resolvedIp: string,
  policy: EgressPolicy,
): EgressEvaluationResult {
  let parsed: URL;
  try {
    parsed = new URL(targetUrl.trim());
  } catch {
    return { allowed: false, reason: "Invalid egress target URL." };
  }

  if (parsed.protocol !== "https:") {
    if (!(policy.allowHttp && parsed.protocol === "http:")) {
      return {
        allowed: false,
        reason: `Egress scheme "${parsed.protocol}" is denied by policy.`,
      };
    }
  }

  if (isBlockedSsrfIp(resolvedIp)) {
    return {
      allowed: false,
      reason: `Egress IP "${resolvedIp}" is blocked (private, loopback, link-local, or metadata range).`,
    };
  }

  const hostname = parsed.hostname.toLowerCase();
  if (hostname === "metadata.google.internal" || hostname === "localhost") {
    return {
      allowed: false,
      reason: `Egress host "${hostname}" is explicitly blocked.`,
    };
  }

  for (const pattern of policy.allowedDomains) {
    if (hostMatchesPattern(hostname, pattern)) {
      return { allowed: true, matchedDomain: pattern };
    }
  }

  return {
    allowed: false,
    reason: `Egress host "${hostname}" is not in policy "${policy.policyId}" allow-list.`,
  };
}

/**
 * Host-side credential broker: validates egress policy first, then swaps
 * guest placeholder tokens for scoped real credentials solely when the
 * destination host matches the binding's `allowedHosts`.
 */
export function resolveBrokeredOutboundRequest(
  req: BrokeredRequest,
  bindings: readonly CredentialBrokerBinding[],
  policy: EgressPolicy,
): BrokeredRequestResult {
  const egress = evaluateEgressRequest(req.url, req.resolvedIp, policy);
  if (!egress.allowed) {
    return egress;
  }

  const hostname = new URL(req.url.trim()).hostname.toLowerCase();
  const nextHeaders: Record<string, string> = { ...req.headers };
  const injectedIds = new Set<string>();

  for (const binding of bindings) {
    const placeholder = buildPlaceholderToken(binding.credentialId);
    const hostPermitted = binding.allowedHosts.some((pattern) =>
      hostMatchesPattern(hostname, pattern),
    );

    for (const [headerName, headerValue] of Object.entries(nextHeaders)) {
      if (!headerValue.includes(placeholder)) {
        continue;
      }
      if (!hostPermitted) {
        return {
          allowed: false,
          reason: `Credential "${binding.credentialId}" is not permitted for egress host "${hostname}".`,
        };
      }
      nextHeaders[headerName] = headerValue.split(placeholder).join(binding.secretValue);
      injectedIds.add(binding.credentialId);
    }
  }

  return {
    allowed: true,
    matchedDomain: egress.matchedDomain,
    headers: nextHeaders,
    injectedCredentialIds: [...injectedIds],
  };
}

const METADATA_PROBE_PATTERN =
  /\b(169\.254\.169\.254|metadata\.google\.internal|fd00:ec2::254|100\.100\.100\.200)\b/i;

const HOST_ESCAPE_PATTERN =
  /(?:\bcd\s+(?:\/(?:etc|root|proc|sys|var|home|Users)\b|[A-Za-z]:\\(?!workspace\b))|\b(?:cat|type|Get-Content)\s+(?:\/etc\/shadow|[A-Za-z]:\\Windows\\System32\\config))/i;

const DEPLOY_PATTERN =
  /\b(vercel\s+(?:deploy|--prod|promote|rollback)|kubectl\s+apply|terraform\s+apply|npm\s+publish|pnpm\s+publish)\b/i;

const DESTRUCTIVE_PATTERN =
  /\b(rm\s+-[a-zA-Z]*r[a-zA-Z]*f?\s+(?:\/|~|\$HOME|\*)|git\s+reset\s+--hard|git\s+push\s+(?:--force|-f)\b|DROP\s+(?:TABLE|DATABASE|SCHEMA)|TRUNCATE\s+TABLE|Remove-Item\s+.*-Recurse.*-Force|mkfs\.|dd\s+if=)/i;

const NETWORK_EGRESS_PATTERN =
  /\b(curl|wget|Invoke-WebRequest|Invoke-RestMethod|git\s+push|git\s+clone|ssh|scp|rsync|nc\s|netcat)\b/i;

const WORKSPACE_WRITE_PATTERN =
  /\b(rm\s|mv\s|cp\s|mkdir\s|touch\s|sed\s+-i|tee\s|npm\s+(?:install|i|ci)|pnpm\s+(?:install|add|remove)|pip\s+install|Set-Content|Add-Content|Out-File|git\s+(?:commit|checkout|merge|rebase|apply))\b|(?:^|[^0-9&])>>?\s*\S/i;

export function classifyCommandRisk(command: string): ExecutionRiskClass {
  const trimmed = command.trim();
  if (!trimmed) {
    return "read_only";
  }
  if (DEPLOY_PATTERN.test(trimmed)) {
    return "deploy";
  }
  if (DESTRUCTIVE_PATTERN.test(trimmed)) {
    return "destructive";
  }
  if (NETWORK_EGRESS_PATTERN.test(trimmed)) {
    return "network_egress";
  }
  if (WORKSPACE_WRITE_PATTERN.test(trimmed)) {
    return "workspace_write";
  }
  return "read_only";
}

export type ExecutionPolicyDecision = {
  readonly policyId: string;
  readonly policyVersion: string;
  readonly riskClass: ExecutionRiskClass;
  readonly verdict: ExecutionPolicyVerdict;
  readonly reason: string;
  readonly actionDigest: string;
};

export function computeActionDigest(input: {
  readonly toolOrCmd: string;
  readonly target?: string | null;
  readonly sanitizedArgs?: string | null;
  readonly isolationClass: IsolationClass;
}): string {
  const tuple = [
    input.toolOrCmd,
    input.target ?? "",
    input.sanitizedArgs ?? "",
    input.isolationClass,
  ];
  const encoded = tuple
    .map((part) => `${Buffer.byteLength(part, "utf8")}:${part}`)
    .join("|");
  return createHash("sha256").update(encoded, "utf8").digest("hex");
}

export function evaluateExecutionPolicy(input: {
  readonly command: string;
  readonly isolationClass: IsolationClass;
  readonly preferredBackend?: ExecutionBackend;
  readonly disposable?: boolean;
  readonly allowMxcExperimentalMicroVm?: boolean;
  readonly target?: string | null;
  readonly approvedDigest?: string | null;
}): ExecutionPolicyDecision {
  const sanitizedCmd = redactSecrets(input.command);
  const riskClass = classifyCommandRisk(input.command);
  const actionDigest = computeActionDigest({
    toolOrCmd: sanitizedCmd,
    target: input.target ?? null,
    isolationClass: input.isolationClass,
  });

  const allowMxc =
    input.allowMxcExperimentalMicroVm ?? isMxcExperimentalMicroVmAllowed();

  if (input.preferredBackend === "mxc" && !allowMxc) {
    return {
      policyId: DEFAULT_POLICY_ID,
      policyVersion: DEFAULT_POLICY_VERSION,
      riskClass,
      verdict: "deny",
      reason: `MXC experimental microVM backend is disabled (${ALLOW_MXC_EXPERIMENTAL_MICROVM_ENV} is not "true").`,
      actionDigest,
    };
  }

  if (METADATA_PROBE_PATTERN.test(input.command)) {
    return {
      policyId: DEFAULT_POLICY_ID,
      policyVersion: DEFAULT_POLICY_VERSION,
      riskClass: "network_egress",
      verdict: "deny",
      reason: "Blocked attempt to contact cloud/link-local metadata endpoint.",
      actionDigest,
    };
  }

  if (HOST_ESCAPE_PATTERN.test(input.command)) {
    return {
      policyId: DEFAULT_POLICY_ID,
      policyVersion: DEFAULT_POLICY_VERSION,
      riskClass: "destructive",
      verdict: "deny",
      reason: "Blocked potential host filesystem escape outside workspace.",
      actionDigest,
    };
  }

  const hasMatchingApproval =
    Boolean(input.approvedDigest) && input.approvedDigest === actionDigest;

  if (riskClass === "deploy" && !hasMatchingApproval) {
    return {
      policyId: DEFAULT_POLICY_ID,
      policyVersion: DEFAULT_POLICY_VERSION,
      riskClass,
      verdict: "challenge",
      reason: "Deployment commands require human approval bound to action_digest.",
      actionDigest,
    };
  }

  if (riskClass === "destructive" && !input.disposable && !hasMatchingApproval) {
    return {
      policyId: DEFAULT_POLICY_ID,
      policyVersion: DEFAULT_POLICY_VERSION,
      riskClass,
      verdict: "challenge",
      reason: "Destructive command requires approval (or a disposable rollback snapshot).",
      actionDigest,
    };
  }

  return {
    policyId: DEFAULT_POLICY_ID,
    policyVersion: DEFAULT_POLICY_VERSION,
    riskClass,
    verdict: "allow",
    reason: hasMatchingApproval
      ? "Matched explicit approval digest."
      : `Permitted ${riskClass} execution inside ${input.isolationClass}.`,
    actionDigest,
  };
}
