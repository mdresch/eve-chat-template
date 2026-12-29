# Phase 4: Presentation / slides editor (`kind: "slides"`)

**Goal:** Deliver a structured, layout-first 16:9 slide deck editor (similar to Gamma / Tome) with themes, speaker notes, fullscreen Present mode, slide-level AI patches, and native `.pptx` export.

## Dependencies

Install with `BypassSandbox: true` on Windows:
- `pptxgenjs` (native PowerPoint `.pptx` generation mapping structured layouts directly to editable text boxes, tables, KPI cards, images, and speaker notes).

## Pure slides schema & patch helpers (`lib/canvas/slides-schema.ts`)

Use relative `.ts` imports only so `node --test` can execute tests directly:

- **Supported layouts**: `"title"`, `"content"`, `"two-column"`, `"metrics"`, `"table"`, `"quote"`.
- **Built-in themes**:
  - `clean-light` (neutral white canvas, dark slate ink, subtle hairline borders)
  - `executive-dark` (deep charcoal stage, crisp white typography, emerald/blue accent)
  - `accent-blue` (crisp light surface with deep navy headers and blue metric accents)
- **Structured patch ops** (used by `canvas_update_artifact` and UI controls):
  - `addSlide`: `{ op: "addSlide", slide, afterIndex? }`
  - `updateSlide`: `{ op: "updateSlide", slideId, patch: Partial<Omit<SlideItem, "id">> }`
  - `duplicateSlide`: `{ op: "duplicateSlide", slideId }`
  - `deleteSlide`: `{ op: "deleteSlide", slideId }`
  - `reorderSlides`: `{ op: "reorderSlides", slideIds: readonly string[] }`
  - `setTheme`: `{ op: "setTheme", theme }`
- **Validation & guards**:
  - Reject empty decks gracefully (keep at least 1 blank slide on delete or show empty state CTA).
  - Validate image URLs inside `image` blocks (allow `https://` or safe `data:image/png;base64,...` / `data:image/jpeg;base64,...` generated from workspace snapshots; reject unsafe schemes).
- **PPTX mapper (`lib/canvas/slides-pptx.ts`)**:
  - Dynamic import of `pptxgenjs` when exporting so non-export sessions pay zero bundle cost.
  - Maps each `SlideLayout` and `SlideBlock` to clean 16:9 positions (`10" × 5.625"`), applies active theme colors, and attaches `speakerNotes`.

## Editor component (`components/canvas/slides-editor.tsx`)

- **Left thumbnail rail**: compact scaled previews of every slide with index badge, drag or up/down reorder buttons, duplicate, delete, and **`+ Add Slide`** button.
- **Center 16:9 stage**:
  - Responsive CSS aspect-ratio stage (`aspect-video`) styled with the active theme tokens.
  - Inline editing for `title`, `subtitle`, bullet lists, metric KPI cards, tables, and Markdown text blocks.
  - Block actions: add block, switch layout (`title` ↔ `content` ↔ `two-column` ↔ `metrics` ↔ `table` ↔ `quote`), remove block.
- **Top slide toolbar**: Layout selector, Theme switcher, Speaker Notes toggle, **Present** button, Export (`.pptx`, Print/PDF).
- **Collapsible speaker notes drawer**: pinned below the 16:9 stage; edits autosave alongside slide content.
- **Fullscreen Present mode**: keyboard navigation (`ArrowRight` / `Space` next, `ArrowLeft` previous, `Esc` exit), subtle slide counter (`3 / 10`), and optional presenter notes toggle.

## Bidirectional `eve` integration

- **Canvas → Agent (`canvasContext`)**:
  - Reports active `slideIndex`, `slideId`, `layout`, `title`, and block summary so users can ask *"Tighten slide 4 for the board"* or *"Add a KPI metrics slide right after the executive summary"*.
- **Agent → Canvas (`canvas_update_artifact`)**:
  - Accepts `SlidePatchOp[]` so `eve` can add, revise, or reorder specific slides without clobbering manual edits on other slides.
- **Document → Slides workflow**:
  - Action button in the `document` editor (*"Generate Slide Deck"*) prompts `eve` with the active document's `artifactId` to create a structured `slides` artifact.

## Verification

- Create `lib/__tests__/slides-schema.test.ts` testing:
  - `applySlidesPatches` for `addSlide`, `updateSlide`, `duplicateSlide`, `deleteSlide`, `reorderSlides`, and `setTheme`.
  - Image URL validation (`https://` and image data URLs allowed; `javascript:` / `svg` XSS rejected).
  - Reorder preservation (missing/extra IDs handled safely without losing slides).
- Run `node --test lib/__tests__/*.test.ts` and `pnpm typecheck`.
- Manually test building a 6-slide deck, switching themes, running Present mode with keyboard nav, asking `eve` to add a metrics slide, and opening the exported `.pptx` file to confirm layouts, tables, and speaker notes render cleanly.
