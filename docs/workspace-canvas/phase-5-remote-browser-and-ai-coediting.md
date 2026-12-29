# Phase 5: Interactive remote browser & deep AI co-editing

**Goal:** Enable live, shared human/`eve` browsing inside the `browser` canvas (`mode: "remote"`), add selection-anchored AI co-editing with version diff review across all artifact kinds, wire cross-artifact bridges, and integrate recent artifacts into the Home Intelligence Canvas.

## 1. Interactive remote browser (`mode: "remote"`)

### Execution boundary (strict isolation)
- Remote browsers run **only inside the active isolated sandbox** (Docker / Vercel Sandbox via Playwright/CDP) or the **Hyper-V guest VM** (via MXC), **never** on the host Next.js process.
- Reuse the user's configured sandbox preference from `user_sandbox_preference` and Hyper-V helpers (`mxc_exec`, `mxc_screenshot`).

### Session & streaming protocol
- **Control plane** (`app/api/canvas/browser/session/route.ts`):
  - `POST`: starts or attaches a browser session inside the active sandbox, bound to `userId`, `chatId`, and `artifactId`.
  - `DELETE`: cleanly shuts down the remote session on artifact delete or idle timeout (`10m`).
- **Frame stream** (`app/api/canvas/browser/stream/route.ts`):
  - Streams live viewport frames (JPEG/WebP screenshots over SSE / WebSocket, adaptive FPS: higher during active interaction, lower while idle) plus current `url`, `title`, and captured `consoleErrors`.
- **Input forwarding** (`app/api/canvas/browser/input/route.ts`):
  - Accepts validated, rate-limited events: `{ kind: "click" | "dblclick" | "move" | "type" | "key" | "scroll" | "navigate", x?, y?, text?, key?, deltaY?, url? }` with normalized coordinates (`0..1`) mapped to the remote viewport.
- **Control handoff toggle**:
  - Header pill: **`eve driving`** ↔ **`You have control`**.
  - When the user clicks **Take control** (e.g., to complete a login/SSO/MFA flow), agent browser tools pause cleanly and wait until the user clicks **Hand back to eve**.
  - Never send credentials, passwords, or payment tokens through chat logs; users type directly into the isolated remote session.

### Agent browser tools (`agent/tools/browser.ts`)
Register concise sandbox browser tools that automatically update the linked `browser` canvas artifact:
- `browser_navigate({ artifactId, url })`
- `browser_click({ artifactId, selector | x, y })`
- `browser_type({ artifactId, selector, text, submit? })`
- `browser_screenshot({ artifactId })`
- `browser_extract({ artifactId, mode: "markdown" | "tables" | "links" })`

Every call checks that control is assigned to `eve` (not paused by user takeover) and pushes frames + console errors into the open right-hand pane while keeping chat messages compact.

### Component (`components/canvas/remote-browser-view.tsx`)
- Replaces the disabled `Remote` placeholder inside `components/canvas/browser-canvas.tsx`.
- Renders live frame canvas, pointer/keyboard listeners when in user-control mode, connection state indicator, console error drawer, and **"Pin Snapshot"** button (saves current frame + extracted Markdown into a versioned snapshot).

## 2. Selection-anchored AI co-editing & diff review

- **Floating "Ask eve" pill**:
  - Appears when selecting text in `document`, a range (`A1:D10`) in `sheet`, a block/slide in `slides`, or clicking **"Ask eve about this page"** in `browser`.
  - Pre-fills the composer with a compact reference chip (e.g. `Doc · "Assumptions"`) and attaches the exact selection in `canvasContext`.
- **AI version diff & review bar (`components/canvas/artifact-diff-bar.tsx`)**:
  - Whenever `eve` creates a new version (`author: "eve"`), display a non-blocking banner at the top of the canvas: *"eve updated this artifact (v4): <summary>"* with:
    - **View diff** (line diff using existing `computeLineDiff` from [docs.ts](../../lib/templates/docs.ts) for `document`, changed-cells list for `sheet`, slide diff summary for `slides`, before/after snapshot toggle for `browser`).
    - **Keep** (dismisses banner)
    - **Revert to v3** (calls `restoreArtifactVersionAction`).

## 3. Cross-artifact action strip

Add a compact contextual strip to the bottom of `browser` (and equivalent actions in `document` / `sheet` / `slides`):
- **Clip to Document** — appends current page title, URL citation, and Markdown excerpt to an existing or new `document` artifact.
- **Extract to Sheet** — triggers `eve` (with current `browser` `excerptMarkdown` / tables) to populate a structured `sheet` artifact.
- **Add to Slides** — appends a new slide containing the pinned screenshot and key takeaways.
- **Browser / Hyper-V → Media** — sends screenshots into a `media` artifact for annotated gallery or before/after **Compare** slider review.
- **Document / PMBOK deliverables → Board** — turns action items, Risk Registers, or Stakeholder Registers into structured `board` cards ready to sync with Linear, Shortcut, or Notion.
- **Document ↔ Slides** — generates an executive slide deck from a `document`, or an executive memo from a `slides` deck.

## 4. Home Intelligence Canvas integration (`app/_components/home-chat-page.tsx`)

- Add a compact **Recent artifacts** section or tabbed toggle inside **Workspace memory** (`Chats | Artifacts`) displaying the user's latest `workspace_artifact` rows with kind badges (`Doc`, `Sheet`, `Slides`, `Board`, `Media`, `Browser`) and deep links straight to `/chat/[chatId]?artifact=[artifactId]`.
- Honor the `?artifact=<id>` query parameter inside `SessionChatPage` to automatically open the right-hand canvas directly to that artifact on load (wrapped cleanly inside `<Suspense>` to preserve Next.js 16 PPR compliance).

## Verification

- Unit tests:
  - Input event validation bounds (normalized `0..1` coordinates, allowed keys, max text length).
  - Control-state transitions (`eve` ↔ `user` handoff rejecting agent actions while user holds control).
  - Cross-artifact clip helpers (citations appended cleanly, safe image URLs preserved).
- Run `node --test lib/__tests__/*.test.ts`, `pnpm typecheck`, and `pnpm build`.
- Manually test a full end-to-end flow: open a live URL in `Remote`, take control to interact, hand back to `eve`, extract pricing data into a `Sheet`, build a summary `Document`, generate a `Slides` deck, review/revert an `eve` version diff, and jump straight to the artifact from `/`.
