export {
  BUILTIN_TEMPLATE_BLOCK_LIST,
  BUILTIN_TEMPLATE_BLOCKS,
  mergeTemplatePartials,
  type TemplateBlockDefinition,
} from "./blocks.ts";
export {
  buildTemplateContext,
  type BuildTemplateContextInput,
  type TemplateContext,
} from "./context.ts";
export {
  computeLineDiff,
  generateTemplateDocEntry,
  generateTemplatesDocumentation,
  type DiffLine,
  type TemplateDocEntry,
  type TemplateDocSummary,
} from "./docs.ts";
export {
  parseTemplate,
  renderTemplate,
  type ParseTemplateResult,
  type RenderTemplateOptions,
  type RenderTemplateResult,
  type TemplateDiagnostic,
  type TemplateDiagnosticCode,
  type TemplateErrorMode,
  type TemplateFilter,
  type TemplateNode,
  type TemplatePartialArg,
} from "./engine.ts";
export {
  buildTemplateClientContext,
  derivePlannedStepsFromTemplate,
  resolveTemplateToolCalls,
  selectTemplateVersionForRun,
  type PlannedTaskStep,
  type ResolvedTemplateToolCall,
  type TemplateExecutionMetadata,
} from "./execution.ts";
export {
  slugifyTemplateName,
  TEMPLATE_VERSION_STATUS_VALUES,
  type ChatTemplateVersionDto,
  type ChatTemplateWithVersionsDto,
  type TemplateHintsDefinition,
  type TemplateParameterDefinition,
  type TemplateParameterType,
  type TemplateToolCallDefinition,
  type TemplateVersionStatus,
} from "./types.ts";
