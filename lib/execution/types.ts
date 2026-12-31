export const EXECUTION_BACKENDS = [
  "docker",
  "vercel-sandbox",
  "hyperv",
  "mxc",
] as const;
export type ExecutionBackend = (typeof EXECUTION_BACKENDS)[number];

export const ISOLATION_CLASSES = [
  "trusted_internal",
  "untrusted_linux",
  "untrusted_windows",
  "stateful_devbox",
] as const;
export type IsolationClass = (typeof ISOLATION_CLASSES)[number];

export const EXECUTION_RISK_CLASSES = [
  "read_only",
  "workspace_write",
  "network_egress",
  "destructive",
  "deploy",
] as const;
export type ExecutionRiskClass = (typeof EXECUTION_RISK_CLASSES)[number];

export const EXECUTION_POLICY_VERDICTS = [
  "allow",
  "restrict",
  "challenge",
  "deny",
  "monitor",
] as const;
export type ExecutionPolicyVerdict = (typeof EXECUTION_POLICY_VERDICTS)[number];

export const CONTAINMENT_STATES = [
  "requested",
  "confirmed",
  "failed",
  "unknown",
] as const;
export type ContainmentState = (typeof CONTAINMENT_STATES)[number];

export type SandboxCapabilities = {
  readonly pauseResume: boolean;
  readonly snapshot: boolean;
  readonly windowsGuest: boolean;
};

export type SandboxProfile = {
  readonly isolationClass: IsolationClass;
  readonly preferredBackend?: ExecutionBackend;
  readonly workspaceId?: string | null;
  readonly networkPolicyId?: string | null;
  readonly secretBrokerProfile?: string | null;
  readonly envPlaceholders?: Readonly<Record<string, string>>;
  readonly timeoutMs?: number;
  readonly disposable?: boolean;
};

export type SandboxHandle = {
  readonly id: string;
  readonly backend: ExecutionBackend;
  readonly isolationClass: IsolationClass;
  readonly createdAt: string;
  readonly metadata?: Readonly<Record<string, string>>;
};

export type ExecRequest = {
  readonly command: string;
  readonly cwd?: string;
  readonly timeoutMs?: number;
  readonly envPlaceholders?: Readonly<Record<string, string>>;
  readonly disposable?: boolean;
};

export type ExecResult = {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
  readonly truncated: boolean;
  readonly durationMs: number;
};

export type ContainmentStatus = {
  readonly sandboxId: string;
  readonly backend: ExecutionBackend;
  readonly alive: boolean;
  readonly credentialRevoked: ContainmentState;
  readonly sandboxDeleted: ContainmentState;
  readonly detail?: string;
};

/**
 * Backend-neutral sandbox contract keeping agent reasoning, memory, and real
 * credentials outside the isolated execution boundary.
 */
export interface SandboxProvider {
  readonly backend: ExecutionBackend;
  readonly capabilities: SandboxCapabilities;
  create(profile: SandboxProfile): Promise<SandboxHandle>;
  exec(handle: SandboxHandle, req: ExecRequest): Promise<ExecResult>;
  fsRead(handle: SandboxHandle, path: string): Promise<Uint8Array>;
  fsWrite(handle: SandboxHandle, path: string, content: Uint8Array): Promise<void>;
  pause?(handle: SandboxHandle): Promise<void>;
  resume?(handle: SandboxHandle): Promise<void>;
  snapshot?(handle: SandboxHandle): Promise<{ readonly snapshotId: string }>;
  destroy(
    handle: SandboxHandle,
    opts?: { readonly rollback?: boolean },
  ): Promise<ContainmentState>;
  getContainmentStatus(handle: SandboxHandle): Promise<ContainmentStatus>;
}

export type EgressPolicy = {
  readonly policyId: string;
  readonly version: string;
  readonly allowedDomains: readonly string[];
  readonly allowHttp?: boolean;
};

export type CredentialBrokerBinding = {
  readonly credentialId: string;
  readonly envVar: string;
  readonly secretValue: string;
  readonly allowedHosts: readonly string[];
  readonly scopes: readonly string[];
};

export type BrokeredRequest = {
  readonly url: string;
  readonly resolvedIp: string;
  readonly headers: Readonly<Record<string, string>>;
};

export type BrokeredRequestResult =
  | {
      readonly allowed: true;
      readonly matchedDomain: string;
      readonly headers: Record<string, string>;
      readonly injectedCredentialIds: readonly string[];
    }
  | {
      readonly allowed: false;
      readonly reason: string;
    };

export type ExecutionAuditEventInput = {
  readonly eventId?: string;
  readonly eventTime?: Date;
  readonly runId?: string | null;
  readonly traceId?: string | null;
  readonly spanId?: string | null;
  readonly parentId?: string | null;
  readonly eventName: string;
  readonly nonce?: string;
  readonly tenantId: string;
  readonly workspaceId?: string | null;
  readonly actorType: "human" | "agent" | "workflow" | "sync";
  readonly actorId: string;
  readonly agentId?: string | null;
  readonly agentVersion?: string | null;
  readonly activeRole?: string | null;
  readonly credentialId?: string | null;
  readonly scopes?: readonly string[];
  readonly policyId: string;
  readonly policyVersion: string;
  readonly verdict: ExecutionPolicyVerdict;
  readonly riskClass: ExecutionRiskClass;
  readonly approvalId?: string | null;
  readonly approverId?: string | null;
  readonly approvalExpiry?: Date | null;
  readonly actionDigest: string;
  readonly provider: ExecutionBackend | "policy";
  readonly isolationClass: IsolationClass;
  readonly imageDigest?: string | null;
  readonly repoCommit?: string | null;
  readonly networkPolicyVersion?: string | null;
  readonly requestPayloadHash?: string | null;
  readonly retrievalDocIds?: readonly string[];
  readonly toolOrCmd: string;
  readonly target?: string | null;
  readonly sanitizedArgsRef?: string | null;
  readonly exitCode?: number | null;
  readonly durationMs?: number | null;
  readonly affectedResources?: readonly unknown[];
  readonly beforeAfterDigests?: Readonly<Record<string, unknown>> | null;
  readonly producedArtifactVersions?: readonly string[];
  readonly errorClass?: string | null;
  readonly status: string;
  readonly terminationReason?: string | null;
  readonly credentialRevoked?: ContainmentState;
  readonly sandboxDeleted?: ContainmentState;
};

export type ExecutionAuditRecordDto = {
  readonly eventId: string;
  readonly chainSeq: number;
  readonly eventTime: string;
  readonly observedTime: string;
  readonly runId: string | null;
  readonly traceId: string | null;
  readonly spanId: string | null;
  readonly parentId: string | null;
  readonly eventName: string;
  readonly schemaVersion: number;
  readonly nonce: string;
  readonly tenantId: string;
  readonly workspaceId: string | null;
  readonly actorType: string;
  readonly actorId: string;
  readonly agentId: string | null;
  readonly agentVersion: string | null;
  readonly activeRole: string | null;
  readonly credentialId: string | null;
  readonly scopes: readonly string[];
  readonly policyId: string;
  readonly policyVersion: string;
  readonly verdict: ExecutionPolicyVerdict;
  readonly riskClass: ExecutionRiskClass;
  readonly approvalId: string | null;
  readonly approverId: string | null;
  readonly approvalExpiry: string | null;
  readonly actionDigest: string;
  readonly provider: string;
  readonly isolationClass: IsolationClass;
  readonly imageDigest: string | null;
  readonly repoCommit: string | null;
  readonly networkPolicyVersion: string | null;
  readonly requestPayloadHash: string | null;
  readonly retrievalDocIds: readonly string[];
  readonly toolOrCmd: string;
  readonly target: string | null;
  readonly sanitizedArgsRef: string | null;
  readonly exitCode: number | null;
  readonly durationMs: number | null;
  readonly affectedResources: readonly unknown[];
  readonly beforeAfterDigests: Readonly<Record<string, unknown>> | null;
  readonly producedArtifactVersions: readonly string[];
  readonly errorClass: string | null;
  readonly status: string;
  readonly terminationReason: string | null;
  readonly credentialRevoked: ContainmentState;
  readonly sandboxDeleted: ContainmentState;
  readonly prevEventHash: string;
  readonly eventHash: string;
};

export type AuditChainAnchorDto = {
  readonly id: string;
  readonly tenantId: string;
  readonly headSeq: number;
  readonly headEventHash: string;
  readonly anchorTarget: string;
  readonly anchorReceipt: Readonly<Record<string, unknown>>;
  readonly anchoredAt: string;
};
