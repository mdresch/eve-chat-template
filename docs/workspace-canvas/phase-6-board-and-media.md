# Phase 6: Board & media canvas kinds (`board` + `media`)

**Goal:** Add two additional first-class canvas kinds registered through the Phase 1 Canvas Kind Registry (`components/canvas/registry.ts`):
- **Part A — Board canvas (`kind: "board"`):** switchable **Kanban | Table | Timeline** workspace for tasks, roadmaps, PMBOK registers, and one-click sync with Linear, Shortcut, or Notion.
- **Part B — Media & source reader canvas (`kind: "media"`):** image gallery, interactive before/after **Compare** slider (ideal for Hyper-V `mxc_screenshot` or UI reviews), and **PDF reader** with pinned visual/page annotations.

---

## Part A — Board canvas (`kind: "board"`)

### Canonical schema
```ts
export type BoardViewMode = "kanban" | "table" | "timeline";
export type BoardItemPriority = "low" | "medium" | "high" | "urgent";
export type BoardRiskLevel = "low" | "medium" | "high";

export type BoardColumn = {
  readonly id: string;
  readonly title: string;
  readonly color?: string;
  readonly wipLimit?: number;
};

export type BoardExternalRef = {
  readonly provider: "linear" | "shortcut" | "notion";
  readonly id: string;
  readonly url: string;
};

export type BoardItem = {
  readonly id: string;
  readonly columnId: string;
  readonly title: string;
  readonly description?: string;
  readonly owner?: string;
  readonly priority?: BoardItemPriority;
  readonly tags?: readonly string[];
  readonly startDate?: string; // ISO YYYY-MM-DD
  readonly dueDate?: string;   // ISO YYYY-MM-DD
  readonly riskLevel?: BoardRiskLevel;
  readonly dependencies?: readonly string[]; // IDs of prerequisite BoardItems
  readonly externalRef?: BoardExternalRef;
};

export type BoardCanvasContent = {
  readonly kind: "board";
  readonly view: BoardViewMode;
  readonly columns: readonly BoardColumn[];
  readonly items: readonly BoardItem[];
};
```

### Pure schema & helper module (`lib/canvas/board-schema.ts`)
Use relative `.ts` imports only (no `@/` aliases, no React) so `node --test` can execute tests directly:

- **Structured patch ops** (used by `canvas_update_artifact` and UI actions):
  - `addItem`: `{ op: "addItem", item }`
  - `updateItem`: `{ op: "updateItem", itemId, patch: Partial<Omit<BoardItem, "id">> }`
  - `moveItem`: `{ op: "moveItem", itemId, toColumnId, toIndex? }`
  - `deleteItem`: `{ op: "deleteItem", itemId }` (also cleans dangling references from other items' `dependencies`)
  - `addColumn`: `{ op: "addColumn", column }`
  - `updateColumn`: `{ op: "updateColumn", columnId, patch }`
  - `reorderColumns`: `{ op: "reorderColumns", columnIds: readonly string[] }`
  - `setView`: `{ op: "setView", view: BoardViewMode }`
- **Dependency cycle guard**: `hasDependencyCycle(items)` detects cycles before committing `dependencies` updates.
- **Starter templates** (pairs directly with `pmbok-specialist`):
  - **Delivery Kanban**: `Backlog`, `In Progress`, `Review`, `Done`
  - **Risk Register**: `Identified`, `Mitigating`, `Monitoring`, `Closed` (uses `riskLevel`, `owner`, mitigation notes)
  - **Stakeholder Register**: `Unaware / Resistant`, `Neutral`, `Supportive`, `Leading`
  - **WBS Milestones**: `Planned`, `Active`, `At Risk`, `Complete` (uses `startDate`, `dueDate`, `dependencies`)
- **Export helpers**: `boardToCsv(content)` and `boardToMarkdownTable(content)`.

### Component (`components/canvas/board-canvas.tsx`)
- **Header toolbar**: view switcher (**Kanban** | **Table** | **Timeline**), starter preset picker (when empty), filter by owner/priority/tag, Export (`.csv` / Markdown), and **"Sync to Linear / Shortcut / Notion"** action (prompts `eve` to publish or update items using existing connections).
- **Kanban view**: column lanes with WIP limit warning badges, card priority/risk/due-date chips, external tracker deep-links (`externalRef.url`), drag-and-drop or accessible move-to-column controls, and inline `+ Add item`.
- **Table view**: dense editable grid (inline title, column/status select, owner, priority, risk, start/due dates) — great for Stakeholder Registers and Risk Registers.
- **Timeline view**: Gantt-style horizontal date bars derived from `startDate` / `dueDate`, highlighting overdue items and dependency connectors/warnings.
- **Item detail drawer**: edit description (Markdown), tags, dependencies, and view linked external issue/story.
- **Autosave**: debounced `800ms` calls to `saveWorkingArtifactAction`.

### Bidirectional `eve` integration
- **Canvas → Agent (`canvasContext`)**: passes active `view`, column counts, and selected item(s) so users can ask *"Flag high-risk items without owners"* or *"Push the Approved column to Linear"*.
- **Agent → Canvas (`canvas_update_artifact`)**: accepts `BoardPatchOp[]` to add/update/move items without overwriting unrelated cards.

---

## Part B — Media & source reader canvas (`kind: "media"`)

### Optional dependency
- `pdfjs-dist` (lazy-loaded only when rendering a `mediaType: "pdf"` item; image gallery and compare modes require zero extra runtime packages).

### Canonical schema
```ts
export type MediaViewMode = "gallery" | "compare" | "pdf";
export type MediaItemType = "image" | "pdf" | "video" | "audio";

export type MediaAnnotation = {
  readonly id: string;
  readonly label: string;
  readonly note: string;
  readonly author: "user" | "eve";
  readonly x?: number;          // normalized 0..1 for images/frames
  readonly y?: number;          // normalized 0..1 for images/frames
  readonly width?: number;      // optional box width 0..1
  readonly height?: number;     // optional box height 0..1
  readonly pageNumber?: number; // 1-indexed for PDF citations
  readonly createdAt: string;
};

export type MediaItem = {
  readonly id: string;
  readonly mediaType: MediaItemType;
  readonly title: string;
  readonly src: string;
  readonly caption?: string;
  readonly sourceUrl?: string;
  readonly capturedAt?: string;
  readonly sandboxId?: string;
  readonly annotations?: readonly MediaAnnotation[];
};

export type MediaCanvasContent = {
  readonly kind: "media";
  readonly mode: MediaViewMode;
  readonly activeItemId: string | null;
  readonly compareItemId?: string | null;
  readonly items: readonly MediaItem[];
};
```

### Pure schema & security module (`lib/canvas/media-schema.ts`)
Use relative `.ts` imports only (no `@/` aliases, no React):

- **`isSafeMediaSrc(src, options?)`**:
  - Allows `https://` URLs and app-scoped relative paths starting with `/api/canvas/media/`.
  - Allows bounded inline `data:image/png;base64,...`, `data:image/jpeg;base64,...`, and `data:image/webp;base64,...` (configurable max byte size, default `5 MB`, for screenshots such as `mxc_screenshot` captures).
  - **Explicitly blocks** `data:image/svg+xml` (XSS risk), `javascript:`, `file:`, `blob:`, and unsafe schemes.
- **Coordinate validation**: clamps/validates `x`, `y`, `width`, `height` within `[0, 1]` and `pageNumber >= 1`.
- **Structured patch ops**:
  - `addItem`: `{ op: "addItem", item }`
  - `removeItem`: `{ op: "removeItem", itemId }` (updates `activeItemId` / `compareItemId` safely)
  - `addAnnotation`: `{ op: "addAnnotation", itemId, annotation }`
  - `updateAnnotation`: `{ op: "updateAnnotation", itemId, annotationId, patch }`
  - `deleteAnnotation`: `{ op: "deleteAnnotation", itemId, annotationId }`
  - `setMode`: `{ op: "setMode", mode: MediaViewMode }`
  - `setComparePair`: `{ op: "setComparePair", activeItemId, compareItemId }`

### Component (`components/canvas/media-canvas.tsx`)
- **Top toolbar**: mode switcher (**Gallery** | **Compare** | **PDF**), zoom controls (`Fit`, `100%`, `+`/`-`), **Add Annotation** toggle, and **"Clip to Document / Slides"** actions.
- **Gallery mode**: thumbnail rail on bottom/left, zoomable viewport, numbered clickable annotation pins with hover cards and side note drawer.
- **Compare mode**: interactive split-slider overlay OR side-by-side layout comparing `activeItemId` vs. `compareItemId` — ideal for before/after Hyper-V desktop captures (`mxc_screenshot`) and UI visual checks.
- **PDF mode**: lazy-loaded `pdfjs-dist` renderer with page navigation (`< Prev` / `page N of M` / `Next >`), zoom, and click-to-pin page citations that can be quoted straight into chat or clipped to a `document` artifact.
- **Annotation actions**: each pin/note has **"Ask eve about this"** (focuses composer with the item title, coordinates/page, and note attached) and delete/edit controls.

### Bidirectional `eve` integration
- **Hyper-V & Browser → Media**: `mxc_screenshot` results and Browser Canvas pinned screenshots can be appended directly as items in a `media` artifact for side-by-side regression comparison.
- **Canvas → Agent (`canvasContext`)**: passes active item metadata (`title`, `mediaType`, `sandboxId`, `pageNumber`), compare item title (in `compare` mode), and selected annotation(s) — never dumping multi-MB base64 blobs into prompt text.
- **Agent → Canvas (`canvas_update_artifact`)**: accepts `MediaPatchOp[]` so `eve` can add captured screenshots or pin review annotations directly onto images/PDF pages.

---

## Verification

- Add **`lib/__tests__/board-schema.test.ts`** testing:
  - All `BoardPatchOp` mutations (`addItem`, `updateItem`, `moveItem`, `deleteItem` dangling dependency cleanup, column reorder, `setView`).
  - `hasDependencyCycle` detecting direct and transitive cycles while allowing valid DAGs.
  - `boardToCsv` and `boardToMarkdownTable` output formatting and escaping.
- Add **`lib/__tests__/media-schema.test.ts`** testing:
  - `isSafeMediaSrc` accepting `https://`, `/api/canvas/media/...`, and bounded PNG/JPEG/WEBP data URLs while rejecting `data:image/svg+xml`, `javascript:`, `file:`, and oversized inline images.
  - `MediaPatchOp` mutations including normalized `[0, 1]` annotation bounds and safe fallback when removing the active or compared item.
- Run:
  - `node --test lib/__tests__/*.test.ts`
  - `pnpm typecheck`
- Manually verify:
  - Create a `board` from the **Risk Register** starter, drag/move cards across Kanban columns, switch to Table and Timeline views, edit dates, and trigger **"Sync to Linear / Shortcut / Notion"**.
  - Push two screenshots into a `media` artifact, slide through **Compare** mode, pin a numbered annotation, and click **"Ask eve about this"**.
