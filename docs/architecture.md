# Architecture

## Shape

```text
Settings page (renderer)          main process (Desktop)                OpenCode server (sidecar)
src/gui.tsx, src/gui/*   ──IPC──▶  src/main/index.ts                     /api/plugin, /check, /update
  model.ts  (state, one change)     manager.ts ──▶ cli.ts  ──▶ opencode plugin add|remove
  page.tsx  (tabs) → installed.tsx, discover.tsx, card.tsx    ──▶ config.ts (JSONC, atomic, drift-checked)
  detail.tsx, morph.ts (dialog, README)        ──▶ runtime.ts ──HTTP──▶ sidecar endpoint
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

9. **Version policies say whether anything updates by itself.** A registry entry is pinned (`name@1.2.3`),
   unpinned (`name`), `name@latest` or a range. OpenCode 2.4.4 re-resolves `latest` and ranges about every
   24 hours by itself; it never updates a pinned or unpinned entry. The policy dialog previews the spec it writes
   and the version OpenCode is expected to run before anything is written. An exact version or range must match
   a published version first.
10. **The manager's own automatic updates are opt-in per plugin.** "Update when idle" exists only for an
    unpinned global entry, is off by default, runs only while Desktop is open and no session runs (10 minutes
    after start, then every 6 hours) and goes through the same `update` path as the button. The switch is
    dropped as soon as the entry is no longer unpinned, however that happens, so it never comes back by itself.
11. **Restart is two different things, and only one is the default.** Relaunching Desktop (`app.relaunch()` and
    `app.quit()`) restarts its windows and every plugin's Desktop part. It does not restart the background
    server: with Desktop's "Keep running in the background" (on by default) the server, its sessions, terminals
    and MCP servers outlive the app. An opt-in switch runs the official `opencode service restart` first, after
    checking that `opencode service status` names the same server the app uses. Both refuse while a session
    runs, a change is in progress, a plugin is installing, or the server cannot be asked; "when idle" waits for
    two idle checks in a row.
12. **Options are edited where they live.** A plugin's `options` object is validated against the JSON Schema
    its package declares in `package.json` `opencode.options` (inline, or a path inside the package, read without
    running any code). Without one, it is checked as a JSON object. Credential-like values are masked in the
    window, restored from the config on save, and never copied into the rollback history, which keeps the last
    ten values per plugin. A save is refused when the config changed since the editor opened.
13. **The list follows changes by itself.** Main follows the server's event stream (event types only, never
    payloads) and watches the global config directory, and tells windows `changed`; windows also poll every
    2 seconds while anything is loading or a restart waits.
14. **Version facts are kept apart.** Each entry shows the configured spec, the version OpenCode has on disk for
    that spec (read from its package cache, never run) and the version the server reports loaded, and names
    a restart when a newer copy is installed than the one loaded.
15. **Scope.** The global config is always shown; a project the server knows can be added. Project entries are
    edited in the project's own `opencode.json(c)`; install and enable/disable write the global config only. An
    entry is addressed as `<file>#<index>`, and main accepts only `opencode.json(c)` in the global config folder or
    in a project the server reports, so a window can never point it at another file.
16. **An own Settings page in the native style, not a native tab.** The 2.4.x `SettingsPage` registry accepts a
    page of its own, or an entry in `general` or `servers`; it has no place in Settings › Extensions › Plugins, and
    the host offers no supported way to add to that tab. Patching the host or its DOM was ruled out, so the owner
    chose a page of its own ("Plugin manager") that follows the Extensions page: pill tabs, a section heading with
    its actions on the right, bordered cards of rows, theme tokens only. The MCPs and Skills tabs are untouched.
17. **Plugin icons from two places.** The main process first reads `opencode.icon` (or `icon`) from the exact
    version's manifest and fetches that file from jsDelivr's npm mirror. Without one it reads the plugin's OpenDock
    page (`/plugins/<slug>`, never the redirecting slashed address) and takes the GitHub avatar the page preloads
    for the plugin's owner (`avatarOf`: GitHub's avatar host only, `/u/<id>` paths only, `u`, `v` and a 96 px size
    kept, nothing else forwarded). The avatar is read again once a day, so a changed GitHub avatar follows; a failed
    read keeps the cached image and is not repeated for an hour. Every request goes through the guarded fetch; an
    image must be PNG, JPEG, GIF or WebP by its own bytes, up to 256 KiB (never SVG); the window receives a `data:`
    URL. Plugins OpenDock does not list show their category's glyph. The category colour is not on the icon: each
    box carries a faint line along its top edge in the category's colour. Icons can be switched off.
18. **READMEs are parsed, not injected.** `src/core/markdown.ts` reads a README into plain values that
    `src/gui/markdown.tsx` renders as ordinary elements: headings, lists, tables, quotes and code (through the
    host's code block). Raw HTML is reduced to text. An image loads only when `safeImage` (`src/core/markdown.ts`) accepts its address: `https:` only, GitHub `blob` addresses read as `raw.githubusercontent.com`, and a relative path resolved inside the package's own GitHub or GitLab repository, never outside it. It is requested lazily without a referrer, and one that fails to load becomes a placeholder. A link
    opens only on click, in the system browser, and only to an `http(s)` address or a path inside the package's own
    GitHub or GitLab repository.
19. **The manager's own options are declared and live.** `package.json` `opencode.options` declares `registry`,
    `catalogueHours`, `icons` and `idleUpdates` with defaults and descriptions, so the generic options editor shows
    them as a form. Main re-reads them whenever the config changes and applies them without a restart; a value
    outside the schema falls back to its default.
20. **The options editor is generated from the schema.** Booleans, enums, numbers with their limits, strings
    (secrets masked), lists of scalars and nested objects get controls, each with its description, default,
    reset and inline validation. Anything else stays in the JSON editor under Advanced, which always shows the
    whole value; nothing undeclared is invented.
21. **The manager can be turned off or removed, with the way back stated first.** Three choices, each confirmed:
    the host's own Desktop switch (the manager opens Settings › Extensions; it cannot flip the switch itself), a
    `-extension-manager` rule (hides it everywhere, including the host's Plugins list; recovery is deleting that
    line), and uninstall (recovery is `opencode plugin add <spec>`, or for a local directory, which that command
    refuses, adding the line back to the config). The manager refuses all of these unless the window passes the
    explicit `self` confirmation.
22. **Plugin settings come from declarative descriptors, not from the assumption that every plugin reads inline
    `options`.** A descriptor is JSON data (the package's own `opencode.configuration`, or one bundled with the
    manager and verified against one npm range) that names the plugin's settings files by bare name, its schema
    (inline, a package file, or a published HTTPS schema pinned by SHA-256 on an allow-listed host), refinements the
    code enforces, scopes, merge rule, when changes apply, environment variables and settings kept in the plugin's own
    interface. It is never run, cannot name a path, and the manager alone supplies the folders: the global config
    folder and `.opencode` folders of projects the server reports. Saves are minimal JSONC edits that keep comments,
    formatting, unknown keys and untouched secrets, refused on concurrent change, parse errors or rule violations;
    a restart-applied save marks the plugin "Restart pending" until the server reconnects. Details in
    [configuration](configuration.md).
23. **`OPENCODE_CONFIG_DIR` is the global folder, and configured is not effective.** In OpenCode 2.4.5 the
    variable replaces the default config folder, so `configDir()` returns it when set; the default folder is
    still offered to plugins that read it, such as DCP. The folder the server uses comes from `/api/config` (folder
    paths only), with Desktop's environment as the fallback and a note when the two cannot be matched. Scopes are
    shown in the plugin's read order, and a value a later file sets again is marked with the file that wins, using
    the descriptor's `combine` rules for lists and maps. Inherited values are masked before they are combined.
24. **Discover pages, windows and annotates its list.** Every source answers a page at a time (`offset`, 50 per
    page, `hasMore`), each page read from the source's first result so a page repeats no earlier request (answers are
    cached). npm pages through its ranking 250 raw results at a time; added sources are read whole; OpenDock, which
    has no offset and caps a request at 50, is walked as slices by category, compatibility filter and sort, without
    repeats, so it reaches more but not necessarily all (the list says so when it ends short). The window draws rows
    in chunks of 12 (in the grid, the smallest whole number of rows that holds 12, from the column count read from the
    results box and the optional `--wide-mode-card-min` card size; `chunks.ts`) and replaces far chunks with an empty box
    of their measured height (`windowed.tsx`), so a long list keeps few rows on the page and requests icons and row signals only for rows about to be seen. Row signals
    (`Catalogue.signals`: npm deprecation and install scripts, OpenDock archived and newest publication date) are
    asked per drawn row, four at a time, from the caches the details dialog uses; unknown is never shown as a
    problem.
25. **A plugin set is data, applied through the normal install paths.** `core/plugin-set.ts` builds and strictly reads
    the exchange file (specs and enabled flags only; local plugins and the manager itself excluded) and plans an
    import against the configured entries. `gui/pluginset.tsx` only drives existing, confirmed bridge methods
    (`install`, `installGit`, `setEnabled`) one at a time; no new main-process method exists, so a set cannot do
    anything an owner could not do by hand, and nothing from the file reaches a command unvalidated.

26. **Cards and the details dialog are drawn from the catalogue's data and animated with the Web Animations API.**
    `card.tsx` holds what a card shows (tags, figures, the counting "Updated" row) so Installed, Discover and the
    dialog agree, and `names.ts` turns a package name into the name people use. The dialog's header is the card
    again; `morph.ts` grows the host's dialog container out of the card that was clicked (the icon and the text
    column start as small boxes at the card's size and merge into the large one, new rows fade in line by line) and
    shrinks it back on close. Animations use the individual `translate`, `scale`, `clip-path` and `opacity`
    properties so they compose with the host's own placement, and each one is skipped when the system asks for
    reduced motion (`rise.ts`, `smooth.ts` and the stylesheet do the same). The dialog's chrome is styled through the
    host's `data-slot` attributes with `:has(.oxm-detail)`; a host that renames them loses the styling and the grow
    animation, not the dialog.
27. **No `createResource` in the window.** The host wraps plugin pages in a Suspense boundary, and every pending
    resource put the whole page back to its fallback, hiding the list and losing the scroll position. Lookups use
    `createLookup` (`lookup.ts`), a plain signal, and a test forbids `createResource` under `src/gui`.
28. **Dependencies are kept to one.** The package depends only on `jsonc-parser`. `@opencode/plugin` and `effect` are
    peer dependencies marked optional, because OpenCode provides both to plugins at run time; they stay declared so
    the supported range is visible, but npm does not install the SDK and its tooling beside the plugin. The bundle
    holds only what it imports; the build's own dependency tree is covered by `overrides` and `npm audit`.
29. **Images are the one thing the window requests itself.** Everything else goes through the main process's guarded
    fetch. `safeImage` and `publicImageUrl` (`src/core/markdown.ts`) decide what may be requested: public `https:`
    names only, or a path inside the package's own repository.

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
