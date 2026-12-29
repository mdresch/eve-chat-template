"use client";

import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type Ref,
} from "react";
import {
  ChevronDownIcon,
  ChevronRightIcon,
  LayoutTemplateIcon,
  PuzzleIcon,
  SendIcon,
  SparklesIcon,
} from "lucide-react";
import { Markdown } from "@/components/chat/markdown";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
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
import {
  BUILTIN_TEMPLATE_BLOCK_LIST,
  BUILTIN_TEMPLATE_BLOCKS,
} from "@/lib/templates/blocks";
import { renderTemplate } from "@/lib/templates/engine";
import {
  derivePlannedStepsFromTemplate,
  resolveTemplateToolCalls,
  selectTemplateVersionForRun,
  type TemplateExecutionMetadata,
} from "@/lib/templates/execution";
import {
  matchesTemplateQuery,
  mergePublishedAndStarterTemplates,
} from "@/lib/templates/presets";
import type {
  ChatTemplateVersionDto,
  ChatTemplateWithVersionsDto,
  TemplateParameterDefinition,
} from "@/lib/templates/types";
import { cn } from "@/lib/utils";

export type TemplatePickerHandle = {
  readonly moveSelection: (delta: -1 | 1) => void;
  readonly selectActive: () => boolean;
};

type PickerFlatItem =
  | { readonly key: string; readonly kind: "template"; readonly template: ChatTemplateWithVersionsDto }
  | { readonly key: string; readonly kind: "block"; readonly blockName: string };

type SelectedRunTarget = {
  readonly template: ChatTemplateWithVersionsDto;
  readonly version: ChatTemplateVersionDto;
  readonly variant: "active" | "experiment";
};

const CONTEXT_REFERENCE_FIELDS = [
  { key: "user.name", desc: "Signed-in user's display name" },
  { key: "user.email", desc: "Signed-in user's email" },
  { key: "chat.title", desc: "Current chat title" },
  { key: "turn.lastAssistantText", desc: "Most recent assistant reply" },
  { key: "tool_result.summary", desc: "Latest tool execution summary" },
  { key: "connections.enabled", desc: "List of enabled external connections" },
] as const;

function initializeParamValues(
  schema: readonly TemplateParameterDefinition[],
): Record<string, string | number | boolean> {
  const values: Record<string, string | number | boolean> = {};
  for (const field of schema) {
    if (field.default !== undefined) {
      values[field.name] = field.default;
    } else if (field.type === "boolean") {
      values[field.name] = false;
    } else if (field.type === "enum") {
      values[field.name] = field.options?.[0] ?? "";
    } else {
      values[field.name] = "";
    }
  }
  return values;
}

function buildEvaluationContext(
  baseContext: Record<string, unknown>,
  schema: readonly TemplateParameterDefinition[],
  values: Readonly<Record<string, string | number | boolean>>,
): Record<string, unknown> {
  const params: Record<string, unknown> = {};
  const merged: Record<string, unknown> = { ...baseContext };

  for (const field of schema) {
    const raw = values[field.name];
    let resolved: unknown = raw;
    if (field.type === "number") {
      const str = String(raw ?? "").trim();
      resolved = str === "" ? undefined : Number(str);
    } else if (field.type === "string" || field.type === "enum") {
      const str = String(raw ?? "");
      resolved = str.length === 0 ? undefined : str;
    }
    if (resolved !== undefined) {
      params[field.name] = resolved;
      merged[field.name] = resolved;
    }
  }

  merged.params = params;
  return merged;
}

export function TemplatePicker({
  open,
  onClearSlashTrigger,
  onOpenChange,
  pickerRef,
  requestedTemplate,
  searchQuery,
  onSearchQueryChange,
  templateContext,
  onInsert,
  onSend,
}: {
  readonly open: boolean;
  readonly onClearSlashTrigger?: () => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly pickerRef?: Ref<TemplatePickerHandle>;
  readonly requestedTemplate?: {
    readonly template: ChatTemplateWithVersionsDto;
    readonly nonce: number;
  } | null;
  readonly searchQuery: string;
  readonly onSearchQueryChange: (value: string) => void;
  readonly templateContext: Record<string, unknown>;
  readonly onInsert: (text: string) => void;
  readonly onSend: (text: string, meta?: TemplateExecutionMetadata) => void | Promise<void>;
}) {
  const [templates, setTemplates] = useState<ChatTemplateWithVersionsDto[]>([]);
  const [loading, setLoading] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);

  const [selectedTarget, setSelectedTarget] = useState<SelectedRunTarget | null>(
    null,
  );
  const [paramValues, setParamValues] = useState<
    Record<string, string | number | boolean>
  >({});
  const [contextHelpOpen, setContextHelpOpen] = useState(false);
  const lastHandledNonceRef = useRef<number | null>(null);

  useEffect(() => {
    if (!open) {
      return;
    }

    const abortController = new AbortController();
    let cancelled = false;
    setLoading(true);

    void (async () => {
      try {
        const response = await fetch("/api/templates", {
          signal: abortController.signal,
        });
        if (!response.ok || cancelled) {
          return;
        }
        const data = (await response.json()) as {
          readonly templates?: ChatTemplateWithVersionsDto[];
        };
        if (!cancelled) {
          setTemplates(data.templates ?? []);
        }
      } catch {
        // Fail quietly so starter templates and built-in blocks remain usable.
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
      abortController.abort();
    };
  }, [open]);

  const handleSelectPublishedTemplate = useCallback(
    (template: ChatTemplateWithVersionsDto) => {
      const picked = selectTemplateVersionForRun(template);
      if (!picked) {
        return;
      }

      onClearSlashTrigger?.();
      onOpenChange(false);
      const { version, variant } = picked;
      const schema = version.parametersSchema;

      const immediateRender = renderTemplate(version.body, templateContext, {
        mode: "strict",
        partials: BUILTIN_TEMPLATE_BLOCKS,
      });
      const immediateToolCheck = resolveTemplateToolCalls(
        version.toolCalls,
        templateContext,
        BUILTIN_TEMPLATE_BLOCKS,
      );
      const hasImmediateErrors =
        immediateRender.diagnostics.some((d) => d.severity === "error") ||
        !immediateToolCheck.ok;

      if (
        schema.length === 0 &&
        version.toolCalls.length === 0 &&
        !hasImmediateErrors
      ) {
        const meta: TemplateExecutionMetadata = {
          templateSlug: template.slug,
          templateName: template.name,
          versionNumber: version.versionNumber,
          variant,
          toolCalls: [],
          followUps: version.hints?.followUps ?? [],
          plannedSteps: [],
        };
        void onSend(immediateRender.output, meta);
        return;
      }

      setParamValues(initializeParamValues(schema));
      setSelectedTarget({ template, version, variant });
    },
    [onClearSlashTrigger, onOpenChange, onSend, templateContext],
  );

  useEffect(() => {
    if (
      !requestedTemplate ||
      requestedTemplate.nonce === lastHandledNonceRef.current
    ) {
      return;
    }
    lastHandledNonceRef.current = requestedTemplate.nonce;
    handleSelectPublishedTemplate(requestedTemplate.template);
  }, [handleSelectPublishedTemplate, requestedTemplate]);

  const handleSelectBuiltinBlock = useCallback(
    (blockName: string) => {
      onClearSlashTrigger?.();
      onOpenChange(false);
      const snippet = `{{> ${blockName}}}`;
      const rendered = renderTemplate(snippet, templateContext, {
        mode: "lenient",
        partials: BUILTIN_TEMPLATE_BLOCKS,
      });
      onInsert(rendered.output || snippet);
    },
    [onClearSlashTrigger, onInsert, onOpenChange, templateContext],
  );

  const { filteredPublished, filteredStarters, filteredBlocks, flatItems } =
    useMemo(() => {
      const { published, starters } = mergePublishedAndStarterTemplates(templates);
      const matchedPublished = published.filter((template) =>
        matchesTemplateQuery(searchQuery, [
          template.name,
          template.slug,
          template.category,
          template.description,
        ]),
      );
      const matchedStarters = starters.filter((template) =>
        matchesTemplateQuery(searchQuery, [
          template.name,
          template.slug,
          template.category,
          template.description,
        ]),
      );
      const matchedBlocks = BUILTIN_TEMPLATE_BLOCK_LIST.filter((block) =>
        matchesTemplateQuery(searchQuery, [block.name, block.description]),
      );

      const items: PickerFlatItem[] = [
        ...matchedPublished.map((template) => ({
          key: `pub:${template.id}`,
          kind: "template" as const,
          template,
        })),
        ...matchedStarters.map((template) => ({
          key: `starter:${template.id}`,
          kind: "template" as const,
          template,
        })),
        ...matchedBlocks.map((block) => ({
          key: `block:${block.name}`,
          kind: "block" as const,
          blockName: block.name,
        })),
      ];

      return {
        filteredPublished: matchedPublished,
        filteredStarters: matchedStarters,
        filteredBlocks: matchedBlocks,
        flatItems: items,
      };
    }, [searchQuery, templates]);

  useEffect(() => {
    setActiveIndex(0);
  }, [open, searchQuery]);

  const clampedActiveIndex =
    flatItems.length === 0
      ? -1
      : Math.min(Math.max(activeIndex, 0), flatItems.length - 1);
  const activeItem =
    clampedActiveIndex >= 0 ? (flatItems[clampedActiveIndex] ?? null) : null;

  useImperativeHandle(
    pickerRef,
    () => ({
      moveSelection: (delta) => {
        if (flatItems.length === 0) {
          return;
        }
        setActiveIndex((current) => {
          const next = (current + delta + flatItems.length) % flatItems.length;
          return next;
        });
      },
      selectActive: () => {
        if (!activeItem) {
          return false;
        }
        if (activeItem.kind === "template") {
          handleSelectPublishedTemplate(activeItem.template);
        } else {
          handleSelectBuiltinBlock(activeItem.blockName);
        }
        return true;
      },
    }),
    [activeItem, flatItems.length, handleSelectBuiltinBlock, handleSelectPublishedTemplate],
  );

  const evalContext = useMemo(() => {
    if (!selectedTarget) return templateContext;
    return buildEvaluationContext(
      templateContext,
      selectedTarget.version.parametersSchema,
      paramValues,
    );
  }, [paramValues, selectedTarget, templateContext]);

  const previewRender = useMemo(() => {
    if (!selectedTarget) return null;
    return renderTemplate(selectedTarget.version.body, evalContext, {
      mode: "strict",
      partials: BUILTIN_TEMPLATE_BLOCKS,
    });
  }, [evalContext, selectedTarget]);

  const toolCallsCheck = useMemo(() => {
    if (!selectedTarget) return null;
    return resolveTemplateToolCalls(
      selectedTarget.version.toolCalls,
      evalContext,
      BUILTIN_TEMPLATE_BLOCKS,
    );
  }, [evalContext, selectedTarget]);

  const missingRequiredParams = useMemo(() => {
    if (!selectedTarget) return [];
    return selectedTarget.version.parametersSchema.filter((field) => {
      if (!field.required) return false;
      const val = paramValues[field.name];
      if (field.type === "boolean") return false;
      return String(val ?? "").trim().length === 0;
    });
  }, [paramValues, selectedTarget]);

  const allModalDiagnostics = useMemo(() => {
    const list = [...(previewRender?.diagnostics ?? [])];
    if (toolCallsCheck && !toolCallsCheck.ok) {
      list.push(...toolCallsCheck.diagnostics);
    }
    return list;
  }, [previewRender?.diagnostics, toolCallsCheck]);

  const hasBlockingErrors =
    missingRequiredParams.length > 0 ||
    allModalDiagnostics.some((d) => d.severity === "error");

  const buildExecutionMeta = (): TemplateExecutionMetadata | undefined => {
    if (!selectedTarget) return undefined;
    const resolvedTools = toolCallsCheck?.ok ? toolCallsCheck.resolved : [];
    return {
      templateSlug: selectedTarget.template.slug,
      templateName: selectedTarget.template.name,
      versionNumber: selectedTarget.version.versionNumber,
      variant: selectedTarget.variant,
      toolCalls: resolvedTools,
      followUps: selectedTarget.version.hints?.followUps ?? [],
      plannedSteps: derivePlannedStepsFromTemplate(resolvedTools),
    };
  };

  const handleModalInsert = () => {
    if (!previewRender) return;
    onInsert(previewRender.output);
    setSelectedTarget(null);
  };

  const handleModalSend = () => {
    if (!previewRender || hasBlockingErrors) return;
    const meta = buildExecutionMeta();
    setSelectedTarget(null);
    void onSend(previewRender.output, meta);
  };

  return (
    <>
      {open ? (
        <div
          className="absolute right-0 bottom-full left-0 z-40 mb-2 overflow-hidden rounded-xl border border-border bg-popover shadow-lg"
          data-template-picker
        >
          <Command
            onValueChange={(nextKey) => {
              const idx = flatItems.findIndex((item) => item.key === nextKey);
              if (idx >= 0) {
                setActiveIndex(idx);
              }
            }}
            shouldFilter={false}
            value={activeItem?.key ?? ""}
          >
            <CommandInput
              onValueChange={onSearchQueryChange}
              placeholder="Search templates or built-in blocks..."
              value={searchQuery}
            />
            <CommandList className="max-h-64">
              {flatItems.length === 0 ? (
                <CommandEmpty>
                  {loading && templates.length === 0
                    ? "Loading templates..."
                    : "No matching templates or blocks."}
                </CommandEmpty>
              ) : null}

              {filteredPublished.length > 0 ? (
                <CommandGroup heading="Published Templates">
                  {filteredPublished.map((template) => {
                    const active =
                      template.versions.find(
                        (v) => v.id === template.activeVersionId,
                      ) ?? template.versions.find((v) => v.status === "published");
                    return (
                      <CommandItem
                        key={template.id}
                        onSelect={() => handleSelectPublishedTemplate(template)}
                        value={`pub:${template.id}`}
                      >
                        <LayoutTemplateIcon className="size-4 text-muted-foreground" />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="truncate font-medium">
                              {template.name}
                            </span>
                            {active ? (
                              <Badge
                                className="px-1 py-0 text-[10px]"
                                variant="secondary"
                              >
                                v{active.versionNumber}
                              </Badge>
                            ) : null}
                            {active && active.toolCalls.length > 0 ? (
                              <Badge
                                className="px-1 py-0 text-[10px]"
                                variant="outline"
                              >
                                {active.toolCalls.length} tool
                                {active.toolCalls.length === 1 ? "" : "s"}
                              </Badge>
                            ) : null}
                          </div>
                          <p className="truncate text-[11px] text-muted-foreground">
                            {template.description || template.slug}
                          </p>
                        </div>
                      </CommandItem>
                    );
                  })}
                </CommandGroup>
              ) : null}

              {filteredStarters.length > 0 ? (
                <CommandGroup heading="Starter Templates">
                  {filteredStarters.map((template) => (
                    <CommandItem
                      key={template.id}
                      onSelect={() => handleSelectPublishedTemplate(template)}
                      value={`starter:${template.id}`}
                    >
                      <SparklesIcon className="size-4 text-muted-foreground" />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate font-medium">
                            {template.name}
                          </span>
                          <Badge
                            className="px-1 py-0 text-[10px]"
                            variant="outline"
                          >
                            Starter
                          </Badge>
                          {template.category ? (
                            <Badge
                              className="px-1 py-0 text-[10px]"
                              variant="secondary"
                            >
                              {template.category}
                            </Badge>
                          ) : null}
                        </div>
                        <p className="truncate text-[11px] text-muted-foreground">
                          {template.description || template.slug}
                        </p>
                      </div>
                    </CommandItem>
                  ))}
                </CommandGroup>
              ) : null}

              {filteredBlocks.length > 0 ? (
                <CommandGroup heading="Built-in Blocks">
                  {filteredBlocks.map((block) => (
                    <CommandItem
                      key={block.name}
                      onSelect={() => handleSelectBuiltinBlock(block.name)}
                      value={`block:${block.name}`}
                    >
                      <PuzzleIcon className="size-4 text-muted-foreground" />
                      <div className="min-w-0 flex-1">
                        <span className="font-mono text-xs font-medium">
                          {block.name}
                        </span>
                        <p className="truncate text-[11px] text-muted-foreground">
                          {block.description}
                        </p>
                      </div>
                    </CommandItem>
                  ))}
                </CommandGroup>
              ) : null}
            </CommandList>
          </Command>
        </div>
      ) : null}

      <Dialog
        onOpenChange={(nextOpen) => {
          if (!nextOpen) {
            setSelectedTarget(null);
          }
        }}
        open={Boolean(selectedTarget)}
      >
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
          {selectedTarget ? (
            <>
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2">
                  <SparklesIcon className="size-4 text-muted-foreground" />
                  <span>{selectedTarget.template.name}</span>
                  <Badge variant="secondary">
                    v{selectedTarget.version.versionNumber}
                  </Badge>
                  {selectedTarget.variant === "experiment" ? (
                    <Badge variant="outline">A/B variant</Badge>
                  ) : null}
                </DialogTitle>
                <DialogDescription>
                  {selectedTarget.template.description ||
                    "Fill parameters and review the rendered prompt before sending."}
                </DialogDescription>
              </DialogHeader>

              <div className="space-y-4">
                {selectedTarget.version.hints?.helpText ? (
                  <p className="rounded-md border border-border/70 bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
                    {selectedTarget.version.hints.helpText}
                  </p>
                ) : null}

                {selectedTarget.version.parametersSchema.length > 0 ? (
                  <div className="space-y-3">
                    {selectedTarget.version.parametersSchema.map((field) => {
                      const val = paramValues[field.name];
                      const labelText = field.label || field.name;
                      return (
                        <div className="space-y-1" key={field.name}>
                          <label className="flex items-center gap-1.5 text-xs font-medium text-foreground">
                            <span>{labelText}</span>
                            {field.required ? (
                              <span className="text-destructive">*</span>
                            ) : null}
                            <span className="font-mono text-[10px] font-normal text-muted-foreground">
                              {field.type}
                            </span>
                          </label>
                          {field.type === "boolean" ? (
                            <label className="flex items-center gap-2 text-xs text-muted-foreground">
                              <input
                                checked={Boolean(val)}
                                onChange={(event) =>
                                  setParamValues((prev) => ({
                                    ...prev,
                                    [field.name]: event.target.checked,
                                  }))
                                }
                                type="checkbox"
                              />
                              Enabled
                            </label>
                          ) : field.type === "enum" && field.options?.length ? (
                            <Select
                              onValueChange={(nextValue) =>
                                setParamValues((prev) => ({
                                  ...prev,
                                  [field.name]: nextValue,
                                }))
                              }
                              value={String(val ?? "")}
                            >
                              <SelectTrigger className="h-8 text-xs">
                                <SelectValue placeholder="Select an option" />
                              </SelectTrigger>
                              <SelectContent>
                                {field.options.map((opt) => (
                                  <SelectItem key={opt} value={opt}>
                                    {opt}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          ) : (
                            <Input
                              className="h-8 text-xs"
                              onChange={(event) =>
                                setParamValues((prev) => ({
                                  ...prev,
                                  [field.name]: event.target.value,
                                }))
                              }
                              placeholder={
                                field.default !== undefined
                                  ? String(field.default)
                                  : `Enter ${field.name}`
                              }
                              type={field.type === "number" ? "number" : "text"}
                              value={String(val ?? "")}
                            />
                          )}
                          {field.description ? (
                            <p className="text-[11px] text-muted-foreground">
                              {field.description}
                            </p>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                ) : null}

                <Collapsible
                  onOpenChange={setContextHelpOpen}
                  open={contextHelpOpen}
                >
                  <CollapsibleTrigger className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
                    {contextHelpOpen ? (
                      <ChevronDownIcon className="size-3.5" />
                    ) : (
                      <ChevronRightIcon className="size-3.5" />
                    )}
                    Context available
                  </CollapsibleTrigger>
                  <CollapsibleContent className="mt-2 rounded-md border border-border/70 bg-muted/20 p-2.5 text-[11px]">
                    <ul className="grid grid-cols-1 gap-1 sm:grid-cols-2">
                      {CONTEXT_REFERENCE_FIELDS.map((item) => (
                        <li key={item.key}>
                          <code className="rounded bg-muted px-1 py-0.5 font-mono text-[10px]">
                            {`{{${item.key}}}`}
                          </code>{" "}
                          <span className="text-muted-foreground">
                            — {item.desc}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </CollapsibleContent>
                </Collapsible>

                {selectedTarget.version.toolCalls.length > 0 ? (
                  <div className="rounded-md border border-border/70 bg-muted/15 p-2.5 text-xs">
                    <div className="font-medium text-foreground">
                      Declared tool steps ({selectedTarget.version.toolCalls.length})
                    </div>
                    <ul className="mt-1.5 space-y-1 text-[11px] text-muted-foreground">
                      {selectedTarget.version.toolCalls.map((call, idx) => (
                        <li className="flex items-center gap-1.5" key={`${call.toolName}:${idx}`}>
                          <code className="rounded bg-muted px-1 py-0.5 font-mono text-[10px] text-foreground">
                            {call.toolName}
                          </code>
                          <span>{call.description || "Parameterized step"}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}

                {missingRequiredParams.length > 0 ||
                allModalDiagnostics.length > 0 ? (
                  <div className="space-y-1 rounded-md border border-destructive/40 bg-destructive/10 p-2.5 text-xs text-destructive">
                    {missingRequiredParams.length > 0 ? (
                      <p>
                        Missing required parameter
                        {missingRequiredParams.length === 1 ? "" : "s"}:{" "}
                        {missingRequiredParams.map((f) => f.name).join(", ")}
                      </p>
                    ) : null}
                    {allModalDiagnostics.map((diag, idx) => (
                      <p
                        className={cn(
                          "font-mono text-[11px]",
                          diag.severity === "warning" &&
                            "text-amber-700 dark:text-amber-300",
                        )}
                        key={`${diag.code}:${diag.line}:${diag.column}:${idx}`}
                      >
                        {diag.line}:{diag.column} {diag.code} — {diag.message}
                      </p>
                    ))}
                  </div>
                ) : null}

                <div className="rounded-lg border border-border bg-card p-3">
                  <div className="mb-1.5 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                    Preview
                  </div>
                  {previewRender && previewRender.output.trim().length > 0 ? (
                    <Markdown>{previewRender.output}</Markdown>
                  ) : (
                    <p className="px-3 py-2 text-xs text-muted-foreground">
                      Nothing rendered yet.
                    </p>
                  )}
                </div>
              </div>

              <DialogFooter>
                <Button
                  onClick={handleModalInsert}
                  size="sm"
                  type="button"
                  variant="outline"
                >
                  Insert into composer
                </Button>
                <Button
                  disabled={hasBlockingErrors}
                  onClick={handleModalSend}
                  size="sm"
                  type="button"
                >
                  <SendIcon className="size-3.5" />
                  Send now
                </Button>
              </DialogFooter>
            </>
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  );
}
