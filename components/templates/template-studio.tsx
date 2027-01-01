"use client";

import { useMemo, useState } from "react";
import {
  AlertTriangleIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  Code2Icon,
  CopyIcon,
  DownloadIcon,
  HistoryIcon,
  Loader2Icon,
  PlusIcon,
  RocketIcon,
  RotateCcwIcon,
  SaveIcon,
  SearchIcon,
  SparklesIcon,
  Trash2Icon,
} from "lucide-react";
import {
  createTemplateAction,
  createTemplateVersionAction,
  deleteTemplateAction,
  publishTemplateVersionAction,
  rollbackTemplateVersionAction,
  updateTemplateExperimentAction,
  updateTemplateMetadataAction,
} from "@/app/actions/templates";
import { AgentSpecPanel } from "@/components/templates/agent-spec-panel";
import { Markdown } from "@/components/chat/markdown";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Textarea } from "@/components/ui/textarea";
import type { Viewer } from "@/lib/chat/types";
import {
  BUILTIN_TEMPLATE_BLOCK_LIST,
  BUILTIN_TEMPLATE_BLOCKS,
} from "@/lib/templates/blocks";
import {
  computeLineDiff,
  generateTemplatesDocumentation,
} from "@/lib/templates/docs";
import {
  renderTemplate,
  type TemplateErrorMode,
} from "@/lib/templates/engine";
import {
  STARTER_TEMPLATE_PRESETS,
  parseParametersSchemaJson,
  serializeParametersSchemaJson,
  type TemplateStarterPreset,
} from "@/lib/templates/presets";
import {
  slugifyTemplateName,
  type ChatTemplateVersionDto,
  type ChatTemplateWithVersionsDto,
  type TemplateAgentSpec,
  type TemplateParameterDefinition,
  type TemplateParameterType,
  type TemplateToolCallDefinition,
} from "@/lib/templates/types";
import { cn } from "@/lib/utils";

type ParameterDraft = {
  id: string;
  name: string;
  label: string;
  type: TemplateParameterType;
  required: boolean;
  defaultValue: string;
  description: string;
  optionsText: string;
};

type ToolCallDraft = {
  id: string;
  toolName: string;
  description: string;
  argsJson: string;
};

const DEFAULT_TEMPLATE_BODY = [
  "Hi {{user.name}}, let's review **{{project | default:\"this repository\"}}**.",
  "",
  "{{> tool_usage_instructions}}",
  "",
  "{{#if tool_result.summary}}",
  "{{> error_summary}}",
  "{{/if}}",
  "",
  "{{> next_steps_hint}}",
].join("\n");

function buildDefaultSampleContext(
  viewer: Pick<Viewer, "name" | "email">,
  params: readonly ParameterDraft[],
): Record<string, unknown> {
  const sample: Record<string, unknown> = {
    user: { name: viewer.name, email: viewer.email },
    chat: { id: "chat_preview", title: "Preview session" },
    turn: { lastAssistantText: "Previous assistant response.", messageCount: 2 },
    tool_result: {
      summary: "Build exited with code 0.",
      lastToolName: "bash",
      status: "completed",
    },
    connections: { enabled: ["linear", "notion"] },
    files: [
      { path: "lib/templates/engine.ts", status: "added" },
      { path: "components/chat/sidebar.tsx", status: "modified" },
    ],
  };

  for (const param of params) {
    const trimmedName = param.name.trim();
    if (!trimmedName) continue;
    const rawDefault = param.defaultValue.trim();
    let value: unknown;
    if (param.type === "number") {
      value = rawDefault !== "" && !Number.isNaN(Number(rawDefault)) ? Number(rawDefault) : 0;
    } else if (param.type === "boolean") {
      value = rawDefault === "true";
    } else if (param.type === "enum") {
      const firstOption = param.optionsText
        .split(",")
        .map((opt) => opt.trim())
        .find(Boolean);
      value = rawDefault || firstOption || "option";
    } else {
      value = rawDefault || `<${trimmedName}>`;
    }
    sample[trimmedName] = value;
  }

  return sample;
}

function toParameterDrafts(
  defs: readonly TemplateParameterDefinition[],
): ParameterDraft[] {
  return defs.map((def, idx) => ({
    id: `${idx}:${def.name}`,
    name: def.name,
    label: def.label ?? "",
    type: def.type,
    required: Boolean(def.required),
    defaultValue: def.default !== undefined ? String(def.default) : "",
    description: def.description ?? "",
    optionsText: def.options?.join(", ") ?? "",
  }));
}

function toParameterDefinitions(
  drafts: readonly ParameterDraft[],
): TemplateParameterDefinition[] {
  return drafts
    .map((draft) => {
      const name = draft.name.trim();
      if (!name) return null;
      const options =
        draft.type === "enum"
          ? draft.optionsText
              .split(",")
              .map((opt) => opt.trim())
              .filter(Boolean)
          : undefined;
      let defaultValue: string | number | boolean | undefined;
      const rawDefault = draft.defaultValue.trim();
      if (rawDefault !== "") {
        if (draft.type === "number" && !Number.isNaN(Number(rawDefault))) {
          defaultValue = Number(rawDefault);
        } else if (draft.type === "boolean") {
          defaultValue = rawDefault === "true";
        } else {
          defaultValue = rawDefault;
        }
      }
      return {
        name,
        label: draft.label.trim() || undefined,
        type: draft.type,
        required: draft.required,
        default: defaultValue,
        description: draft.description.trim() || undefined,
        options: options && options.length > 0 ? options : undefined,
      } satisfies TemplateParameterDefinition;
    })
    .filter((entry) => entry !== null);
}

function toToolCallDrafts(
  defs: readonly TemplateToolCallDefinition[],
): ToolCallDraft[] {
  return defs.map((def, idx) => ({
    id: `${idx}:${def.toolName}`,
    toolName: def.toolName,
    description: def.description ?? "",
    argsJson: JSON.stringify(def.argsTemplate, null, 2),
  }));
}

function parseToolCallDrafts(drafts: readonly ToolCallDraft[]): {
  ok: true;
  toolCalls: TemplateToolCallDefinition[];
} | {
  ok: false;
  error: string;
} {
  const toolCalls: TemplateToolCallDefinition[] = [];
  for (const draft of drafts) {
    const toolName = draft.toolName.trim();
    if (!toolName) continue;
    let parsedArgs: unknown;
    try {
      parsedArgs = JSON.parse(draft.argsJson.trim() || "{}");
    } catch {
      return {
        ok: false,
        error: `Invalid JSON arguments for tool call "${toolName}".`,
      };
    }
    if (typeof parsedArgs !== "object" || parsedArgs === null || Array.isArray(parsedArgs)) {
      return {
        ok: false,
        error: `Tool call "${toolName}" args must be a JSON object.`,
      };
    }
    toolCalls.push({
      toolName,
      description: draft.description.trim() || undefined,
      argsTemplate: parsedArgs as Record<string, unknown>,
    });
  }
  return { ok: true, toolCalls };
}

function getActiveOrLatestVersion(
  template: ChatTemplateWithVersionsDto,
): ChatTemplateVersionDto | null {
  return (
    template.versions.find((v) => v.id === template.activeVersionId) ??
    template.versions[0] ??
    null
  );
}

export function TemplateStudio({
  initialTemplates,
  migrationRequired,
  viewer,
}: {
  readonly initialTemplates: readonly ChatTemplateWithVersionsDto[];
  readonly migrationRequired: boolean;
  readonly viewer: Viewer;
}) {
  const [templates, setTemplates] = useState<ChatTemplateWithVersionsDto[]>([
    ...initialTemplates,
  ]);
  const [selectedTemplateId, setSelectedTemplateId] = useState<string | null>(
    initialTemplates[0]?.id ?? null,
  );
  const [loadedVersionId, setLoadedVersionId] = useState<string | null>(() => {
    const first = initialTemplates[0];
    return first ? (getActiveOrLatestVersion(first)?.id ?? null) : null;
  });
  const [searchQuery, setSearchQuery] = useState("");

  const initialTemplate = initialTemplates[0] ?? null;
  const initialVersion = initialTemplate
    ? getActiveOrLatestVersion(initialTemplate)
    : null;

  const [name, setName] = useState(initialTemplate?.name ?? "New Prompt Template");
  const [slug, setSlug] = useState(initialTemplate?.slug ?? "new-prompt-template");
  const [category, setCategory] = useState(initialTemplate?.category ?? "engineering");
  const [description, setDescription] = useState(initialTemplate?.description ?? "");
  const [changelog, setChangelog] = useState("");
  const [body, setBody] = useState(initialVersion?.body ?? DEFAULT_TEMPLATE_BODY);
  const [params, setParams] = useState<ParameterDraft[]>(
    initialVersion ? toParameterDrafts(initialVersion.parametersSchema) : [],
  );
  const [toolCalls, setToolCalls] = useState<ToolCallDraft[]>(
    initialVersion ? toToolCallDrafts(initialVersion.toolCalls) : [],
  );
  const [helpText, setHelpText] = useState(initialVersion?.hints?.helpText ?? "");
  const [followUpsText, setFollowUpsText] = useState(
    initialVersion?.hints?.followUps?.join("\n") ?? "",
  );
  const [agentSpec, setAgentSpec] = useState<TemplateAgentSpec | null>(
    initialVersion?.agentSpec ?? null,
  );
  const [advancedOpen, setAdvancedOpen] = useState(false);

  const [previewMode, setPreviewMode] = useState<TemplateErrorMode>("lenient");
  const [sampleJson, setSampleJson] = useState(() =>
    JSON.stringify(
      buildDefaultSampleContext(
        viewer,
        initialVersion ? toParameterDrafts(initialVersion.parametersSchema) : [],
      ),
      null,
      2,
    ),
  );

  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<{
    readonly ok: boolean;
    readonly text: string;
  } | null>(null);
  const [docsCopied, setDocsCopied] = useState(false);

  const [historyOpen, setHistoryOpen] = useState(false);
  const [diffVersionId, setDiffVersionId] = useState<string | null>(null);
  const [expVersionId, setExpVersionId] = useState<string>("__none__");
  const [expTrafficPct, setExpTrafficPct] = useState<string>("0");

  const [importParamsOpen, setImportParamsOpen] = useState(false);
  const [importParamsJson, setImportParamsJson] = useState("");
  const [importParamsError, setImportParamsError] = useState<string | null>(null);

  const selectedTemplate = useMemo(
    () => templates.find((item) => item.id === selectedTemplateId) ?? null,
    [selectedTemplateId, templates],
  );

  const filteredTemplates = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return templates;
    return templates.filter(
      (item) =>
        item.name.toLowerCase().includes(q) ||
        item.slug.toLowerCase().includes(q) ||
        (item.category ?? "").toLowerCase().includes(q),
    );
  }, [searchQuery, templates]);

  const loadTemplateIntoEditor = (
    template: ChatTemplateWithVersionsDto | null,
    version?: ChatTemplateVersionDto | null,
  ) => {
    if (!template) {
      setSelectedTemplateId(null);
      setLoadedVersionId(null);
      setName("New Prompt Template");
      setSlug("new-prompt-template");
      setCategory("engineering");
      setDescription("");
      setChangelog("");
      setBody(DEFAULT_TEMPLATE_BODY);
      setParams([]);
      setToolCalls([]);
      setHelpText("");
      setFollowUpsText("");
      setAgentSpec(null);
      setSampleJson(
        JSON.stringify(buildDefaultSampleContext(viewer, []), null, 2),
      );
      setStatusMessage(null);
      return;
    }

    const targetVersion = version ?? getActiveOrLatestVersion(template);
    const nextParams = targetVersion
      ? toParameterDrafts(targetVersion.parametersSchema)
      : [];

    setSelectedTemplateId(template.id);
    setLoadedVersionId(targetVersion?.id ?? null);
    setName(template.name);
    setSlug(template.slug);
    setCategory(template.category ?? "");
    setDescription(template.description ?? "");
    setChangelog("");
    setBody(targetVersion?.body ?? "");
    setParams(nextParams);
    setToolCalls(targetVersion ? toToolCallDrafts(targetVersion.toolCalls) : []);
    setHelpText(targetVersion?.hints?.helpText ?? "");
    setFollowUpsText(targetVersion?.hints?.followUps?.join("\n") ?? "");
    setAgentSpec(targetVersion?.agentSpec ?? null);
    setSampleJson(
      JSON.stringify(buildDefaultSampleContext(viewer, nextParams), null, 2),
    );
    setStatusMessage(null);
  };

  const loadPresetIntoEditor = (preset: TemplateStarterPreset) => {
    const nextParams = toParameterDrafts(preset.parametersSchema);
    setSelectedTemplateId(null);
    setLoadedVersionId(null);
    setName(preset.name);
    setSlug(preset.slug);
    setCategory(preset.category);
    setDescription(preset.description);
    setChangelog("Initial draft from starter preset");
    setBody(preset.body);
    setParams(nextParams);
    setToolCalls([]);
    setHelpText(preset.hints.helpText ?? "");
    setFollowUpsText(preset.hints.followUps?.join("\n") ?? "");
    setAgentSpec(null);
    setSampleJson(
      JSON.stringify(
        {
          ...buildDefaultSampleContext(viewer, nextParams),
          ...preset.sampleValues,
        },
        null,
        2,
      ),
    );
    setStatusMessage({
      ok: true,
      text: `Loaded "${preset.name}" starter preset. Click "Create Template" to save it.`,
    });
  };

  const openImportParamsDialog = () => {
    const currentDefs = toParameterDefinitions(params);
    setImportParamsJson(
      currentDefs.length > 0 ? serializeParametersSchemaJson(currentDefs) : "[]",
    );
    setImportParamsError(null);
    setImportParamsOpen(true);
  };

  const handleApplyImportedParams = () => {
    const result = parseParametersSchemaJson(importParamsJson);
    if (!result.ok) {
      setImportParamsError(result.error);
      return;
    }

    const nextDrafts = toParameterDrafts(result.parameters);
    setParams(nextDrafts);
    const defaultSample = buildDefaultSampleContext(viewer, nextDrafts);
    const mergedSample = parsedSample.ok
      ? { ...defaultSample, ...parsedSample.data }
      : defaultSample;
    setSampleJson(JSON.stringify(mergedSample, null, 2));
    setImportParamsOpen(false);
    setImportParamsError(null);
    setStatusMessage({
      ok: true,
      text: `Imported ${result.parameters.length} parameter${result.parameters.length === 1 ? "" : "s"} from JSON.`,
    });
  };

  const upsertTemplate = (updated: ChatTemplateWithVersionsDto) => {
    setTemplates((prev) => {
      const idx = prev.findIndex((item) => item.id === updated.id);
      if (idx === -1) return [updated, ...prev];
      const next = [...prev];
      next[idx] = updated;
      return next;
    });
  };

  const parsedSample = useMemo(() => {
    try {
      const value = JSON.parse(sampleJson || "{}") as unknown;
      if (typeof value !== "object" || value === null || Array.isArray(value)) {
        return {
          ok: false as const,
          error: "Sample context must be a JSON object.",
          data: {} as Record<string, unknown>,
        };
      }
      return {
        ok: true as const,
        error: null,
        data: value as Record<string, unknown>,
      };
    } catch (error) {
      return {
        ok: false as const,
        error:
          error instanceof Error ? error.message : "Invalid JSON in sample context.",
        data: {} as Record<string, unknown>,
      };
    }
  }, [sampleJson]);

  const renderedPreview = useMemo(
    () =>
      renderTemplate(body, parsedSample.data, {
        mode: previewMode,
        partials: BUILTIN_TEMPLATE_BLOCKS,
      }),
    [body, parsedSample.data, previewMode],
  );

  const errorCount = renderedPreview.diagnostics.filter(
    (d) => d.severity === "error",
  ).length;
  const warningCount = renderedPreview.diagnostics.filter(
    (d) => d.severity === "warning",
  ).length;

  const buildHintsPayload = () => {
    const trimmedHelp = helpText.trim();
    const followUps = followUpsText
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);
    if (!trimmedHelp && followUps.length === 0) {
      return null;
    }
    return {
      helpText: trimmedHelp || undefined,
      followUps: followUps.length > 0 ? followUps : undefined,
    };
  };

  const handleSaveMetadata = async () => {
    if (!selectedTemplate) return;
    setBusyAction("metadata");
    setStatusMessage(null);
    try {
      const updated = await updateTemplateMetadataAction({
        templateId: selectedTemplate.id,
        name,
        slug: slug || slugifyTemplateName(name),
        category: category || null,
        description: description || null,
      });
      upsertTemplate(updated);
      setSlug(updated.slug);
      setStatusMessage({ ok: true, text: "Template metadata updated." });
    } catch (error) {
      setStatusMessage({
        ok: false,
        text: error instanceof Error ? error.message : "Failed to update metadata.",
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleCreateOrSaveDraft = async () => {
    const parsedTools = parseToolCallDrafts(toolCalls);
    if (!parsedTools.ok) {
      setStatusMessage({ ok: false, text: parsedTools.error });
      return;
    }

    setBusyAction("save");
    setStatusMessage(null);
    try {
      if (!selectedTemplate) {
        const created = await createTemplateAction({
          name,
          slug: slug || slugifyTemplateName(name),
          category: category || null,
          description: description || null,
          body,
          parametersSchema: toParameterDefinitions(params),
          toolCalls: parsedTools.toolCalls,
          hints: buildHintsPayload(),
          agentSpec,
          changelog: changelog || "Initial draft",
        });
        upsertTemplate(created);
        setSelectedTemplateId(created.id);
        setLoadedVersionId(created.versions[0]?.id ?? null);
        setSlug(created.slug);
        setChangelog("");
        setStatusMessage({ ok: true, text: "Created template (v1 draft)." });
      } else {
        const updated = await createTemplateVersionAction({
          templateId: selectedTemplate.id,
          body,
          parametersSchema: toParameterDefinitions(params),
          toolCalls: parsedTools.toolCalls,
          hints: buildHintsPayload(),
          agentSpec,
          changelog: changelog || null,
        });
        upsertTemplate(updated);
        const latest = updated.versions[0];
        setLoadedVersionId(latest?.id ?? null);
        setChangelog("");
        setStatusMessage({
          ok: true,
          text: `Saved new draft version v${latest?.versionNumber ?? "?"}.`,
        });
      }
    } catch (error) {
      setStatusMessage({
        ok: false,
        text: error instanceof Error ? error.message : "Failed to save template.",
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handlePublishVersion = async (versionId?: string) => {
    if (!selectedTemplate) return;
    const targetVersionId = versionId ?? loadedVersionId ?? selectedTemplate.versions[0]?.id;
    if (!targetVersionId) return;

    setBusyAction(`publish:${targetVersionId}`);
    setStatusMessage(null);
    try {
      const updated = await publishTemplateVersionAction({
        templateId: selectedTemplate.id,
        versionId: targetVersionId,
      });
      upsertTemplate(updated);
      const published = updated.versions.find((v) => v.id === targetVersionId);
      setStatusMessage({
        ok: true,
        text: `Published v${published?.versionNumber ?? "?"} as the active version.`,
      });
    } catch (error) {
      setStatusMessage({
        ok: false,
        text: error instanceof Error ? error.message : "Failed to publish version.",
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleRollback = async (versionId: string) => {
    if (!selectedTemplate) return;
    setBusyAction(`rollback:${versionId}`);
    setStatusMessage(null);
    try {
      const updated = await rollbackTemplateVersionAction({
        templateId: selectedTemplate.id,
        versionId,
      });
      upsertTemplate(updated);
      const target = updated.versions.find((v) => v.id === versionId);
      if (target) {
        loadTemplateIntoEditor(updated, target);
      }
      setStatusMessage({
        ok: true,
        text: `Rolled back active version to v${target?.versionNumber ?? "?"}.`,
      });
    } catch (error) {
      setStatusMessage({
        ok: false,
        text: error instanceof Error ? error.message : "Failed to roll back version.",
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleSaveExperiment = async () => {
    if (!selectedTemplate) return;
    const numericTraffic = Number(expTrafficPct);
    if (Number.isNaN(numericTraffic) || numericTraffic < 0 || numericTraffic > 100) {
      setStatusMessage({
        ok: false,
        text: "Experiment traffic percentage must be between 0 and 100.",
      });
      return;
    }

    setBusyAction("experiment");
    setStatusMessage(null);
    try {
      const updated = await updateTemplateExperimentAction({
        templateId: selectedTemplate.id,
        experimentVersionId: expVersionId === "__none__" ? null : expVersionId,
        experimentTrafficPct: expVersionId === "__none__" ? 0 : numericTraffic,
      });
      upsertTemplate(updated);
      setStatusMessage({ ok: true, text: "A/B experiment settings saved." });
    } catch (error) {
      setStatusMessage({
        ok: false,
        text:
          error instanceof Error ? error.message : "Failed to update experiment.",
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleDeleteTemplate = async (templateId: string) => {
    setBusyAction(`delete:${templateId}`);
    setStatusMessage(null);
    try {
      await deleteTemplateAction(templateId);
      const remaining = templates.filter((item) => item.id !== templateId);
      setTemplates(remaining);
      if (selectedTemplateId === templateId) {
        loadTemplateIntoEditor(remaining[0] ?? null);
      }
      setStatusMessage({ ok: true, text: "Template deleted." });
    } catch (error) {
      setStatusMessage({
        ok: false,
        text: error instanceof Error ? error.message : "Failed to delete template.",
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleCopyDocs = async () => {
    const entries = templates.flatMap((template) => {
      const active =
        template.versions.find((v) => v.id === template.activeVersionId) ??
        template.versions.find((v) => v.status === "published");
      if (!active) return [];
      return [
        {
          name: template.name,
          slug: template.slug,
          category: template.category,
          description: template.description,
          versionNumber: active.versionNumber,
          body: active.body,
          parametersSchema: active.parametersSchema,
          toolCalls: active.toolCalls,
        },
      ];
    });
    const docs = generateTemplatesDocumentation(entries);
    try {
      await navigator.clipboard.writeText(docs.markdown);
      setDocsCopied(true);
      window.setTimeout(() => setDocsCopied(false), 2000);
    } catch {
      setStatusMessage({ ok: false, text: "Clipboard copy failed." });
    }
  };

  const openHistoryDialog = () => {
    if (!selectedTemplate) return;
    setDiffVersionId(selectedTemplate.versions[0]?.id ?? null);
    setExpVersionId(selectedTemplate.experimentVersionId ?? "__none__");
    setExpTrafficPct(String(selectedTemplate.experimentTrafficPct));
    setHistoryOpen(true);
  };

  const activeVersion = selectedTemplate
    ? selectedTemplate.versions.find((v) => v.id === selectedTemplate.activeVersionId) ??
      null
    : null;
  const diffTargetVersion = selectedTemplate
    ? selectedTemplate.versions.find((v) => v.id === diffVersionId) ?? null
    : null;
  const diffLines = useMemo(() => {
    if (!diffTargetVersion) return [];
    const baseBody = activeVersion?.body ?? "";
    return computeLineDiff(baseBody, diffTargetVersion.body);
  }, [activeVersion?.body, diffTargetVersion]);

  const publishedVersions = selectedTemplate
    ? selectedTemplate.versions.filter((v) => v.status === "published")
    : [];

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3 pt-14 md:pt-3">
        <div className="min-w-0">
          <h1 className="text-base font-medium text-foreground">
            Template Studio
          </h1>
          <p className="text-xs text-muted-foreground">
            Author, version, preview, and document reusable eve chat templates.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            onClick={() => void handleCopyDocs()}
            size="sm"
            type="button"
            variant="outline"
          >
            {docsCopied ? (
              <CheckIcon className="size-3.5 text-emerald-500" />
            ) : (
              <CopyIcon className="size-3.5" />
            )}
            {docsCopied ? "Copied docs" : "Copy Docs"}
          </Button>
          <Button asChild size="sm" variant="outline">
            <a href="/api/templates/docs?download=1">
              <DownloadIcon className="size-3.5" />
              Download .md
            </a>
          </Button>
          {selectedTemplate ? (
            <Button
              onClick={openHistoryDialog}
              size="sm"
              type="button"
              variant="outline"
            >
              <HistoryIcon className="size-3.5" />
              Versions ({selectedTemplate.versions.length})
            </Button>
          ) : null}
        </div>
      </header>

      {migrationRequired ? (
        <div className="mx-4 mt-3 flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-foreground">
          <AlertTriangleIcon className="mt-0.5 size-4 shrink-0 text-amber-500" />
          <p>
            Template tables are not yet created in Postgres. Run{" "}
            <code className="rounded bg-muted px-1 py-0.5 font-mono">
              pnpm db:migrate
            </code>{" "}
            (or{" "}
            <code className="rounded bg-muted px-1 py-0.5 font-mono">
              pnpm db:push
            </code>
            ) to enable persistence. Live preview works locally in the meantime.
          </p>
        </div>
      ) : null}

      {statusMessage ? (
        <div
          className={cn(
            "mx-4 mt-3 rounded-lg border px-3 py-2 text-xs",
            statusMessage.ok
              ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
              : "border-destructive/40 bg-destructive/10 text-destructive",
          )}
        >
          {statusMessage.text}
        </div>
      ) : null}

      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto lg:flex-row lg:overflow-hidden">
        {/* Template list column */}
        <aside className="flex w-full shrink-0 flex-col border-b border-border bg-muted/15 p-3 lg:w-64 lg:border-r lg:border-b-0 lg:overflow-y-auto">
          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                className="h-8 pl-8 text-xs"
                onChange={(event) => setSearchQuery(event.target.value)}
                placeholder="Search templates..."
                value={searchQuery}
              />
            </div>
            <Button
              aria-label="New template"
              onClick={() => loadTemplateIntoEditor(null)}
              size="icon-sm"
              type="button"
              variant="outline"
            >
              <PlusIcon className="size-4" />
            </Button>
          </div>

          <div className="mt-3 space-y-1">
            {filteredTemplates.length === 0 ? (
              <p className="px-2 py-4 text-center text-xs text-muted-foreground">
                No saved templates yet.
              </p>
            ) : (
              filteredTemplates.map((template) => {
                const isSelected = template.id === selectedTemplateId;
                const activeVer = template.versions.find(
                  (v) => v.id === template.activeVersionId,
                );
                return (
                  <div
                    className={cn(
                      "group flex items-center justify-between gap-2 rounded-md px-2.5 py-2 text-xs transition-colors",
                      isSelected
                        ? "bg-muted text-foreground"
                        : "text-muted-foreground hover:bg-muted/50 hover:text-foreground",
                    )}
                    key={template.id}
                  >
                    <button
                      className="min-w-0 flex-1 text-left"
                      onClick={() => loadTemplateIntoEditor(template)}
                      type="button"
                    >
                      <div className="flex items-center gap-1.5">
                        <span className="truncate font-medium">{template.name}</span>
                        {activeVer ? (
                          <Badge className="px-1 py-0 text-[10px]" variant="secondary">
                            v{activeVer.versionNumber}
                          </Badge>
                        ) : (
                          <Badge className="px-1 py-0 text-[10px]" variant="outline">
                            draft
                          </Badge>
                        )}
                      </div>
                      <div className="mt-0.5 flex items-center gap-1.5 truncate font-mono text-[10px] text-muted-foreground">
                        <span>{template.slug}</span>
                        {template.experimentVersionId &&
                        template.experimentTrafficPct > 0 ? (
                          <span className="text-amber-600 dark:text-amber-400">
                            A/B {template.experimentTrafficPct}%
                          </span>
                        ) : null}
                      </div>
                    </button>
                    <Button
                      aria-label={`Delete ${template.name}`}
                      className="size-6 shrink-0 opacity-0 transition-opacity hover:text-destructive group-hover:opacity-100 focus-visible:opacity-100"
                      disabled={busyAction === `delete:${template.id}` || migrationRequired}
                      onClick={() => void handleDeleteTemplate(template.id)}
                      size="icon-xs"
                      type="button"
                      variant="ghost"
                    >
                      <Trash2Icon className="size-3.5" />
                    </Button>
                  </div>
                );
              })
            )}
          </div>

          <Separator className="my-4" />

          <div className="space-y-1.5">
            <div className="flex items-center gap-1.5 px-1 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
              <SparklesIcon className="size-3" />
              <span>Starter Presets</span>
            </div>
            {STARTER_TEMPLATE_PRESETS.map((preset) => (
              <button
                className="w-full rounded-md border border-border/60 bg-background/70 px-2.5 py-2 text-left text-xs transition-colors hover:border-foreground/25 hover:bg-muted/50"
                key={preset.id}
                onClick={() => loadPresetIntoEditor(preset)}
                type="button"
              >
                <div className="flex items-center justify-between gap-1.5">
                  <span className="truncate font-medium text-foreground">
                    {preset.name}
                  </span>
                  <Badge className="px-1 py-0 text-[10px]" variant="outline">
                    {preset.category}
                  </Badge>
                </div>
                <p className="mt-0.5 line-clamp-2 text-[11px] text-muted-foreground">
                  {preset.description}
                </p>
              </button>
            ))}
          </div>
        </aside>

        {/* Editor + Live Preview split pane */}
        <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-2 lg:overflow-hidden">
          {/* Left: Editor pane */}
          <section className="flex flex-col gap-4 border-b border-border p-4 lg:overflow-y-auto lg:border-r lg:border-b-0">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <label className="text-xs font-medium text-muted-foreground">
                  Name
                </label>
                <Input
                  onChange={(event) => {
                    const nextName = event.target.value;
                    setName(nextName);
                    if (!selectedTemplate) {
                      setSlug(slugifyTemplateName(nextName));
                    }
                  }}
                  placeholder="Release Notes"
                  value={name}
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-muted-foreground">
                  Slug
                </label>
                <Input
                  className="font-mono text-xs"
                  onChange={(event) => setSlug(event.target.value)}
                  placeholder="release-notes"
                  value={slug}
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-muted-foreground">
                  Category
                </label>
                <Input
                  onChange={(event) => setCategory(event.target.value)}
                  placeholder="engineering"
                  value={category}
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-muted-foreground">
                  Description
                </label>
                <Input
                  onChange={(event) => setDescription(event.target.value)}
                  placeholder="Short summary of when to use this template"
                  value={description}
                />
              </div>
            </div>

            {selectedTemplate ? (
              <div className="flex justify-end">
                <Button
                  disabled={busyAction !== null || migrationRequired}
                  onClick={() => void handleSaveMetadata()}
                  size="xs"
                  type="button"
                  variant="ghost"
                >
                  Save metadata only
                </Button>
              </div>
            ) : null}

            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="text-xs font-medium text-muted-foreground">
                  Template Body (Markdown + eve template syntax)
                </label>
                <div className="flex flex-wrap items-center gap-1">
                  {BUILTIN_TEMPLATE_BLOCK_LIST.map((block) => (
                    <button
                      className="rounded border border-border/70 bg-muted/40 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                      key={block.name}
                      onClick={() =>
                        setBody((prev) => `${prev}${prev.endsWith("\n") || !prev ? "" : "\n\n"}{{> ${block.name}}}`)
                      }
                      title={block.description}
                      type="button"
                    >
                      + {block.name}
                    </button>
                  ))}
                </div>
              </div>
              <Textarea
                className="min-h-56 font-mono text-xs leading-relaxed"
                onChange={(event) => setBody(event.target.value)}
                placeholder="Write Markdown with {{user.name}}, {{#if ...}}, {{#each ...}}, or {{> block}}"
                value={body}
              />
            </div>

            {/* Parameter schema builder */}
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-medium text-muted-foreground">
                  Parameters ({params.length})
                </span>
                <div className="flex items-center gap-1.5">
                  <Button
                    onClick={openImportParamsDialog}
                    size="xs"
                    type="button"
                    variant="outline"
                  >
                    <Code2Icon className="size-3" />
                    Import JSON
                  </Button>
                  <Button
                    onClick={() =>
                      setParams((prev) => [
                        ...prev,
                        {
                          id: `${Date.now()}-${prev.length}`,
                          name: "",
                          label: "",
                          type: "string",
                          required: false,
                          defaultValue: "",
                          description: "",
                          optionsText: "",
                        },
                      ])
                    }
                    size="xs"
                    type="button"
                    variant="outline"
                  >
                    <PlusIcon className="size-3" />
                    Add parameter
                  </Button>
                </div>
              </div>
              {params.length > 0 ? (
                <div className="space-y-2">
                  {params.map((param) => (
                    <div
                      className="space-y-2 rounded-lg border border-border/70 bg-muted/15 p-2.5"
                      key={param.id}
                    >
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
                        <Input
                          className="h-7 font-mono text-xs sm:col-span-4"
                          onChange={(event) =>
                            setParams((prev) =>
                              prev.map((row) =>
                                row.id === param.id
                                  ? { ...row, name: event.target.value }
                                  : row,
                              ),
                            )
                          }
                          placeholder="param_name"
                          value={param.name}
                        />
                        <div className="sm:col-span-3">
                          <Select
                            onValueChange={(value) =>
                              setParams((prev) =>
                                prev.map((row) =>
                                  row.id === param.id
                                    ? {
                                        ...row,
                                        type: value as TemplateParameterType,
                                      }
                                    : row,
                                ),
                              )
                            }
                            value={param.type}
                          >
                            <SelectTrigger className="h-7 text-xs">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="string">string</SelectItem>
                              <SelectItem value="number">number</SelectItem>
                              <SelectItem value="boolean">boolean</SelectItem>
                              <SelectItem value="enum">enum</SelectItem>
                            </SelectContent>
                          </Select>
                        </div>
                        <Input
                          className="h-7 text-xs sm:col-span-3"
                          onChange={(event) =>
                            setParams((prev) =>
                              prev.map((row) =>
                                row.id === param.id
                                  ? { ...row, defaultValue: event.target.value }
                                  : row,
                              ),
                            )
                          }
                          placeholder="default"
                          value={param.defaultValue}
                        />
                        <div className="flex items-center justify-end gap-1 sm:col-span-2">
                          <label className="flex items-center gap-1 text-[10px] text-muted-foreground">
                            <input
                              checked={param.required}
                              onChange={(event) =>
                                setParams((prev) =>
                                  prev.map((row) =>
                                    row.id === param.id
                                      ? { ...row, required: event.target.checked }
                                      : row,
                                  ),
                                )
                              }
                              type="checkbox"
                            />
                            req
                          </label>
                          <Button
                            aria-label="Remove parameter"
                            onClick={() =>
                              setParams((prev) =>
                                prev.filter((row) => row.id !== param.id),
                              )
                            }
                            size="icon-xs"
                            type="button"
                            variant="ghost"
                          >
                            <Trash2Icon className="size-3" />
                          </Button>
                        </div>
                      </div>
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        <Input
                          className="h-7 text-xs"
                          onChange={(event) =>
                            setParams((prev) =>
                              prev.map((row) =>
                                row.id === param.id
                                  ? { ...row, label: event.target.value }
                                  : row,
                              ),
                            )
                          }
                          placeholder="Display label (optional)"
                          value={param.label}
                        />
                        <Input
                          className="h-7 text-xs"
                          onChange={(event) =>
                            setParams((prev) =>
                              prev.map((row) =>
                                row.id === param.id
                                  ? { ...row, description: event.target.value }
                                  : row,
                              ),
                            )
                          }
                          placeholder="Description (used in docs & composer tips)"
                          value={param.description}
                        />
                        {param.type === "enum" ? (
                          <Input
                            className="h-7 text-xs sm:col-span-2"
                            onChange={(event) =>
                              setParams((prev) =>
                                prev.map((row) =>
                                  row.id === param.id
                                    ? { ...row, optionsText: event.target.value }
                                    : row,
                                ),
                              )
                            }
                            placeholder="option1, option2, option3"
                            value={param.optionsText}
                          />
                        ) : null}
                      </div>
                    </div>
                  ))}
                </div>
              ) : null}
            </div>

            {/* Collapsible Tool Calls & Hints */}
            <Collapsible onOpenChange={setAdvancedOpen} open={advancedOpen}>
              <CollapsibleTrigger className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground">
                {advancedOpen ? (
                  <ChevronDownIcon className="size-3.5" />
                ) : (
                  <ChevronRightIcon className="size-3.5" />
                )}
                Tool Calls &amp; Contextual Hints ({toolCalls.length})
              </CollapsibleTrigger>
              <CollapsibleContent className="mt-3 space-y-3 rounded-lg border border-border/70 bg-muted/10 p-3">
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-muted-foreground">
                      Declared tool calls
                    </span>
                    <Button
                      onClick={() =>
                        setToolCalls((prev) => [
                          ...prev,
                          {
                            id: `${Date.now()}-${prev.length}`,
                            toolName: "",
                            description: "",
                            argsJson: "{}",
                          },
                        ])
                      }
                      size="xs"
                      type="button"
                      variant="outline"
                    >
                      <PlusIcon className="size-3" />
                      Add tool call
                    </Button>
                  </div>
                  {toolCalls.map((tc) => (
                    <div
                      className="space-y-1.5 rounded border border-border/60 bg-background p-2"
                      key={tc.id}
                    >
                      <div className="flex items-center gap-2">
                        <Input
                          className="h-7 font-mono text-xs"
                          onChange={(event) =>
                            setToolCalls((prev) =>
                              prev.map((row) =>
                                row.id === tc.id
                                  ? { ...row, toolName: event.target.value }
                                  : row,
                              ),
                            )
                          }
                          placeholder="tool_name (e.g. bash)"
                          value={tc.toolName}
                        />
                        <Input
                          className="h-7 text-xs"
                          onChange={(event) =>
                            setToolCalls((prev) =>
                              prev.map((row) =>
                                row.id === tc.id
                                  ? { ...row, description: event.target.value }
                                  : row,
                              ),
                            )
                          }
                          placeholder="Description"
                          value={tc.description}
                        />
                        <Button
                          aria-label="Remove tool call"
                          onClick={() =>
                            setToolCalls((prev) =>
                              prev.filter((row) => row.id !== tc.id),
                            )
                          }
                          size="icon-xs"
                          type="button"
                          variant="ghost"
                        >
                          <Trash2Icon className="size-3" />
                        </Button>
                      </div>
                      <Textarea
                        className="min-h-16 font-mono text-[11px]"
                        onChange={(event) =>
                          setToolCalls((prev) =>
                            prev.map((row) =>
                              row.id === tc.id
                                ? { ...row, argsJson: event.target.value }
                                : row,
                            ),
                          )
                        }
                        placeholder='{"command": "git status"}'
                        value={tc.argsJson}
                      />
                    </div>
                  ))}
                </div>

                <Separator />

                <div className="space-y-1">
                  <label className="text-xs font-medium text-muted-foreground">
                    Composer help text
                  </label>
                  <Input
                    className="h-8 text-xs"
                    onChange={(event) => setHelpText(event.target.value)}
                    placeholder="Guidance shown while filling parameters"
                    value={helpText}
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-medium text-muted-foreground">
                    Suggested follow-ups (one per line)
                  </label>
                  <Textarea
                    className="min-h-16 text-xs"
                    onChange={(event) => setFollowUpsText(event.target.value)}
                    placeholder={"Summarize the riskiest changes\nDraft a PR description"}
                    value={followUpsText}
                  />
                </div>
              </CollapsibleContent>
            </Collapsible>

            <AgentSpecPanel
              onChange={setAgentSpec}
              templateId={selectedTemplate?.id ?? null}
              value={agentSpec}
              versionId={loadedVersionId}
            />

            <div className="space-y-1">
              <label className="text-xs font-medium text-muted-foreground">
                Changelog (for next saved version)
              </label>
              <Input
                className="h-8 text-xs"
                onChange={(event) => setChangelog(event.target.value)}
                placeholder="Describe what changed in this version"
                value={changelog}
              />
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <Button
                disabled={busyAction !== null || migrationRequired || !name.trim() || !body.trim()}
                onClick={() => void handleCreateOrSaveDraft()}
                size="sm"
                type="button"
              >
                {busyAction === "save" ? (
                  <Loader2Icon className="size-3.5 animate-spin" />
                ) : (
                  <SaveIcon className="size-3.5" />
                )}
                {selectedTemplate ? "Save New Draft" : "Create Template"}
              </Button>
              {selectedTemplate && loadedVersionId ? (
                <Button
                  disabled={busyAction !== null || migrationRequired}
                  onClick={() => void handlePublishVersion(loadedVersionId)}
                  size="sm"
                  type="button"
                  variant="secondary"
                >
                  {busyAction === `publish:${loadedVersionId}` ? (
                    <Loader2Icon className="size-3.5 animate-spin" />
                  ) : (
                    <RocketIcon className="size-3.5" />
                  )}
                  Publish Loaded Version
                </Button>
              ) : null}
            </div>
          </section>

          {/* Right: Live Preview pane */}
          <section className="flex flex-col gap-4 p-4 lg:overflow-y-auto">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-medium text-foreground">Live Preview</h2>
              <div className="flex items-center gap-1 rounded-md border border-border p-0.5 text-xs">
                <button
                  className={cn(
                    "rounded px-2 py-0.5 transition-colors",
                    previewMode === "lenient"
                      ? "bg-muted font-medium text-foreground"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                  onClick={() => setPreviewMode("lenient")}
                  type="button"
                >
                  lenient
                </button>
                <button
                  className={cn(
                    "rounded px-2 py-0.5 transition-colors",
                    previewMode === "strict"
                      ? "bg-muted font-medium text-foreground"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                  onClick={() => setPreviewMode("strict")}
                  type="button"
                >
                  strict
                </button>
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="text-xs font-medium text-muted-foreground">
                  Sample Context JSON
                </label>
                <Button
                  onClick={() =>
                    setSampleJson(
                      JSON.stringify(
                        buildDefaultSampleContext(viewer, params),
                        null,
                        2,
                      ),
                    )
                  }
                  size="xs"
                  type="button"
                  variant="ghost"
                >
                  Reset sample
                </Button>
              </div>
              <Textarea
                className="min-h-36 font-mono text-[11px] leading-relaxed"
                onChange={(event) => setSampleJson(event.target.value)}
                value={sampleJson}
              />
              {!parsedSample.ok ? (
                <p className="text-xs text-destructive">{parsedSample.error}</p>
              ) : null}
            </div>

            {/* Diagnostics panel */}
            <div className="rounded-lg border border-border/70 bg-muted/15 p-2.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-medium text-foreground">Diagnostics</span>
                <div className="flex items-center gap-1.5">
                  <Badge variant={errorCount > 0 ? "destructive" : "secondary"}>
                    {errorCount} error{errorCount === 1 ? "" : "s"}
                  </Badge>
                  <Badge variant="outline">
                    {warningCount} warning{warningCount === 1 ? "" : "s"}
                  </Badge>
                </div>
              </div>
              {renderedPreview.diagnostics.length === 0 ? (
                <p className="mt-1.5 text-muted-foreground">
                  No issues detected in {previewMode} mode.
                </p>
              ) : (
                <ul className="mt-2 space-y-1">
                  {renderedPreview.diagnostics.map((diag, idx) => (
                    <li
                      className={cn(
                        "flex items-start gap-2 rounded px-2 py-1 font-mono text-[11px]",
                        diag.severity === "error"
                          ? "bg-destructive/10 text-destructive"
                          : "bg-amber-500/10 text-amber-700 dark:text-amber-300",
                      )}
                      key={`${diag.code}:${diag.line}:${diag.column}:${idx}`}
                    >
                      <span className="shrink-0 opacity-75">
                        {diag.line}:{diag.column}
                      </span>
                      <span className="shrink-0 font-semibold">{diag.code}</span>
                      <span className="min-w-0 font-sans">{diag.message}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {/* Rendered Markdown output */}
            <div className="flex-1 rounded-lg border border-border bg-card p-3">
              <div className="mb-2 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                Rendered Output
              </div>
              {renderedPreview.output.trim().length > 0 ? (
                <Markdown>{renderedPreview.output}</Markdown>
              ) : (
                <p className="px-3 py-4 text-xs text-muted-foreground">
                  Preview output is empty.
                </p>
              )}
            </div>
          </section>
        </div>
      </div>

      {/* Import Parameters JSON Dialog */}
      <Dialog
        onOpenChange={(nextOpen) => {
          setImportParamsOpen(nextOpen);
          if (!nextOpen) {
            setImportParamsError(null);
          }
        }}
        open={importParamsOpen}
      >
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Import Parameters JSON</DialogTitle>
            <DialogDescription>
              Paste a JSON array of parameter definitions (supports{" "}
              <code className="rounded bg-muted px-1 py-0.5 font-mono text-[11px]">
                name
              </code>
              ,{" "}
              <code className="rounded bg-muted px-1 py-0.5 font-mono text-[11px]">
                label
              </code>
              ,{" "}
              <code className="rounded bg-muted px-1 py-0.5 font-mono text-[11px]">
                type
              </code>
              ,{" "}
              <code className="rounded bg-muted px-1 py-0.5 font-mono text-[11px]">
                required
              </code>
              ,{" "}
              <code className="rounded bg-muted px-1 py-0.5 font-mono text-[11px]">
                default
              </code>
              ,{" "}
              <code className="rounded bg-muted px-1 py-0.5 font-mono text-[11px]">
                options
              </code>
              , and{" "}
              <code className="rounded bg-muted px-1 py-0.5 font-mono text-[11px]">
                description
              </code>
              ).
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Textarea
              className="min-h-64 font-mono text-xs leading-relaxed"
              onChange={(event) => {
                setImportParamsJson(event.target.value);
                if (importParamsError) {
                  setImportParamsError(null);
                }
              }}
              placeholder='[{"name": "project_name", "label": "Project Name", "type": "string", "required": true}]'
              value={importParamsJson}
            />
            {importParamsError ? (
              <p className="rounded-md border border-destructive/40 bg-destructive/10 px-2.5 py-1.5 text-xs text-destructive">
                {importParamsError}
              </p>
            ) : null}
          </div>
          <DialogFooter>
            <Button
              onClick={() => setImportParamsOpen(false)}
              size="sm"
              type="button"
              variant="outline"
            >
              Cancel
            </Button>
            <Button
              onClick={handleApplyImportedParams}
              size="sm"
              type="button"
            >
              Apply Parameters
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Version History & A/B Experiment Dialog */}
      <Dialog onOpenChange={setHistoryOpen} open={historyOpen}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>Version History — {selectedTemplate?.name}</DialogTitle>
            <DialogDescription>
              Inspect diffs, publish drafts, roll back the active version, or configure an A/B split.
            </DialogDescription>
          </DialogHeader>

          {selectedTemplate ? (
            <div className="space-y-4">
              {/* A/B experiment settings */}
              <div className="rounded-lg border border-border/70 bg-muted/15 p-3">
                <div className="mb-2 text-xs font-medium text-foreground">
                  A/B Experiment Variant
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
                  <div className="sm:col-span-6">
                    <Select onValueChange={setExpVersionId} value={expVersionId}>
                      <SelectTrigger className="h-8 text-xs">
                        <SelectValue placeholder="Select published version" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="__none__">None (disabled)</SelectItem>
                        {publishedVersions.map((ver) => (
                          <SelectItem key={ver.id} value={ver.id}>
                            v{ver.versionNumber}
                            {ver.id === selectedTemplate.activeVersionId ? " (active)" : ""}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="flex items-center gap-1.5 sm:col-span-3">
                    <Input
                      className="h-8 text-xs"
                      max={100}
                      min={0}
                      onChange={(event) => setExpTrafficPct(event.target.value)}
                      type="number"
                      value={expTrafficPct}
                    />
                    <span className="text-xs text-muted-foreground">%</span>
                  </div>
                  <div className="sm:col-span-3">
                    <Button
                      className="h-8 w-full text-xs"
                      disabled={busyAction !== null || migrationRequired}
                      onClick={() => void handleSaveExperiment()}
                      size="sm"
                      type="button"
                      variant="outline"
                    >
                      Save Split
                    </Button>
                  </div>
                </div>
              </div>

              {/* Version list */}
              <div className="space-y-1.5">
                {selectedTemplate.versions.map((ver) => {
                  const isActive = ver.id === selectedTemplate.activeVersionId;
                  const isExperiment = ver.id === selectedTemplate.experimentVersionId;
                  const isDiffSelected = ver.id === diffVersionId;
                  return (
                    <div
                      className={cn(
                        "flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2 text-xs",
                        isDiffSelected
                          ? "border-foreground/30 bg-muted/40"
                          : "border-border/70",
                      )}
                      key={ver.id}
                    >
                      <button
                        className="min-w-0 flex-1 text-left"
                        onClick={() => setDiffVersionId(ver.id)}
                        type="button"
                      >
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-mono font-medium">
                            v{ver.versionNumber}
                          </span>
                          <Badge variant={ver.status === "published" ? "secondary" : "outline"}>
                            {ver.status}
                          </Badge>
                          {isActive ? <Badge>Active</Badge> : null}
                          {isExperiment ? (
                            <Badge variant="outline">
                              Experiment ({selectedTemplate.experimentTrafficPct}%)
                            </Badge>
                          ) : null}
                        </div>
                        <p className="mt-0.5 truncate text-muted-foreground">
                          {ver.changelog || "No changelog"}
                        </p>
                      </button>
                      <div className="flex items-center gap-1.5">
                        <Button
                          onClick={() => {
                            loadTemplateIntoEditor(selectedTemplate, ver);
                            setHistoryOpen(false);
                          }}
                          size="xs"
                          type="button"
                          variant="ghost"
                        >
                          Load
                        </Button>
                        {ver.status !== "published" ? (
                          <Button
                            disabled={busyAction !== null || migrationRequired}
                            onClick={() => void handlePublishVersion(ver.id)}
                            size="xs"
                            type="button"
                            variant="secondary"
                          >
                            Publish
                          </Button>
                        ) : !isActive ? (
                          <Button
                            disabled={busyAction !== null || migrationRequired}
                            onClick={() => void handleRollback(ver.id)}
                            size="xs"
                            type="button"
                            variant="outline"
                          >
                            <RotateCcwIcon className="size-3" />
                            Rollback
                          </Button>
                        ) : null}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Line diff viewer */}
              {diffTargetVersion ? (
                <div className="space-y-1.5">
                  <div className="text-xs font-medium text-muted-foreground">
                    Diff: {activeVersion ? `v${activeVersion.versionNumber} (active)` : "(empty)"} → v{diffTargetVersion.versionNumber}
                  </div>
                  <pre className="max-h-64 overflow-auto rounded-lg border border-border bg-muted/20 p-2 font-mono text-[11px] leading-relaxed">
                    {diffLines.map((line, index) => (
                      <div
                        className={cn(
                          "px-1.5 whitespace-pre-wrap",
                          line.kind === "added" &&
                            "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
                          line.kind === "removed" &&
                            "bg-destructive/15 text-destructive",
                        )}
                        key={index}
                      >
                        {line.kind === "added"
                          ? `+ ${line.text}`
                          : line.kind === "removed"
                            ? `- ${line.text}`
                            : `  ${line.text}`}
                      </div>
                    ))}
                  </pre>
                </div>
              ) : null}
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}
