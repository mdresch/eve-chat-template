# Phase 2: Rich text document editor & browser canvas (`embed` + `snapshot` + MXC)

**Goal:** Deliver the first two full-featured canvas editors:
- **Part A:** Rich text **Document** editor (`kind: "document"`) backed by TipTap + Markdown sync.
- **Part B:** **Browser** canvas v1 (`kind: "browser"`) covering `embed` (sandboxed URLs & `srcDoc` prototypes), `snapshot` (SSRF-safe reader + screenshot capture), and Hyper-V display captures via [mxc_screenshot.ts](../../agent/tools/mxc_screenshot.ts).

## Part A — Rich text document editor (`kind: "document"`)

### Dependencies
Install with `BypassSandbox: true` on Windows:
- `@tiptap/react`, `@tiptap/starter-kit`, `@tiptap/extension-table`, `@tiptap/extension-task-list`, `@tiptap/extension-task-item`, `@tiptap/extension-placeholder`, `tiptap-markdown`
- `docx` (client or server `.docx` export)

### Canonical schema
```ts
{
  kind: "document",
  markdown: string,                    // canonical text read/written by eve
  tiptapJson?: Record<string, unknown> // optional lossless editor state
}
```

### Component (`components/canvas/document-editor.tsx`)
- **Formatting toolbar**: undo/redo, H1–H3, bold/italic/strike/code, bullet/numbered/task lists, blockquote, horizontal rule, table insert/controls, code block.
- **Floating bubble menu**: triggers on text selection with inline formatting + **"Ask eve"** action (pre-fills/focuses composer with the selected snippet as `canvasContext.selection`).
- **Autosave**: debounced `800ms` calls to `saveWorkingArtifactAction` (creates a new version automatically if the last active version was authored by `eve`).
- **Document utilities**: collapsible heading outline sidebar, word/character count footer, and **"Save snapshot"** button for named checkpoints.
- **Exports**:
  - Copy Markdown / Download `.md`
  - Download `.docx` (generated via `docx` from structured headings, paragraphs, lists, tables, and code blocks)
  - Print / Save as PDF (`window.print()` with clean `@media print` stylesheet)

### Chat → Document promotion
- Add **"Open in Canvas"** button to the assistant message footer in [message.tsx](../../components/chat/message.tsx).
- Clicking creates a new `document` artifact from the message's Markdown (e.g., an *Ideation Document*, *Business Case*, or technical spec produced by `pmbok-specialist`) and immediately opens it in the right-hand canvas.

---

## Part B — Browser canvas v1 (`kind: "browser"`)

### Why multiple modes?
Many public websites send `X-Frame-Options: DENY` or `CSP frame-ancestors 'none'`, blocking raw `<iframe>` embeds. Having `embed` + `snapshot` + `remote` (Phase 5) under a single browser chrome guarantees every URL renders usefully.

### URL & SSRF helper (`lib/canvas/browser-url.ts`)
Pure TypeScript module (relative `.ts` imports only):
- **`validateBrowserUrl(rawUrl, options?)`**:
  - Extends `isSafeExternalUrl` logic from [safe-links.ts](../../lib/chat/safe-links.ts).
  - Allows `https://` URLs; allows `http://localhost` / `http://127.0.0.1` only when `allowLocalPreview: true` (dev servers and sandbox previews).
  - Rejects `javascript:`, `data:`, `blob:`, `vbscript:`, and `file:`.
  - Normalizes bare domains (`example.com` → `https://example.com`).
- **`isBlockedSsrfIp(ip)`**:
  - Rejects RFC1918 private ranges (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`), loopback (`127.0.0.0/8`, `::1`), link-local/metadata (`169.254.0.0/16`, `fe80::/10`), multicast, and `0.0.0.0/8`.
- **History helpers**: `pushBrowserHistory(content, url)`, `navigateBrowserHistory(content, delta)`.

### Server snapshot route (`app/api/canvas/snapshot/route.ts`)
- `POST { url }` (requires authenticated viewer):
  1. Validates URL with `validateBrowserUrl(url, { allowLocalPreview: false })`.
  2. Resolves DNS (`dns.promises.lookup(..., { all: true })`) and verifies **every** resolved IP passes `!isBlockedSsrfIp(ip)`.
  3. Fetches with timeout (`10s`), max body size (`2 MB`), manual redirect handling (re-checking SSRF on each hop, max 3 redirects).
  4. Extracts `<title>`, readable text converted to concise Markdown excerpt, and top links.
  5. Detects framing headers (`x-frame-options`, `content-security-policy` `frame-ancestors`) and returns `{ title, url, excerptMarkdown, frameBlocked, capturedAt }`.

### Component (`components/canvas/browser-canvas.tsx`)
- **Top chrome bar**:
  - Back / Forward / Refresh (uses `history` & `historyIndex`).
  - Editable URL input with safe normalization and inline error feedback.
  - Mode switcher: **`Preview`** (`embed`) | **`Snapshot`** (`snapshot`) | **`Remote`** (disabled tooltip until Phase 5, or linked to Hyper-V desktop preview when `sandboxId` starts with `hv:`).
  - Viewport toggle: **Desktop** (`100%`) | **Tablet** (`768px`) | **Mobile** (`390px`), centered in a quiet frame.
  - Actions: **Open in new tab**, **Pin snapshot** (checkpoints a new version).
- **`mode: "embed"` rendering**:
  - URL preview: `<iframe sandbox="allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox" referrerPolicy="no-referrer" src={safeUrl} />` plus subtle hint bar (*"Blank? Site may block embedding — switch to Snapshot."*).
  - `srcDoc` HTML prototype (generated by `eve`): `<iframe sandbox="allow-scripts" srcDoc={content.html} />` — **explicitly omits `allow-same-origin`** so untrusted HTML cannot access app cookies or `sessionStorage`.
- **`mode: "snapshot"` rendering**:
  - Renders pinned `screenshotDataUrl` (if present, including Hyper-V captures from `mxc_screenshot`) above the clean Markdown excerpt via `Markdown`.
  - Refresh button re-fetches `/api/canvas/snapshot` and saves a new version.
- **Hyper-V (`mxc_screenshot`) integration**:
  - When `mxc_screenshot` returns a `dataUrl` and `sandboxId`, offer an **"Open in Browser Canvas"** action (or auto-create/update a `browser` artifact linked to `sandboxId`) so guest desktop screenshots stay inspectable beside the chat.

### Browser → Agent `clientContext`
When the active artifact is `kind: "browser"`, `buildCanvasClientContext` includes `url`, `title`, `mode`, `viewport`, truncated `excerptMarkdown` (max 4,000 chars), and `consoleErrors` (if present).

## Verification

- Add `lib/__tests__/browser-url.test.ts` testing:
  - Safe URL acceptance (`https://`, opt-in `localhost`), bare domain normalization, and unsafe scheme rejection.
  - `isBlockedSsrfIp` for private, loopback, link-local, metadata (`169.254.169.254`), and public IPs.
  - Browser history push/back/forward reducers.
- Verify manually:
  - Promote an assistant reply into a Document artifact, edit headings/tables/tasks, reload page to verify autosave, export `.md` and `.docx`, rollback to an earlier version.
  - Open an `eve`-generated HTML prototype in `embed` mode and verify `allow-same-origin` is absent.
  - Open a site that sends `X-Frame-Options: DENY` and switch cleanly to `Snapshot` mode.
  - Run `node --test lib/__tests__/*.test.ts` and `pnpm typecheck`.
