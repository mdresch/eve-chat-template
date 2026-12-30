# Memo & Design Details: `patches/eve@0.27.6.patch` and Upgrading to `eve@1.30.0`

**Date:** 2026-12-30  
**Current version:** `eve@0.27.6` (patched via pnpm `patchedDependencies`)  
**Latest version on npm:** `eve@1.30.0` (verified via `npm view eve version dist-tags`)  
**Status:** Design memo & impact assessment only — no package or runtime changes applied yet.

---

## 1. Executive Summary

- **Current patch status:** `patches/eve@0.27.6.patch` contains **two** targeted fixes (Windows NTFS colons in nested subagent node IDs and Turbopack `dist/` root resolution). **Both bugs are fixed natively in `eve@1.30.0`**, so both the patch file and the `patchedDependencies` entry in [pnpm-workspace.yaml](../../pnpm-workspace.yaml) can be deleted when upgrading to `1.30.0`.
- **Upgrade scope:** Moving from `eve@0.27.6` to `eve@1.30.0` spans 100+ releases and crosses the `1.0.0` protocol and API boundary. It is **not** a drop-in patch bump — it requires a multi-phase migration across dependencies/extensions, `agent/` definitions, the v26 → v27 session event stream, `app/_components/agent-chat.tsx` (~3,100 lines), and handling pre-`0.69` saved Postgres `chat_event` rows.
- **Big upside of `1.30.0`:** Unified `Interaction` events (`interaction.opened` / `interaction.settled` + `openInteractions(view)` from `eve/events`) natively resolve the subagent `ask_question` stuck-state class of bugs and allow removing a large portion of custom reducer/stream glue in `agent-chat.tsx`.

---

## 2. Anatomy of `patches/eve@0.27.6.patch`

**Provenance:** Added in commit `9d8bad3d` (*"Upgrade eve to 0.27.6, add PMBOK specialist subagent, and new integrations"*, Jul 28, 2026) and retained in [pnpm-workspace.yaml](../../pnpm-workspace.yaml) (`107a525a`).

### Hunk 1 — `dist/src/compiler/manifest.js` (`createCompiledSubagentNodeId`)

| Field | Detail |
| --- | --- |
| **Exact diff** | `` `${e}::${t}` `` → `` `${e}__${t}` `` |
| **Root cause** | `agent/subagents/pmbok-specialist/` defines 5 nested subagents (`business-case`, `ideation`, `management-plans`, `project-charter`, `stakeholder-register`). In `eve@0.27.6`, `dist/src/compiler/workspace-resources.js` passed the raw `nodeId` straight to `mkdir(join(t.resourcesRoot, t.nodeId), { recursive: true })`. Because `:` is illegal in Windows NTFS paths, IDs like `pmbok-specialist::ideation` crashed dev/build on Windows. |
| **Status in `eve@1.30.0`** | **Fixed upstream.** `createCompiledSubagentNodeId` in `dist/src/shared/host-metadata.js` still uses `` `${e}::${t}` `` as the logical ID, but `dist/src/compiler/workspace-resources.js` now encodes the directory name with `encodeURIComponent(i)` (producing `pmbok-specialist%3A%3Aideation`) before calling `join` / `mkdir`. |
| **Patch action on `1.30.0`** | **Remove.** No amendment needed. |

### Hunk 2 — `dist/src/internal/application/package.js` (`resolvePackageBuildRoot`)

| Field | Detail |
| --- | --- |
| **Exact diff** | Replaced `return null;e=t}` with `break;e=t}try{let p=dirname(require.resolve(`${EVE_PACKAGE_NAME}/package.json`)),d=join(p,`dist`);if(existsSync(d))return d}catch{}return null` |
| **Root cause** | Under Next.js 16 Turbopack, bundled server modules run from `.next/` outside `node_modules/eve/dist/`. Walking parent directories upward from the executing module failed to find a `dist/` folder with a sibling `package.json`, returned `null`, and broke `resolvePackageSourceFilePath` / `resolveWorkflowModulePath`. |
| **Status in `eve@1.30.0`** | **Fixed upstream.** `dist/src/internal/application/package.js` refactored lookup into `resolvePackageLocationFromModulePath(...)`, which falls back to `resolveSelfPackageJsonPath` (`createRequire(e).resolve("eve/package.json")`) and `tryCreatePackageLocation(e)` checking `join(e, "dist")`. |
| **Patch action on `1.30.0`** | **Remove.** No amendment needed. |

---

## 3. Impact Analysis: Upgrading `0.27.6` → `1.30.0`

### A. Dependencies & Extensions (must upgrade together)

`eve@1.0+` refuses to load extensions built for `<=0.83`. Upgrading `eve` requires coordinated bumps:

| Package | Current ([package.json](../../package.json)) | Target for `eve@1.30.0` | Reason |
| --- | --- | --- | --- |
| `eve` | `^0.27.6` | `^1.30.0` | Latest stable release |
| `ai` | `^7.0.37` | `^7.1.20` | `eve@1.30.0` peer dependency |
| `zod` | `4.4.3` | `^4.6.7` | `eve@1.30.0` dependency |
| `@github-tools/eve-extension` | `^0.1.0` | `^0.16.0` | Compatible with `eve` `1.x`; peers `@vercel/connect >= 2.7.0` |
| `@vercel/connect` | `0.2.4` | `>=2.7.0` | Required by `@github-tools/eve-extension@0.16.0` |
| `@upstash/agentkit-eve-extension` | `^0.4.0` | `^0.22.0` | Peers `eve >= 1.9.0` |
| `patches/eve@0.27.6.patch` | Active | **Delete** | Both fixes are native in `eve@1.30.0` |
| `pnpm-workspace.yaml` | `patchedDependencies` | **Remove entry** | Patch no longer applies |

### B. Agent Files (`agent/`)

Already compatible with `1.30.0`:
- [agent/agent.ts](../../agent/agent.ts) and all 6 subagent `agent.ts` files already export `defineAgent(...)`.
- All 5 connections (`atlassian`, `linear`, `notion`, `sentry`, `shortcut`) already use `defineMcpClientConnection(...)`.
- Channels (`agent/channels/eve.ts`, `agent/channels/slack.ts`) keep their `./channels/eve`, `./channels/auth`, and `./channels/slack` subpaths.

Require updates:
- **[agent/model-config.ts](../../agent/model-config.ts)**: `defineDynamic({ events: { "step.started": ... }, fallback })` was removed in `1.0`. Must migrate to `defineDynamic(ctx => ...)` using `ctx.memo(...)` for caching per-turn lookups.
- **[agent/tools/bash.ts](../../agent/tools/bash.ts)**: The `eve/tools/defaults` subpath does not exist in `1.30.0`. Migrate to `eve/tools/bash`.
- **[agent/tools/workflow.ts](../../agent/tools/workflow.ts)**: `experimental_workflow` is no longer exported from `eve/tools`. Migrate to `eve/tools/workflow` / `defineWorkflowTool`.
- **[agent/sandbox.ts](../../agent/sandbox.ts)**: `defaultBackend()` is no longer exported from `eve/sandbox`. Migrate to an explicit `eve/sandbox/docker` + `eve/sandbox/vercel` selector under the `1.x` `defineSandbox` API. Note that default Vercel and Docker images no longer bundle `pnpm` or `pip` — install any required packages in `prepare`.
- **Custom tools (`agent/tools/vfs_*.ts`, `canvas_*.ts`, `browser_*.ts`, `mxc_*.ts`, `run_template.ts`, `web_search.ts`)**: Verify `defineTool` handler signatures and `ctx.session` (`SessionInfo`) compatibility after bumping packages.

### C. Session Event Stream v26 → v27 (Highest Blast Radius)

`eve@1.30.0` serves streams in **format v27** (`x-eve-stream-version: 27`):
- Stored lines group related events; each event carries `meta.position: { line, index }` and `scope`.
- `startIndex` and saved cursors count **lines**, not individual events.
- Lifecycle events collapse to unified `*.settled` events with an `outcome` field.
- Errors share `{ code, message, id?, hint? }`.
- Approvals, questions, sign-ins, and budget prompts share one `Interaction` model (`interaction.opened` / `interaction.settled`).

Key event renames affecting this repo:

| v26 event (`0.27.6`) | v27 event (`1.30.0`) |
| --- | --- |
| `message.received` | `delivery.consumed` |
| `message.appended`, `reasoning.appended` | `content.delta` (check `kind`) |
| `message.completed`, `reasoning.completed`, `result.completed` | `content.completed` (check `kind`; `phase: "reply"` marks assistant reply) |
| `actions.requested`, `action.result` | `call.requested`, `call.settled` |
| `input.requested`, `authorization.required` | `interaction.opened` (check `request.kind`) |
| `authorization.completed` | `interaction.settled` (check `outcome`) |
| `turn.completed`, `turn.failed`, `turn.cancelled` | `turn.settled` (check `outcome`) |
| `session.waiting` | `delivery.settled` (use `idle(view)` for idleness) |
| `session.completed`, `session.failed` | `session.ended` |

Files requiring updates or rewrites:
- [app/_components/agent-chat.tsx](../../app/_components/agent-chat.tsx)
- [lib/chat/event-merge.ts](../../lib/chat/event-merge.ts), [lib/chat/events.ts](../../lib/chat/events.ts), [lib/chat/task-progress.ts](../../lib/chat/task-progress.ts), [lib/chat/safe-links.ts](../../lib/chat/safe-links.ts), [lib/chat/sandbox.ts](../../lib/chat/sandbox.ts)
- [lib/templates/context.ts](../../lib/templates/context.ts)
- [components/chat/message.tsx](../../components/chat/message.tsx), [components/chat/task-progress.tsx](../../components/chat/task-progress.tsx)
- Unit tests: `lib/__tests__/{event-merge,safe-links,task-progress,template-engine}.test.ts`

### D. Client & React API (`eve/client`, `eve/react`)

| `0.27.6` API | `1.30.0` API |
| --- | --- |
| `EveAgentStore` / `defaultMessageReducer` | `SessionStore` + `view` + `messages` + `eve/events` selectors (`idle(view)`, `activeTurn(view)`, `openInteractions(view)`) |
| `host` | `baseUrl` |
| `reset()` | `end()` (retire), `newSession()` (new chat), or `clear()` (keep session, drop context) |
| `send({ inputResponses })` | `send({ answers })` (`{ interactionId, optionId?, text? }`) |
| `SessionState` (`sessionId`, `continuationToken`, `streamIndex`) | Opaque `ClientSessionState` (persist full snapshot including `inbox`; `startIndex` counts lines) |
| `GET /eve/v1/info` | Requires operator credentials (`403 info_forbidden` for browser users) |
| `streamReconnectPolicy` | Flattened `reconnect` (`ReconnectOptions` or `false`) |

Also check request validation: `eve` channel now rejects unknown top-level request fields with `400`, and `ctx.agent().send()` file parts require HTTP(S) URLs.

### E. Saved Chat History in Neon Postgres (`chat_event` + `chat.eve_session`) — Decision Needed

Per `eve@1.30.0`'s official `saved-history.md` upgrade guide:
- `convertLegacyEvents` only supports **v26 events from `eve` `0.69` through `0.83`**.
- Events recorded on `eve@0.27.6` (pre-`0.69`) **cannot** be converted into v27 `initialEvents` for `SessionStore`.
- **Unaffected data:** All **Workspace Library** folders (`workspace_folder`), **Canvas artifacts & version history** (`workspace_artifact`, `workspace_artifact_version`), and **Chat Templates** (`chat_template*`) live in their own Postgres tables and remain completely intact.

Two options for existing `chat_event` rows:
1. **Read-only legacy viewer (recommended if keeping past chats):** Detect pre-v27 event logs (e.g., `session.started` without `meta.position` / stream version marker), render them read-only with a lightweight legacy transcript projection, and start a fresh `1.30.0` session if the user sends a follow-up.
2. **Clean slate / archive:** Keep old rows archived in Postgres (or export them) and start all new sessions on `eve@1.30.0`.

In either case, delete `.eve/.workflow-data` before booting `eve@1.30.0` locally so quarantined `0.27.6` local workflow runs do not conflict with `1.30.0`.

---

## 4. Upgrade Path Options & Recommended Plan

### Option 1 — Phased Upgrade to `eve@1.30.0` (Recommended)

1. **Phase 1 — Dependencies, patch removal, and `agent/` migration**
   - Delete `patches/eve@0.27.6.patch` and remove `patchedDependencies` from [pnpm-workspace.yaml](../../pnpm-workspace.yaml).
   - Upgrade `eve`, `ai`, `zod`, `@vercel/connect`, `@github-tools/eve-extension`, and `@upstash/agentkit-eve-extension` together.
   - Migrate `agent/model-config.ts`, `agent/tools/bash.ts`, `agent/tools/workflow.ts`, and `agent/sandbox.ts`.
   - Verify `eve build` passes.
2. **Phase 2 — v27 event stream, client runtime, and legacy history boundary**
   - Migrate `lib/chat/{event-merge,events,task-progress,safe-links,sandbox}.ts` and `lib/templates/context.ts` to v27 events and `eve/events` selectors.
   - Update `app/_components/agent-chat.tsx`, `components/chat/message.tsx`, and `components/chat/task-progress.tsx` to `SessionStore` / `useEveAgent` v27 (`answers`, `openInteractions(view)`, full `ClientSessionState` persistence).
   - Implement the chosen saved-history strategy (read-only legacy viewer or clean slate) and update `app/api/chats/[id]/{events,snapshot}/route.ts` to store line-keyed v27 positions without duplicates.
3. **Phase 3 — Tests, cleanup, and verification**
   - Update `lib/__tests__/{event-merge,safe-links,task-progress,template-engine}.test.ts` with real recorded v27 fixtures.
   - Clear `.eve/.workflow-data` locally.
   - Run `pnpm test`, `pnpm typecheck`, and `pnpm build`.
   - Manually verify: first message, follow-up send, refresh mid-turn, subagent `ask_question` HITL response, connection authorization Connect/Skip, canvas artifact create/update, and VFS tools.

### Option 2 — Low-Risk Interim Bump to `eve@0.27.13`

- Stays on the pre-`1.0` `0.27.x` line with no v26 → v27 event migration and keeps existing Postgres chat sessions live.
- Requires verifying whether `patches/eve@0.27.6.patch` still applies cleanly to `0.27.13` (and renaming the patch file to `patches/eve@0.27.13.patch` if needed).
- Does **not** unlock `1.x` features, unified `Interaction` handling, or upstreamed patch fixes.

---

## 5. Open Decisions Before Executing

1. **Target version:** Proceed with **Option 1 (`eve@1.30.0`)** or **Option 2 (`eve@0.27.13`)**?
2. **Saved `chat_event` history (for Option 1):** Keep pre-upgrade chats as **read-only legacy transcripts** (recommended) or start with a **clean slate**?
3. **Workspace hygiene:** Should current uncommitted Workspace Library Phases 1–4, starter templates, and chat-stuck fixes be committed to a checkpoint branch/commit first before starting the `eve` upgrade?

---

## Outcome (Verified)

**Completed:** 2026-12-30  
**Decisions applied:** Checkpoint commit created first (`47aae51`), upgraded to **Option 1 (`eve@1.30.0`)**, and applied **Option B** (clean slate for pre-v27 saved `chat_event` rows; Workspace Library, Canvas artifacts/versions, and Chat Templates remain intact).

- **Patch no longer required:** Deleted `patches/eve@0.27.6.patch` and `pnpm-workspace.yaml`. Both upstream fixes held cleanly on Windows without any patch.
- **Dependencies upgraded:** `eve@1.30.0`, `ai@7.1.23`, `zod@4.6.7`, `@vercel/connect@2.10.0`, `@github-tools/eve-extension@0.16.0`, and `@upstash/agentkit-eve-extension@0.22.0`.
- **Migrated runtime & UI:** Updated `agent/model-config.ts`, `agent/sandbox.ts`, `agent/tools/bash.ts`, `agent/tools/workflow.ts`, `lib/chat/*`, `lib/templates/context.ts`, `lib/db/{schema,queries}.ts`, `app/actions/chat.ts`, `app/api/chats/[id]/{events,snapshot,skip-authorization}/route.ts`, `components/chat/{message,task-progress}.tsx`, and `app/_components/agent-chat.tsx` (now using native `useEveAgent` and `eve/events`).
- **Verification:**
  - `node --test lib/__tests__/*.test.ts`: **128 passed, 0 failed**.
  - `next typegen` + `tsgo --noEmit -p tsconfig.json`: **0 errors**.
  - `eve build`: **exit 0**, built `.output` cleanly with no patch (root agent + all 6 nested `pmbok-specialist` subagents).
  - `npm run dev`: booted `[eve:dev]` cleanly at `http://127.0.0.1:53667` after clearing stale `.eve/.workflow-data`; `/` and `/chat/[id]` returned `200`.
