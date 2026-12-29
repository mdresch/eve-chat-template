# Workspace canvas implementation plan

Implementation plan for adding a **3-pane workspace** (**Sidebar** | **Chat Messages** | **Display & Editor Canvas**) to `eve-chat-template` supporting six extensible artifact kinds: **rich text documents**, **spreadsheets**, **presentations (slides)**, **boards**, **media / source readers**, and an **embedded / remote browser**.

## Layout architecture

```text
┌──────────────┬───────────────────────────┬─────────────────────────────────────────┐
│ Left Sidebar │  Center: Chat Column      │  Right: Display & Editor Canvas         │
│ (256px,      │  (flex / resizable,       │  (0% closed; 45-60% open; or 100%       │
│ collapsible) │   min 360px)              │   focus mode)                           │
│              │                           │                                         │
│ • New chat   │  • Messages & tool steps  │  [Doc][Sheet][Slides][Board][Media]  +  │
│ • Templates  │  • Inline Artifact Cards  │  ─────────────────────────────────────  │
│ • Chats list │    ("Open in Canvas")     │  Toolbar (format/formula/slide/view/URL)│
│ • User menu  │  • Prompt Queue           │  Lazy-loaded Editor / Browser Surface   │
│              │  • Composer + /templates  │  (autosave • versions • export)         │
└──────────────┴───────────────────────────┴─────────────────────────────────────────┘
```

- **Desktop (`>= 1280px`)**: all 3 panes visible with a drag handle between Chat and Canvas (ratio persisted in `localStorage`/cookie).
- **Compact desktop (`1024px–1279px`)**: auto-collapses the left `ChatSidebar` when the canvas opens to preserve editor width while keeping the toggle accessible.
- **Mobile / tablet (`< 1024px`)**: segmented top switcher (`Chat` | `Canvas`) or full-height slide-over drawer.
- **PPR / Cache Components safety**: `app/(chat)/layout.tsx` remains a cheap static shell. Canvas state and artifacts hydrate client-side inside `SessionChatPage` via `/api/chats/[id]/artifacts` and live `eve` stream events.

## Artifact kinds

| Kind | Purpose | Engine / Mode | Exports |
| --- | --- | --- | --- |
| `document` | Rich text docs, specs, PMBOK deliverables | TipTap (ProseMirror + Markdown sync) | `.md`, `.docx`, PDF print |
| `sheet` | Financial models, tables, analyses | Virtualized grid + `hyperformula` | `.csv`, `.xlsx` |
| `slides` | Executive decks & structured presentations | Layout-first 16:9 stage + Present mode | `.pptx`, PDF print |
| `board` | Kanban, roadmaps, PMBOK Risk/Stakeholder registers | Switchable Kanban / Table / Timeline | `.csv`, Markdown, sync to Linear / Shortcut / Notion |
| `media` | Image gallery, before/after compare, PDF source reader | Annotated viewer + split slider + lazy `pdfjs-dist` | Pinned annotations, clip to Doc/Slides |
| `browser` | Live app previews, HTML prototypes, web browsing & Hyper-V display | `embed` (sandboxed `iframe` / `srcDoc`), `snapshot` (SSRF-safe reader + screenshot), `remote` (Playwright/CDP or MXC stream) | Pinned versioned snapshots, clip to Doc/Sheet/Slides |

All kinds plug into a single **Canvas Kind Registry** (`components/canvas/registry.ts`) so future kinds (e.g., `code` or `diagram`) can be added without modifying the shell or database schema.

## Existing baseline in this repository

These existing modules are extended rather than rebuilt:

- **Shell & sidebar**: [agent-chat-shell.tsx](../../app/_components/agent-chat-shell.tsx) and [sidebar.tsx](../../components/chat/sidebar.tsx) (cookie-persisted collapse, mobile drawer, `<Suspense>`-wrapped nav links).
- **Session & live chat stream**: [session-chat-page.tsx](../../app/_components/session-chat-page.tsx) and [agent-chat.tsx](../../app/_components/agent-chat.tsx) (event merge, `clientContext` injection, `PromptQueueBadge`).
- **Message rendering & footer actions**: [message.tsx](../../components/chat/message.tsx) and [markdown.tsx](../../components/chat/markdown.tsx) (`Streamdown`, collapsible tool payloads, safe link checks).
- **Database schema & versioning pattern**: [schema.ts](../../lib/db/schema.ts) (`chat_template` / `chat_template_version` pattern).
- **Safe external URLs**: [safe-links.ts](../../lib/chat/safe-links.ts) (`isSafeExternalUrl`).
- **Hyper-V display capture**: [mxc_screenshot.ts](../../agent/tools/mxc_screenshot.ts) (`mxcCaptureScreenshot`).
- **PMBOK deliverables**: [instructions.md](../../agent/subagents/pmbok-specialist/instructions.md) (natural source for "Open in Canvas" promotion).

## Roadmap

| Phase | Document | Scope | Key target files | New packages | Depends on |
| --- | --- | --- | --- | --- | --- |
| Phase 1 | [phase-1-canvas-shell-schema-tools.md](./phase-1-canvas-shell-schema-tools.md) | 3-pane shell, unified artifact DB schema, `canvas_*` `eve` tools, inline cards, `canvasContext` | `lib/canvas/types.ts`, `lib/db/schema.ts`, `lib/db/migrations/0006_workspace_artifacts.sql`, `lib/db/artifacts.ts`, `app/api/chats/[id]/artifacts/route.ts`, `app/actions/artifacts.ts`, `agent/tools/canvas.ts`, `components/canvas/canvas-host.tsx`, `app/_components/session-chat-page.tsx`, `app/_components/agent-chat.tsx` | — | — |
| Phase 2 | [phase-2-document-and-browser-embed.md](./phase-2-document-and-browser-embed.md) | Rich text `document` editor + `browser` canvas v1 (`embed`, `snapshot`, Hyper-V `mxc_screenshot`) | `components/canvas/document-editor.tsx`, `components/canvas/browser-canvas.tsx`, `lib/canvas/browser-url.ts`, `app/api/canvas/snapshot/route.ts`, `components/chat/message.tsx` | `@tiptap/react`, `@tiptap/starter-kit`, `@tiptap/extension-table`, `@tiptap/extension-task-list`, `@tiptap/extension-placeholder`, `tiptap-markdown`, `docx` | Phase 1 |
| Phase 3 | [phase-3-spreadsheet-editor.md](./phase-3-spreadsheet-editor.md) | `sheet` editor with Excel-compatible formulas, multi-sheet tabs, CSV/XLSX | `lib/canvas/sheet-engine.ts`, `components/canvas/sheet-editor.tsx`, `lib/__tests__/sheet-engine.test.ts` | `hyperformula`, `@tanstack/react-table` (or virtual grid), `exceljs` | Phase 1 |
| Phase 4 | [phase-4-slides-editor.md](./phase-4-slides-editor.md) | `slides` 16:9 structured editor, presenter mode, native `.pptx` export | `lib/canvas/slides-schema.ts`, `components/canvas/slides-editor.tsx`, `lib/__tests__/slides-schema.test.ts` | `pptxgenjs` | Phase 1 |
| Phase 5 | [phase-5-remote-browser-and-ai-coediting.md](./phase-5-remote-browser-and-ai-coediting.md) | Interactive `remote` browser (Playwright/CDP + MXC), AI diff review, cross-artifact actions, Home canvas integration | `agent/tools/browser.ts`, `components/canvas/remote-browser-view.tsx`, `components/canvas/artifact-diff-bar.tsx`, `app/_components/home-chat-page.tsx` | Playwright (inside sandbox only) | Phases 2–4 |
| Phase 6 | [phase-6-board-and-media.md](./phase-6-board-and-media.md) | `board` (Kanban / Table / Timeline + PMBOK/Linear/Shortcut/Notion sync) & `media` (Gallery / Compare slider / PDF reader + annotations) | `lib/canvas/board-schema.ts`, `lib/canvas/media-schema.ts`, `components/canvas/board-canvas.tsx`, `components/canvas/media-canvas.tsx`, `lib/__tests__/board-schema.test.ts`, `lib/__tests__/media-schema.test.ts` | `pdfjs-dist` (optional, lazy-loaded for PDFs) | Phase 1 (integrates with Phases 2 & 5) |

## Verification & security checklist

### Verification commands
- **Unit tests** (pure TypeScript modules using relative `.ts` imports and type-only `eve/client` imports):
  ```bash
  node --test lib/__tests__/*.test.ts
  ```
- **Typecheck**:
  ```bash
  pnpm typecheck
  # Windows sandbox fallback:
  .\node_modules\.bin\next.cmd typegen; if ($LASTEXITCODE -eq 0) { .\node_modules\.bin\tsgo.cmd --noEmit -p tsconfig.json }
  ```
- **Production build**:
  ```bash
  pnpm build
  ```

### Security & operational invariants
- **Ownership & auth**: scope every artifact query, version mutation, API route, and Server Action by authenticated `userId` and owning `chatId`.
- **Manual idempotent Drizzle migrations**: write `0006_workspace_artifacts.sql` manually with `IF NOT EXISTS` DDL and append to `lib/db/migrations/meta/_journal.json`. Do **not** run `drizzle-kit generate` because of the pre-existing `0003`/`0004` snapshot collision.
- **Browser URL validation**: permit `https://` and opt-in `http://localhost` / `http://127.0.0.1` for local dev previews; reject `javascript:`, `data:`, and `file:` schemes.
- **Iframe sandboxing**: render `srcDoc` HTML prototypes with `sandbox="allow-scripts"` **without** `allow-same-origin` so untrusted HTML cannot access app cookies or storage.
- **SSRF protection**: server-side `snapshot` fetches must resolve DNS and block RFC1918 private networks, loopback (unless explicit dev preview mode), link-local, and cloud metadata IPs (`169.254.169.254`).
- **Sandbox isolation**: `mode: "remote"` browser sessions run strictly inside the isolated Docker, Vercel Sandbox, or Hyper-V VM — never on the host Next.js process.
- **Media source safety**: allow only `https://`, app-scoped `/api/canvas/media/...`, and bounded inline `data:image/(png|jpeg|webp);base64,...`; explicitly block `data:image/svg+xml`, `javascript:`, `blob:`, and `file:`.
- **Bundle isolation**: lazy-load all six canvas editors with `next/dynamic(..., { ssr: false })` so chat-only sessions pay zero editor bundle overhead.
