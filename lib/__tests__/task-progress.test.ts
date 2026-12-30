import assert from "node:assert/strict";
import test, { describe } from "node:test";
import type { SessionStreamEvent } from "eve/client";
import { deriveTaskSteps } from "../chat/task-progress.ts";

function v27(
  event: Record<string, unknown>,
  line: number,
  index = 0,
): SessionStreamEvent {
  return {
    ...event,
    meta: {
      at: "2026-12-30T00:00:00.000Z",
      position: { line, index },
    },
  } as SessionStreamEvent;
}

describe("lib/chat/task-progress", () => {
  test("handles skill call capability", () => {
    const events: SessionStreamEvent[] = [
      v27(
        {
          type: "turn.started",
          data: { turnId: "turn-1", cause: { deliveryId: "d1" }, follows: null },
        },
        0,
      ),
      v27(
        {
          type: "call.requested",
          data: {
            callId: "call-skill-1",
            owner: { runId: "r1" },
            capability: { kind: "skill", name: "pmbok-risk" },
            input: { skill: "pmbok-risk" },
          },
        },
        1,
      ),
    ];

    const steps = deriveTaskSteps(events);
    assert.deepEqual(steps, [
      {
        id: "call-skill-1",
        title: "Loading skill",
        detail: "pmbok-risk",
        status: "in_progress",
      },
    ]);
  });

  test("handles subagent and remote agent capabilities", () => {
    const events: SessionStreamEvent[] = [
      v27(
        {
          type: "turn.started",
          data: { turnId: "turn-2", cause: { deliveryId: "d2" }, follows: null },
        },
        0,
      ),
      v27(
        {
          type: "call.requested",
          data: {
            callId: "call-sub-1",
            owner: { runId: "r1" },
            capability: { kind: "agent", name: "pmbok-specialist" },
            input: { topic: "risk" },
          },
        },
        1,
      ),
      v27(
        {
          type: "call.requested",
          data: {
            callId: "call-remote-1",
            owner: { runId: "r1" },
            capability: { kind: "agent", name: "ops-agent", remote: true },
            input: { query: "status" },
          },
        },
        2,
      ),
    ];

    const steps = deriveTaskSteps(events);
    assert.deepEqual(steps, [
      {
        id: "call-sub-1",
        title: "Running subagent",
        detail: "pmbok-specialist",
        status: "in_progress",
      },
      {
        id: "call-remote-1",
        title: "Running remote agent",
        detail: "ops-agent",
        status: "in_progress",
      },
    ]);
  });

  test("formats known and unknown tool capabilities and skips control/hidden calls", () => {
    const events: SessionStreamEvent[] = [
      v27(
        {
          type: "turn.started",
          data: { turnId: "turn-3", cause: { deliveryId: "d3" }, follows: null },
        },
        0,
      ),
      v27(
        {
          type: "call.requested",
          data: {
            callId: "call-ctrl-1",
            owner: { runId: "r1" },
            capability: { kind: "control", name: "wait" },
            input: {},
          },
        },
        1,
      ),
      v27(
        {
          type: "call.requested",
          data: {
            callId: "call-bash-1",
            owner: { runId: "r1" },
            capability: { kind: "tool", name: "bash" },
            input: { command: "ls -la" },
          },
        },
        2,
      ),
      v27(
        {
          type: "call.requested",
          data: {
            callId: "call-custom-1",
            owner: { runId: "r1" },
            capability: { kind: "tool", name: "custom_tool_name" },
            input: {},
          },
        },
        3,
      ),
    ];

    const steps = deriveTaskSteps(events);
    assert.deepEqual(steps, [
      {
        id: "call-bash-1",
        title: "Running sandbox command",
        detail: "ls -la",
        status: "in_progress",
      },
      {
        id: "call-custom-1",
        title: "Custom Tool Name",
        detail: undefined,
        status: "in_progress",
      },
    ]);
  });

  test("does not throw on malformed call.requested missing capability fields", () => {
    const events = [
      v27(
        {
          type: "turn.started",
          data: { turnId: "turn-4", cause: { deliveryId: "d4" }, follows: null },
        },
        0,
      ),
      v27(
        {
          type: "call.requested",
          data: { callId: "call-malformed-1", input: {} },
        },
        1,
      ),
    ] as unknown as SessionStreamEvent[];

    const steps = deriveTaskSteps(events);
    assert.deepEqual(steps, [
      {
        id: "call-malformed-1",
        title: "Running action",
        detail: undefined,
        status: "in_progress",
      },
    ]);
  });

  test("marks call failed with structured error message on call.settled", () => {
    const events: SessionStreamEvent[] = [
      v27(
        {
          type: "turn.started",
          data: { turnId: "turn-5", cause: { deliveryId: "d5" }, follows: null },
        },
        0,
      ),
      v27(
        {
          type: "call.requested",
          data: {
            callId: "call-err-1",
            owner: { runId: "r1" },
            capability: { kind: "tool", name: "bash" },
            input: { command: "exit 1" },
          },
        },
        1,
      ),
      v27(
        {
          type: "call.settled",
          data: {
            callId: "call-err-1",
            outcome: "failed",
            error: { code: "ERR", message: "boom" },
          },
        },
        2,
      ),
    ];

    const steps = deriveTaskSteps(events);
    assert.deepEqual(steps, [
      {
        id: "call-err-1",
        title: "Running sandbox command",
        detail: "Error: boom",
        status: "failed",
      },
    ]);
  });

  test("marks analysis step completed once calls are requested", () => {
    const events: SessionStreamEvent[] = [
      v27(
        {
          type: "turn.started",
          data: { turnId: "turn-6", cause: { deliveryId: "d6" }, follows: null },
        },
        0,
      ),
      v27(
        {
          type: "content.delta",
          data: { partId: "r_part", kind: "reasoning", delta: "Thinking..." },
        },
        1,
      ),
      v27(
        {
          type: "call.requested",
          data: {
            callId: "call-skill-2",
            owner: { runId: "r1" },
            capability: { kind: "skill", name: "pmbok-risk" },
            input: { skill: "pmbok-risk" },
          },
        },
        2,
      ),
    ];

    const steps = deriveTaskSteps(events);
    assert.deepEqual(steps, [
      {
        id: "analysis",
        title: "Analyzing request & planning tasks",
        status: "completed",
      },
      {
        id: "call-skill-2",
        title: "Loading skill",
        detail: "pmbok-risk",
        status: "in_progress",
      },
    ]);
  });

  test("returns fresh in-progress step when awaitingNextTurn after a settled turn", () => {
    const settledEvents: SessionStreamEvent[] = [
      v27(
        {
          type: "turn.started",
          data: { turnId: "turn-0", cause: { deliveryId: "d0" }, follows: null },
        },
        0,
      ),
      v27(
        {
          type: "content.delta",
          data: { partId: "t_part", kind: "text", delta: "Done" },
        },
        1,
      ),
      v27(
        {
          type: "turn.settled",
          data: { turnId: "turn-0", outcome: "completed" },
        },
        2,
      ),
    ];

    assert.deepEqual(deriveTaskSteps(settledEvents, { awaitingNextTurn: true }), [
      {
        id: "initial",
        title: "Analyzing request & planning tasks",
        status: "in_progress",
      },
    ]);
  });

  test("renders active turn steps when awaitingNextTurn and a new turn has started", () => {
    const openNewTurnEvents: SessionStreamEvent[] = [
      v27(
        {
          type: "turn.started",
          data: { turnId: "turn-0", cause: { deliveryId: "d0" }, follows: null },
        },
        0,
      ),
      v27(
        {
          type: "turn.settled",
          data: { turnId: "turn-0", outcome: "completed" },
        },
        1,
      ),
      v27(
        {
          type: "turn.started",
          data: { turnId: "turn-1", cause: { deliveryId: "d1" }, follows: "turn-0" },
        },
        2,
      ),
      v27(
        {
          type: "call.requested",
          data: {
            callId: "call-1",
            owner: { runId: "r1" },
            capability: { kind: "tool", name: "bash" },
            input: { command: "echo hi" },
          },
        },
        3,
      ),
    ];

    assert.deepEqual(
      deriveTaskSteps(openNewTurnEvents, { awaitingNextTurn: true }),
      [
        {
          id: "call-1",
          title: "Running sandbox command",
          detail: "echo hi",
          status: "in_progress",
        },
      ],
    );
  });

  test("includes plannedSteps as pending before turn starts and reconciles mid-turn", () => {
    const plannedSteps = [
      { id: "planned:0:bash", title: "Run tests", toolName: "bash" },
      { id: "planned:1:read_file", title: "Read report", toolName: "read_file" },
    ];

    assert.deepEqual(
      deriveTaskSteps([], { awaitingNextTurn: true, plannedSteps }),
      [
        {
          id: "initial",
          title: "Analyzing request & planning tasks",
          status: "in_progress",
        },
        { id: "planned:0:bash", title: "Run tests", status: "pending" },
        { id: "planned:1:read_file", title: "Read report", status: "pending" },
      ],
    );

    const midTurnEvents: SessionStreamEvent[] = [
      v27(
        {
          type: "turn.started",
          data: { turnId: "turn-0", cause: { deliveryId: "d0" }, follows: null },
        },
        0,
      ),
      v27(
        {
          type: "call.requested",
          data: {
            callId: "call-bash",
            owner: { runId: "r1" },
            capability: { kind: "tool", name: "bash" },
            input: { command: "pnpm test" },
          },
        },
        1,
      ),
    ];
    assert.deepEqual(deriveTaskSteps(midTurnEvents, { plannedSteps }), [
      {
        id: "call-bash",
        title: "Running sandbox command",
        detail: "pnpm test",
        status: "in_progress",
      },
      { id: "planned:1:read_file", title: "Read report", status: "pending" },
    ]);

    const settledEvents: SessionStreamEvent[] = [
      ...midTurnEvents,
      v27(
        {
          type: "turn.settled",
          data: { turnId: "turn-0", outcome: "completed" },
        },
        2,
      ),
    ];
    assert.deepEqual(deriveTaskSteps(settledEvents, { plannedSteps }), [
      {
        id: "call-bash",
        title: "Running sandbox command",
        detail: "pnpm test",
        status: "completed",
      },
      { id: "planned:1:read_file", title: "Read report", status: "completed" },
    ]);
  });

  test("marks step failed on model.settled failure", () => {
    const events: SessionStreamEvent[] = [
      v27(
        {
          type: "turn.started",
          data: { turnId: "turn-7", cause: { deliveryId: "d7" }, follows: null },
        },
        0,
      ),
      v27(
        {
          type: "model.settled",
          data: {
            runId: "r1",
            outcome: "failed",
            error: { code: "MODEL_ERR", message: "Rate limit exceeded" },
          },
        },
        1,
      ),
    ];

    const steps = deriveTaskSteps(events);
    assert.deepEqual(steps, [
      {
        id: "initial",
        title: "Analyzing request & planning tasks",
        status: "failed",
        detail: "Rate limit exceeded",
      },
    ]);
  });
});
