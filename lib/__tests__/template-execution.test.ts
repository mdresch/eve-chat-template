import assert from "node:assert/strict";
import test, { describe } from "node:test";
import {
  buildTemplateClientContext,
  derivePlannedStepsFromTemplate,
  resolveTemplateToolCalls,
  selectTemplateVersionForRun,
} from "../templates/execution.ts";
import type { ChatTemplateWithVersionsDto } from "../templates/types.ts";

function createSampleTemplate(): ChatTemplateWithVersionsDto {
  return {
    id: "tpl-1",
    userId: "user-1",
    slug: "deploy-check",
    name: "Deploy Check",
    description: "Verify staging readiness.",
    category: "ops",
    activeVersionId: "ver-1",
    experimentVersionId: "ver-2",
    experimentTrafficPct: 30,
    createdAt: "2026-12-28T00:00:00.000Z",
    updatedAt: "2026-12-28T00:00:00.000Z",
    versions: [
      {
        id: "ver-2",
        templateId: "tpl-1",
        versionNumber: 2,
        status: "published",
        body: "Experiment body",
        parametersSchema: [],
        toolCalls: [],
        hints: null,
        changelog: "v2 experiment",
        createdAt: "2026-12-28T00:00:00.000Z",
      },
      {
        id: "ver-1",
        templateId: "tpl-1",
        versionNumber: 1,
        status: "published",
        body: "Active body",
        parametersSchema: [],
        toolCalls: [],
        hints: null,
        changelog: "v1 active",
        createdAt: "2026-12-28T00:00:00.000Z",
      },
    ],
  };
}

describe("lib/templates/execution", () => {
  test("selectTemplateVersionForRun routes between active and A/B experiment versions", () => {
    const template = createSampleTemplate();

    const exp = selectTemplateVersionForRun(template, 0.1);
    assert.equal(exp?.variant, "experiment");
    assert.equal(exp?.version.id, "ver-2");

    const active = selectTemplateVersionForRun(template, 0.5);
    assert.equal(active?.variant, "active");
    assert.equal(active?.version.id, "ver-1");

    const noPublished = selectTemplateVersionForRun({
      ...template,
      activeVersionId: null,
      experimentVersionId: null,
      versions: template.versions.map((v) => ({ ...v, status: "draft" as const })),
    });
    assert.equal(noPublished, null);
  });

  test("resolveTemplateToolCalls resolves nested args strictly and fails on missing variables", () => {
    const okResult = resolveTemplateToolCalls(
      [
        {
          toolName: "bash",
          description: "Check branch",
          argsTemplate: {
            command: "git status -sb {{branch}}",
            nested: { flags: ["--env={{env}}", 1] },
          },
        },
      ],
      { branch: "main", env: "staging" },
    );

    assert.equal(okResult.ok, true);
    assert.deepEqual(okResult.resolved, [
      {
        toolName: "bash",
        description: "Check branch",
        args: {
          command: "git status -sb main",
          nested: { flags: ["--env=staging", 1] },
        },
      },
    ]);

    const errResult = resolveTemplateToolCalls(
      [
        {
          toolName: "bash",
          argsTemplate: { command: "echo {{missing_var}}" },
        },
      ],
      {},
    );
    assert.equal(errResult.ok, false);
    if (!errResult.ok) {
      assert.ok(
        errResult.diagnostics.some(
          (d) => d.code === "UNKNOWN_VARIABLE" && d.severity === "error",
        ),
      );
    }
  });

  test("derivePlannedStepsFromTemplate and buildTemplateClientContext produce structured metadata", () => {
    const resolved = [
      { toolName: "bash", description: "Run tests", args: { command: "pnpm test" } },
      { toolName: "read_file", args: { filePath: "package.json" } },
    ];
    const plannedSteps = derivePlannedStepsFromTemplate(resolved);
    assert.deepEqual(plannedSteps, [
      { id: "planned:0:bash", title: "Run tests", toolName: "bash" },
      { id: "planned:1:read_file", title: "Run Read File", toolName: "read_file" },
    ]);

    const clientContext = buildTemplateClientContext({
      templateSlug: "deploy-check",
      templateName: "Deploy Check",
      versionNumber: 2,
      variant: "experiment",
      toolCalls: resolved,
      followUps: ["Summarize failures"],
      plannedSteps,
    });
    assert.match(clientContext, /deploy-check/);
    assert.match(clientContext, /v2/);
    assert.match(clientContext, /experiment/);
    assert.match(clientContext, /bash — Run tests/);
    assert.match(clientContext, /respect enabled connections/);
  });
});
