import { defineTool } from "eve/tools";
import { z } from "zod";
import {
  applyBoardPatches,
  type BoardPatchOp,
} from "@/lib/canvas/board-schema";
import {
  applyMediaPatches,
  type MediaPatchOp,
} from "@/lib/canvas/media-schema";
import {
  applySheetPatches,
  type SheetPatchOp,
} from "@/lib/canvas/sheet-engine";
import {
  applySlidesPatches,
  type SlidePatchOp,
} from "@/lib/canvas/slides-schema";
import {
  describeArtifactContentSchema,
  normalizeArtifactContentInput,
  type BoardCanvasContent,
  type MediaCanvasContent,
  type SheetCanvasContent,
  type SlidesCanvasContent,
  type WorkspaceArtifactContent,
} from "@/lib/canvas/types";
import {
  checkpointArtifactVersion,
  getArtifactWithVersions,
  resolveToolChatId,
} from "@/lib/db/artifacts";
import { createArtifactLink, resolveUpstreamHashes } from "@/lib/db/lineage";

const sheetCellSchema = z.object({
  raw: z.string(),
  formula: z.string().optional(),
  style: z
    .object({
      bold: z.boolean().optional(),
      italic: z.boolean().optional(),
      align: z.enum(["left", "center", "right"]).optional(),
    })
    .optional(),
});

const sheetColumnSchema = z.object({
  key: z.string().min(1),
  width: z.number().optional(),
  format: z.enum(["text", "number", "currency", "percent", "date"]).optional(),
});

const sheetPatchOpSchema = z.discriminatedUnion("op", [
  z.object({
    op: z.literal("setCells"),
    sheetId: z.string().optional(),
    sheetName: z.string().optional(),
    cells: z.record(z.string(), sheetCellSchema.nullable()),
  }),
  z.object({
    op: z.literal("addSheet"),
    id: z.string().optional(),
    name: z.string().min(1),
    columns: z.array(sheetColumnSchema).optional(),
    cells: z.record(z.string(), sheetCellSchema).optional(),
  }),
  z.object({
    op: z.literal("renameSheet"),
    sheetId: z.string().min(1),
    name: z.string().min(1),
  }),
  z.object({
    op: z.literal("deleteSheet"),
    sheetId: z.string().min(1),
  }),
  z.object({
    op: z.literal("setColumnFormat"),
    sheetId: z.string().min(1),
    colKey: z.string().min(1),
    width: z.number().optional(),
    format: z.enum(["text", "number", "currency", "percent", "date"]).optional(),
  }),
]);

const slideBlockSchema = z.discriminatedUnion("type", [
  z.object({ id: z.string().min(1), type: z.literal("text"), markdown: z.string() }),
  z.object({
    id: z.string().min(1),
    type: z.literal("bullets"),
    items: z.array(z.string()),
  }),
  z.object({
    id: z.string().min(1),
    type: z.literal("metrics"),
    items: z.array(
      z.object({
        label: z.string(),
        value: z.string(),
        delta: z.string().optional(),
      }),
    ),
  }),
  z.object({
    id: z.string().min(1),
    type: z.literal("table"),
    headers: z.array(z.string()),
    rows: z.array(z.array(z.string())),
  }),
  z.object({
    id: z.string().min(1),
    type: z.literal("image"),
    src: z.string(),
    alt: z.string().optional(),
  }),
]);

const slideItemSchema = z.object({
  id: z.string().min(1),
  layout: z.enum(["title", "content", "two-column", "metrics", "table", "quote"]),
  title: z.string(),
  subtitle: z.string().optional(),
  blocks: z.array(slideBlockSchema),
  speakerNotes: z.string().optional(),
});

const slidePatchOpSchema = z.discriminatedUnion("op", [
  z.object({
    op: z.literal("addSlide"),
    slide: slideItemSchema,
    afterIndex: z.number().optional(),
  }),
  z.object({
    op: z.literal("updateSlide"),
    slideId: z.string().min(1),
    patch: slideItemSchema.omit({ id: true }).partial(),
  }),
  z.object({
    op: z.literal("duplicateSlide"),
    slideId: z.string().min(1),
  }),
  z.object({
    op: z.literal("deleteSlide"),
    slideId: z.string().min(1),
  }),
  z.object({
    op: z.literal("reorderSlides"),
    slideIds: z.array(z.string().min(1)),
  }),
  z.object({
    op: z.literal("setTheme"),
    theme: z.object({
      id: z.enum(["clean-light", "executive-dark", "accent-blue"]),
      font: z.string().optional(),
    }),
  }),
]);

const boardColumnSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  color: z.string().optional(),
  wipLimit: z.number().optional(),
});

const boardItemSchema = z.object({
  id: z.string().min(1),
  columnId: z.string().min(1),
  title: z.string().min(1),
  description: z.string().optional(),
  owner: z.string().optional(),
  priority: z.enum(["low", "medium", "high", "urgent"]).optional(),
  tags: z.array(z.string()).optional(),
  startDate: z.string().optional(),
  dueDate: z.string().optional(),
  riskLevel: z.enum(["low", "medium", "high"]).optional(),
  dependencies: z.array(z.string()).optional(),
  externalRef: z
    .object({
      provider: z.enum(["linear", "shortcut", "notion"]),
      id: z.string(),
      url: z.string(),
    })
    .optional(),
});

const boardPatchOpSchema = z.discriminatedUnion("op", [
  z.object({ op: z.literal("addItem"), item: boardItemSchema }),
  z.object({
    op: z.literal("updateItem"),
    itemId: z.string().min(1),
    patch: boardItemSchema.omit({ id: true }).partial(),
  }),
  z.object({
    op: z.literal("moveItem"),
    itemId: z.string().min(1),
    toColumnId: z.string().min(1),
    toIndex: z.number().optional(),
  }),
  z.object({ op: z.literal("deleteItem"), itemId: z.string().min(1) }),
  z.object({ op: z.literal("addColumn"), column: boardColumnSchema }),
  z.object({
    op: z.literal("updateColumn"),
    columnId: z.string().min(1),
    patch: boardColumnSchema.omit({ id: true }).partial(),
  }),
  z.object({
    op: z.literal("deleteColumn"),
    columnId: z.string().min(1),
    moveItemsToColumnId: z.string().optional(),
  }),
  z.object({
    op: z.literal("reorderColumns"),
    columnIds: z.array(z.string().min(1)),
  }),
  z.object({
    op: z.literal("setView"),
    view: z.enum(["kanban", "table", "timeline"]),
  }),
]);

const mediaAnnotationSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  note: z.string(),
  author: z.enum(["user", "eve"]),
  x: z.number().optional(),
  y: z.number().optional(),
  width: z.number().optional(),
  height: z.number().optional(),
  pageNumber: z.number().optional(),
  createdAt: z.string().min(1),
});

const mediaItemSchema = z.object({
  id: z.string().min(1),
  mediaType: z.enum(["image", "pdf", "video", "audio"]),
  title: z.string().min(1),
  src: z.string().min(1),
  caption: z.string().optional(),
  sourceUrl: z.string().optional(),
  capturedAt: z.string().optional(),
  sandboxId: z.string().optional(),
  annotations: z.array(mediaAnnotationSchema).optional(),
});

const mediaPatchOpSchema = z.discriminatedUnion("op", [
  z.object({ op: z.literal("addItem"), item: mediaItemSchema }),
  z.object({ op: z.literal("removeItem"), itemId: z.string().min(1) }),
  z.object({
    op: z.literal("addAnnotation"),
    itemId: z.string().min(1),
    annotation: mediaAnnotationSchema,
  }),
  z.object({
    op: z.literal("updateAnnotation"),
    itemId: z.string().min(1),
    annotationId: z.string().min(1),
    patch: mediaAnnotationSchema.omit({ id: true, createdAt: true }).partial(),
  }),
  z.object({
    op: z.literal("deleteAnnotation"),
    itemId: z.string().min(1),
    annotationId: z.string().min(1),
  }),
  z.object({
    op: z.literal("setMode"),
    mode: z.enum(["gallery", "compare", "pdf"]),
  }),
  z.object({
    op: z.literal("setComparePair"),
    activeItemId: z.string().nullable(),
    compareItemId: z.string().nullable(),
  }),
]);

export default defineTool({
  description:
    "Update an existing workspace canvas artifact by saving a new eve-authored version checkpoint so the user can review or roll back changes.",
  inputSchema: z.object({
    artifactId: z.string().min(1).describe("Target artifact ID."),
    summary: z
      .string()
      .min(1)
      .max(300)
      .describe("Short description of the changes made in this version."),
    title: z.string().min(1).max(160).optional().describe("Optional new title."),
    markdown: z
      .string()
      .optional()
      .describe("Convenience Markdown replacement when the artifact kind is 'document'."),
    sheetPatches: z
      .array(sheetPatchOpSchema)
      .optional()
      .describe("Structured patch operations when the artifact kind is 'sheet'."),
    slidePatches: z
      .array(slidePatchOpSchema)
      .optional()
      .describe("Structured patch operations when the artifact kind is 'slides'."),
    boardPatches: z
      .array(boardPatchOpSchema)
      .optional()
      .describe("Structured patch operations when the artifact kind is 'board'."),
    mediaPatches: z
      .array(mediaPatchOpSchema)
      .optional()
      .describe("Structured patch operations when the artifact kind is 'media'."),
    content: z
      .record(z.string(), z.unknown())
      .optional()
      .describe("Updated JSON content matching the artifact's kind."),
    derivedFromArtifactIds: z
      .array(z.string().min(1))
      .max(20)
      .optional()
      .describe("Optional upstream artifact IDs this version derived from; records inputs_hash and derived_from lineage edges."),
  }),
  async execute(
    {
      artifactId,
      summary,
      title,
      markdown,
      sheetPatches,
      slidePatches,
      boardPatches,
      mediaPatches,
      content,
      derivedFromArtifactIds,
    },
    ctx,
  ) {
    const userId = ctx.session.auth.current?.principalId;
    if (!userId || userId === "anonymous" || userId === "local-dev") {
      throw new Error("A signed-in user is required to update canvas artifacts.");
    }

    const existing = await getArtifactWithVersions(userId, artifactId);
    if (!existing) {
      throw new Error(`Canvas artifact "${artifactId}" was not found.`);
    }

    let nextContent: WorkspaceArtifactContent;
    if (content) {
      const normalized = normalizeArtifactContentInput(content, existing.kind);
      if (!normalized) {
        throw new Error(
          `Invalid content payload for artifact kind "${existing.kind}". Expected shape: ${describeArtifactContentSchema(existing.kind)}`,
        );
      }
      nextContent = normalized;
    } else if (existing.kind === "sheet" && sheetPatches && sheetPatches.length > 0) {
      const activeVer =
        existing.versions.find((v) => v.id === existing.activeVersionId) ??
        existing.versions[0];
      if (!activeVer || activeVer.content.kind !== "sheet") {
        throw new Error("Active sheet version could not be loaded.");
      }
      nextContent = applySheetPatches(
        activeVer.content as SheetCanvasContent,
        sheetPatches as readonly SheetPatchOp[],
      );
    } else if (existing.kind === "slides" && slidePatches && slidePatches.length > 0) {
      const activeVer =
        existing.versions.find((v) => v.id === existing.activeVersionId) ??
        existing.versions[0];
      if (!activeVer || activeVer.content.kind !== "slides") {
        throw new Error("Active slides version could not be loaded.");
      }
      nextContent = applySlidesPatches(
        activeVer.content as SlidesCanvasContent,
        slidePatches as readonly SlidePatchOp[],
      );
    } else if (existing.kind === "board" && boardPatches && boardPatches.length > 0) {
      const activeVer =
        existing.versions.find((v) => v.id === existing.activeVersionId) ??
        existing.versions[0];
      if (!activeVer || activeVer.content.kind !== "board") {
        throw new Error("Active board version could not be loaded.");
      }
      nextContent = applyBoardPatches(
        activeVer.content as BoardCanvasContent,
        boardPatches as readonly BoardPatchOp[],
      );
    } else if (existing.kind === "media" && mediaPatches && mediaPatches.length > 0) {
      const activeVer =
        existing.versions.find((v) => v.id === existing.activeVersionId) ??
        existing.versions[0];
      if (!activeVer || activeVer.content.kind !== "media") {
        throw new Error("Active media version could not be loaded.");
      }
      nextContent = applyMediaPatches(
        activeVer.content as MediaCanvasContent,
        mediaPatches as readonly MediaPatchOp[],
      );
    } else if (existing.kind === "document" && typeof markdown === "string") {
      nextContent = { kind: "document", markdown };
    } else {
      throw new Error(
        `Provide "content"${existing.kind === "document" ? ' or "markdown"' : existing.kind === "sheet" ? ' or "sheetPatches"' : existing.kind === "slides" ? ' or "slidePatches"' : existing.kind === "board" ? ' or "boardPatches"' : existing.kind === "media" ? ' or "mediaPatches"' : ""} to update this ${existing.kind} artifact.`,
      );
    }

    const resolvedChatId = await resolveToolChatId(userId, ctx.session);
    const upstream =
      derivedFromArtifactIds && derivedFromArtifactIds.length > 0
        ? await resolveUpstreamHashes(userId, derivedFromArtifactIds)
        : null;

    const updated = await checkpointArtifactVersion(userId, {
      artifactId: existing.id,
      content: nextContent,
      author: "eve",
      title,
      summary,
      provenance: {
        sourceChatId: resolvedChatId ?? existing.chatId,
        sourceTurnId: ctx.session.turn.id,
        sourceToolCallId: ctx.callId,
        runId: ctx.session.id,
        actorType: "agent",
        actorId: "eve",
        inputsHash: upstream?.inputsHash ?? null,
      },
    });
    const active = updated.versions.find((v) => v.id === updated.activeVersionId);

    if (upstream && upstream.resolved.length > 0) {
      for (const source of upstream.resolved) {
        await createArtifactLink(userId, {
          sourceArtifactId: source.artifactId,
          sourceVersionId: source.versionId,
          targetArtifactId: updated.id,
          targetVersionId: active?.id ?? null,
          relationType: "derived_from",
          turnId: ctx.session.turn.id,
          createdBy: "agent",
          workspaceId: updated.workspaceId ?? null,
        });
      }
    }

    return {
      artifactId: updated.id,
      chatId: updated.chatId,
      workspaceId: updated.workspaceId ?? null,
      kind: updated.kind,
      title: updated.title,
      versionNumber: active?.versionNumber ?? updated.versions[0]?.versionNumber ?? 1,
      contentHash: active?.contentHash ?? null,
      inputsHash: active?.inputsHash ?? null,
      summary: active?.summary ?? summary,
    };
  },
});
