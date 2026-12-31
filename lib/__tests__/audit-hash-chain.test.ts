import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  AUDIT_HASH_PARITY_FIXTURES,
  GENESIS_CHAIN_HASH,
  computeAuditEventHash,
  generateTimeSortableEventId,
  verifyAuditHashChain,
  type VerifiableAuditRow,
} from "../execution/hash-chain.ts";

function buildChain(count: number): VerifiableAuditRow[] {
  const rows: VerifiableAuditRow[] = [];
  let prevHash = GENESIS_CHAIN_HASH;
  for (let seq = 1; seq <= count; seq += 1) {
    const input = {
      chainSeq: seq,
      eventId: generateTimeSortableEventId(1798690000000 + seq * 1000),
      eventTime: new Date(1798690000000 + seq * 1000).toISOString(),
      tenantId: "tenant-1",
      actorType: "agent",
      actorId: "eve",
      eventName: "sandbox.exec",
      verdict: "allow",
      riskClass: "read_only",
      actionDigest: String(seq).padStart(64, "0"),
      provider: "vercel-sandbox",
      isolationClass: "untrusted_linux",
      toolOrCmd: `echo step-${seq}`,
      status: "succeeded",
      prevEventHash: prevHash,
    };
    const eventHash = computeAuditEventHash(input);
    rows.push({ ...input, eventHash });
    prevHash = eventHash;
  }
  return rows;
}

describe("audit-hash-chain", () => {
  it("matches every shared TS/SQL audit hash parity fixture", () => {
    for (const fixture of AUDIT_HASH_PARITY_FIXTURES) {
      assert.equal(
        computeAuditEventHash(fixture.input),
        fixture.expectedHash,
        `Parity fixture failed: ${fixture.name}`,
      );
    }
  });

  it("verifies an intact chain with matching external anchor", () => {
    const chain = buildChain(4);
    const result = verifyAuditHashChain(chain, {
      anchor: {
        headSeq: 2,
        headEventHash: chain[1]!.eventHash,
      },
    });
    assert.deepEqual(result, {
      ok: true,
      checkedCount: 4,
      headSeq: 4,
      headEventHash: chain[3]!.eventHash,
    });
  });

  it("detects row tampering, deleted row gaps, reordering, and anchor mismatch", () => {
    const chain = buildChain(4);

    // Tampered payload
    const tampered = chain.map((row, idx) =>
      idx === 1 ? { ...row, toolOrCmd: "echo hacked" } : row,
    );
    const tamperedRes = verifyAuditHashChain(tampered);
    assert.equal(tamperedRes.ok, false);
    if (!tamperedRes.ok) {
      assert.equal(tamperedRes.failedSeq, 2);
    }

    // Deleted row / sequence gap
    const gapped = [chain[0]!, chain[2]!, chain[3]!];
    const gappedRes = verifyAuditHashChain(gapped);
    assert.equal(gappedRes.ok, false);

    // Reordered rows
    const reordered = [chain[1]!, chain[0]!, chain[2]!, chain[3]!];
    const reorderedRes = verifyAuditHashChain(reordered);
    assert.equal(reorderedRes.ok, false);

    // Anchor hash mismatch
    const badAnchor = verifyAuditHashChain(chain, {
      anchor: { headSeq: 3, headEventHash: "f".repeat(64) },
    });
    assert.equal(badAnchor.ok, false);

    // Truncated chain behind anchor
    const truncated = verifyAuditHashChain(chain.slice(0, 2), {
      anchor: { headSeq: 4, headEventHash: chain[3]!.eventHash },
    });
    assert.equal(truncated.ok, false);
  });

  it("generates time-sortable UUIDv7-shaped event IDs", () => {
    const a = generateTimeSortableEventId(1798690000000);
    const b = generateTimeSortableEventId(1798690005000);
    assert.match(a, /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    assert.ok(a < b);
  });
});
