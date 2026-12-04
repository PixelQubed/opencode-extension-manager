# Architecture

## Shape

```text
Settings page (renderer)          main process (Desktop)                OpenCode server (sidecar)
src/gui.tsx, src/gui/*   ──IPC──▶  src/main/index.ts                     /api/plugin, /check, /update
  model.ts  (state, one change)     manager.ts ──▶ cli.ts  ──▶ opencode plugin add|remove
  page.tsx  (installed, discover)              ──▶ config.ts (JSONC, atomic, drift-checked)
  detail.tsx (versions, README)                ──▶ runtime.ts ──HTTP──▶ sidecar endpoint
                                     catalogue (src/core/*) ──▶ OpenDock MCP, npm registry
```

| Layer | Files | Responsibility |
| --- | --- | --- |
| Server plugin | `src/server.ts` | Claims the stable id `extension-manager`. It runs nothing. |
| Contract | `src/contract.ts`, `src/types.ts` | The one IPC surface between the window and the main process. |
| Core (pure) | `src/core/*` | Spec parsing, enablement rules, compatibility, OpenDock and npm clients, catalogue cache. No Desktop APIs. |
| Main | `src/main/*` | Config editing, CLI runner, runtime client and the `Manager` that orders every change. |
| GUI | `src/gui.tsx`, `src/gui/*` | Native `ctx.ui` components with `oxm-` layout classes on the app's `--v2-*` tokens. |

## Decisions

1. **All changes go through the main process.** The window never writes files or runs commands. It calls
   `ctx.main(ManagerIpc)`, and every result carries the new state, which replaces the window's state.
2. **One change at a time.** `Manager.exclusive` serialises mutations, and the window refuses a second change
   while one is running.
3. **Official mechanisms.**
   - Install runs `opencode plugin add name@exact`.
   - Remove runs `opencode plugin remove <configured spec>` for registry and Git entries. A local reference is
     removed from the config only.
   - Enable and disable use the documented `-<id>` directive. Enabling removes only exact `-<id>` directives, and
     adds `<id>` when a wildcard such as `*` or `prefix.*` would still disable the plugin.
   - Exact pins change version by editing their single config node, which keeps options and position. Other
     entries use `/api/plugin/update`.
4. **Observe, don't nudge.** After a change, the manager polls `/api/plugin` until the server reports the expected
   state, or the deadline passes: 30 s for unloads, 150 s for loads. It never sends `opencode reload`, because
   qualification showed that this can end the server process during an install (see
   [qualification.md](qualification.md)).
5. **Staged reporting.** Every mutation reports `command`, `config` and `runtime` separately. A runtime that has
   not caught up is `unconfirmed`, not success.
6. **Runtime ids are recorded while plugins are loaded.** The server identifies loaded plugins by id, but the
   config holds specs. The manager stores the id for each spec in `ctx.storage` whenever it sees both, so a
   disabled plugin can still be matched to its entry and re-enabled.
7. **Read-only update checks.** `checkUpdates` combines the server's own `/api/plugin/check` with npm's latest
   versions. After any change, the window repeats the last check from the cache so the "up to date" message is
   never stale. Updating a non-exact spec first asks the server whether it is outdated, and does nothing if it is
   not.
8. **Catalogue resilience.** Answers are cached per request in memory and on disk (6 h fresh, 7 days stale
   allowed, 400 entries). Identical concurrent requests share one fetch, and npm search takes over if OpenDock
   fails with nothing cached. Each result carries provenance: source, time fetched, stale, fallback and error.

## IPC naming constraint

The window's Ipc client already defines `state()` and `on()`. A contract method with either name is silently
shadowed and returns `undefined`, which happened during Desktop qualification. The state query is therefore
called `snapshot`, and `test/contract.test.ts` guards the reserved names.

## Upstream reuse

| From | Adapted into | Notes |
| --- | --- | --- |
| lay-wang/opencode-plugin-market 0.2.1 | `src/core/spec.ts` (`samePackage`, `localSpec`, `newer`), discover filters, install confirmation, update-all sequencing, Settings page and command | Its `plugins-index.json` source (now HTTP 404) and macOS-only CLI discovery were not reused. |
| meiyx7/opencode-plugin-hub 0.6.6 | `src/core/rules.ts`, `src/main/cli.ts`, `src/main/config.ts`, `src/core/npm.ts`, staged reporting in `manager.ts` | Its curated registry snapshot, mirror switching and custom styling were not reused. |

Each adapted file names its origin in a header comment.
