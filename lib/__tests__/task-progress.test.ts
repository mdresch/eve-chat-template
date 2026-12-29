import assert from "node:assert/strict";
import test, { describe } from "node:test";
import type { HandleMessageStreamEvent } from "eve/client";
import { deriveTaskSteps } from "../chat/task-progress.ts";

describe("lib/chat/task-progress", () => {
  test("handles load-skill action without toolName", () => {
    const events: HandleMessageStreamEvent[] = [
      {
        type: "turn.started",
        data: { sequence: 1, turnId: "turn-1" },
      },
      {
        type: "actions.requested",
        data: {
          sequence: 2,
          stepIndex: 0,
          turnId: "turn-1",
          actions: [
            {
              kind: "load-skill",
              callId: "call-skill-1",
              input: { skill: "pmbok-risk" },
            },
          ],
        },
      },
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

  test("handles subagent-call and remote-agent-call actions without toolName", () => {
    const events: HandleMessageStreamEvent[] = [
      {
        type: "turn.started",
        data: { sequence: 1, turnId: "turn-2" },
      },
      {
        type: "actions.requested",
        data: {
          sequence: 2,
          stepIndex: 0,
          turnId: "turn-2",
          actions: [
            {
              kind: "subagent-call",
              callId: "call-sub-1",
              description: "Analyze schedule",
              input: { topic: "risk" },
              name: "PMBOK",
              nodeId: "node-1",
              subagentName: "pmbok-specialist",
            },
            {
              kind: "remote-agent-call",
              callId: "call-remote-1",
              description: "Query remote",
              input: { query: "status" },
              name: "Remote",
              nodeId: "node-2",
              remoteAgentName: "ops-agent",
            },
          ],
        },
      },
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

  test("formats known and unknown tool-call actions", () => {
    const events: HandleMessageStreamEvent[] = [
      {
        type: "turn.started",
        data: { sequence: 1, turnId: "turn-3" },
      },
      {
        type: "actions.requested",
        data: {
          sequence: 2,
          stepIndex: 0,
          turnId: "turn-3",
          actions: [
            {
              kind: "tool-call",
              callId: "call-bash-1",
              toolName: "bash",
              input: { command: "ls -la" },
            },
            {
              kind: "tool-call",
              callId: "call-custom-1",
              toolName: "custom_tool_name",
              input: {},
            },
          ],
        },
      },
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

  test("does not throw on malformed persisted action missing kind and toolName", () => {
    const events = [
      {
        type: "turn.started",
        data: { sequence: 1, turnId: "turn-4" },
      },
      {
        type: "actions.requested",
        data: {
          sequence: 2,
          stepIndex: 0,
          turnId: "turn-4",
          actions: [{ callId: "call-malformed-1", input: {} }],
        },
      },
    ] as unknown as HandleMessageStreamEvent[];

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

  test("marks action failed with structured ActionResultError message", () => {
    const events: HandleMessageStreamEvent[] = [
      {
        type: "turn.started",
        data: { sequence: 1, turnId: "turn-5" },
      },
      {
        type: "actions.requested",
        data: {
          sequence: 2,
          stepIndex: 0,
          turnId: "turn-5",
          actions: [
            {
              kind: "tool-call",
              callId: "call-err-1",
              toolName: "bash",
              input: { command: "exit 1" },
            },
          ],
        },
      },
      {
        type: "action.result",
        data: {
          sequence: 3,
          stepIndex: 0,
          turnId: "turn-5",
          status: "failed",
          error: { code: "ERR", message: "boom" },
          result: {
            kind: "tool-result",
            callId: "call-err-1",
            toolName: "bash",
            output: "boom",
            isError: true,
          },
        },
      },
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

  test("marks analysis step completed once actions are requested", () => {
    const events: HandleMessageStreamEvent[] = [
      {
        type: "turn.started",
        data: { sequence: 1, turnId: "turn-6" },
      },
      {
        type: "reasoning.appended",
        data: {
          sequence: 2,
          stepIndex: 0,
          turnId: "turn-6",
          reasoningDelta: "Thinking...",
          reasoningSoFar: "Thinking...",
        },
      },
      {
        type: "actions.requested",
        data: {
          sequence: 3,
          stepIndex: 0,
          turnId: "turn-6",
          actions: [
            {
              kind: "load-skill",
              callId: "call-skill-2",
              input: { skill: "pmbok-risk" },
            },
          ],
        },
      },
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
    const settledEvents: HandleMessageStreamEvent[] = [
      {
        type: "turn.started",
        data: { sequence: 0, turnId: "turn-0" },
      },
      {
        type: "message.appended",
        data: {
          sequence: 0,
          stepIndex: 0,
          turnId: "turn-0",
          messageDelta: "Done",
          messageSoFar: "Done",
        },
      },
      {
        type: "turn.completed",
        data: { sequence: 0, turnId: "turn-0" },
      },
      {
        type: "session.waiting",
        data: {
          continuationToken: "eve:tok-1",
          wait: "next-user-message",
        },
      },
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
    const openNewTurnEvents: HandleMessageStreamEvent[] = [
      {
        type: "turn.started",
        data: { sequence: 0, turnId: "turn-0" },
      },
      {
        type: "turn.completed",
        data: { sequence: 0, turnId: "turn-0" },
      },
      {
        type: "turn.started",
        data: { sequence: 1, turnId: "turn-1" },
      },
      {
        type: "actions.requested",
        data: {
          sequence: 1,
          stepIndex: 0,
          turnId: "turn-1",
          actions: [
            {
              kind: "tool-call",
              callId: "call-1",
              toolName: "bash",
              input: { command: "echo hi" },
            },
          ],
        },
      },
    ];

    assert.deepEqual(deriveTaskSteps(openNewTurnEvents, { awaitingNextTurn: true }), [
      {
        id: "call-1",
        title: "Running sandbox command",
        detail: "echo hi",
        status: "in_progress",
      },
    ]);
  });

  test("includes plannedSteps as pending before turn starts and reconciles mid-turn", () => {
    const plannedSteps = [
      { id: "planned:0:bash", title: "Run tests", toolName: "bash" },
      { id: "planned:1:read_file", title: "Read report", toolName: "read_file" },
    ];

    // Before the new turn starts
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

    // Mid-turn: first planned tool (bash) has started, second (read_file) is still pending
    const midTurnEvents: HandleMessageStreamEvent[] = [
      { type: "turn.started", data: { sequence: 0, turnId: "turn-0" } },
      {
        type: "actions.requested",
        data: {
          sequence: 0,
          stepIndex: 0,
          turnId: "turn-0",
          actions: [
            {
              kind: "tool-call",
              callId: "call-bash",
              toolName: "bash",
              input: { command: "pnpm test" },
            },
          ],
        },
      },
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

    // Settled turn marks remaining planned steps completed
    const settledEvents: HandleMessageStreamEvent[] = [
      ...midTurnEvents,
      { type: "turn.completed", data: { sequence: 0, turnId: "turn-0" } },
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
});
