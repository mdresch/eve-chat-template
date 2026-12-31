import { createHash, randomBytes } from "node:crypto";
import type {
  ExecutionPolicyVerdict,
  ExecutionRiskClass,
  IsolationClass,
} from "./types.ts";

export const GENESIS_CHAIN_HASH = "0".repeat(64);
export const AUDIT_HASH_SCHEMA_VERSION = 1;

export type AuditHashInput = {
  readonly chainSeq: number;
  readonly eventId: string;
  readonly eventTime: Date | string;
  readonly tenantId: string;
  readonly actorType: string;
  readonly actorId: string;
  readonly eventName: string;
  readonly verdict: ExecutionPolicyVerdict | string;
  readonly riskClass: ExecutionRiskClass | string;
  readonly actionDigest: string;
  readonly provider: string;
  readonly isolationClass: IsolationClass | string;
  readonly toolOrCmd: string;
  readonly status: string;
  readonly prevEventHash: string;
};

export type AuditHashParityFixture = {
  readonly name: string;
  readonly input: AuditHashInput;
  readonly expectedHash: string;
};

/**
 * Formats a Date or ISO timestamp into exact UTC millisecond precision
 * (`YYYY-MM-DDTHH:mm:ss.sssZ`), matching PostgreSQL:
 * `TO_CHAR(date_trunc('milliseconds', $ts AT TIME ZONE 'UTC'), 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`
 */
export function formatAuditEventTimeIso(value: Date | string): string {
  const date = typeof value === "string" ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) {
    throw new Error(`Invalid audit eventTime: ${String(value)}`);
  }
  return date.toISOString();
}

export function encodeLengthPrefixedFields(
  fields: readonly string[],
): string {
  return fields
    .map((field) => `${Buffer.byteLength(field, "utf8")}:${field}`)
    .join("|");
}

/**
 * Computes canonical SHA-256 hex digest for a single `execution_audit_log` row.
 * Mirrors PostgreSQL `public.compute_audit_event_hash(...)` byte-for-byte.
 */
export function computeAuditEventHash(input: AuditHashInput): string {
  const canonicalPayload = encodeLengthPrefixedFields([
    `v${AUDIT_HASH_SCHEMA_VERSION}`,
    String(Math.trunc(input.chainSeq)),
    input.eventId,
    formatAuditEventTimeIso(input.eventTime),
    input.tenantId,
    input.actorType,
    input.actorId,
    input.eventName,
    input.verdict,
    input.riskClass,
    input.actionDigest,
    input.provider,
    input.isolationClass,
    input.toolOrCmd,
    input.status,
    input.prevEventHash,
  ]);
  return createHash("sha256")
    .update(canonicalPayload, "utf8")
    .digest("hex");
}

/**
 * Generates a time-sortable UUIDv7-shaped identifier (`<48-bit-ms>-7...`).
 */
export function generateTimeSortableEventId(nowMs: number = Date.now()): string {
  const msHex = Math.max(0, Math.trunc(nowMs)).toString(16).padStart(12, "0").slice(-12);
  const rand = randomBytes(10).toString("hex");
  const variantNibble = ((parseInt(rand[3]!, 16) & 0x3) | 0x8).toString(16);
  return `${msHex.slice(0, 8)}-${msHex.slice(8, 12)}-7${rand.slice(0, 3)}-${variantNibble}${rand.slice(4, 7)}-${rand.slice(7, 19)}`;
}

export const AUDIT_HASH_PARITY_FIXTURES: readonly AuditHashParityFixture[] = [
  {
    name: "genesis allow read_only bash event",
    input: {
      chainSeq: 1,
      eventId: "019a0000-0000-7000-8000-000000000001",
      eventTime: "2026-12-31T06:00:00.123Z",
      tenantId: "tenant-1",
      actorType: "agent",
      actorId: "eve",
      eventName: "sandbox.exec",
      verdict: "allow",
      riskClass: "read_only",
      actionDigest: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      provider: "vercel-sandbox",
      isolationClass: "untrusted_linux",
      toolOrCmd: "ls -la /workspace",
      status: "succeeded",
      prevEventHash: GENESIS_CHAIN_HASH,
    },
    expectedHash:
      "390c47501d529b046b5153ea50ac4e10144b087b4c001b9f1045fa405125aa75",
  },
  {
    name: "chained deny event with delimiter characters in command",
    input: {
      chainSeq: 2,
      eventId: "019a0000-0000-7000-8000-000000000002",
      eventTime: "2026-12-31T06:01:02.456Z",
      tenantId: "tenant-1",
      actorType: "agent",
      actorId: "eve",
      eventName: "sandbox.exec",
      verdict: "deny",
      riskClass: "network_egress",
      actionDigest: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
      provider: "policy",
      isolationClass: "untrusted_linux",
      toolOrCmd: "curl http://169.254.169.254/latest/meta-data | cat:foo",
      status: "denied",
      prevEventHash:
        "cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc",
    },
    expectedHash:
      "a5f114981fa539e40a9bcec38de853ea0ec46be65ed1350868cc62d85cc76a5c",
  },
];

export type VerifiableAuditRow = AuditHashInput & {
  readonly eventHash: string;
};

export type AuditChainVerificationResult =
  | {
      readonly ok: true;
      readonly checkedCount: number;
      readonly headSeq: number;
      readonly headEventHash: string;
    }
  | {
      readonly ok: false;
      readonly error: string;
      readonly failedSeq?: number;
    };

/**
 * Verifies internal hash-chain consistency (`chainSeq` monotonicity, zero gaps,
 * `prevEventHash` linkage, recomputed canonical SHA-256 `eventHash`) and
 * optionally validates against an externally anchored `(headSeq, headEventHash)`.
 */
export function verifyAuditHashChain(
  records: readonly VerifiableAuditRow[],
  opts?: {
    readonly anchor?: {
      readonly headSeq: number;
      readonly headEventHash: string;
    } | null;
  },
): AuditChainVerificationResult {
  let expectedSeq = 1;
  let expectedPrevHash = GENESIS_CHAIN_HASH;

  for (const record of records) {
    if (record.chainSeq !== expectedSeq) {
      return {
        ok: false,
        error: `Chain sequence gap or reorder: expected seq ${expectedSeq}, got ${record.chainSeq}.`,
        failedSeq: record.chainSeq,
      };
    }

    if (record.prevEventHash !== expectedPrevHash) {
      return {
        ok: false,
        error: `Chain link broken at seq ${record.chainSeq}: prevEventHash mismatch.`,
        failedSeq: record.chainSeq,
      };
    }

    const computed = computeAuditEventHash(record);
    if (record.eventHash !== computed) {
      return {
        ok: false,
        error: `Row tampering detected at seq ${record.chainSeq}: eventHash mismatch.`,
        failedSeq: record.chainSeq,
      };
    }

    expectedSeq += 1;
    expectedPrevHash = record.eventHash;
  }

  const headSeq = records.length === 0 ? 0 : expectedSeq - 1;
  const headEventHash = expectedPrevHash;

  if (opts?.anchor) {
    const anchor = opts.anchor;
    if (anchor.headSeq > headSeq) {
      return {
        ok: false,
        error: `External anchor seq ${anchor.headSeq} exceeds current chain head ${headSeq} (possible truncation).`,
        failedSeq: anchor.headSeq,
      };
    }
    if (anchor.headSeq > 0) {
      const anchoredRow = records[anchor.headSeq - 1];
      if (!anchoredRow || anchoredRow.eventHash !== anchor.headEventHash) {
        return {
          ok: false,
          error: `External anchor hash mismatch at seq ${anchor.headSeq}.`,
          failedSeq: anchor.headSeq,
        };
      }
    } else if (anchor.headEventHash !== GENESIS_CHAIN_HASH) {
      return {
        ok: false,
        error: "External genesis anchor hash mismatch.",
        failedSeq: 0,
      };
    }
  }

  return {
    ok: true,
    checkedCount: records.length,
    headSeq,
    headEventHash,
  };
}
