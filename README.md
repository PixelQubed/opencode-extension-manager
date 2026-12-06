# OpenCode Extension Manager

An extension manager for OpenCode V2 Desktop (2.4.4 or later; qualified on 2.4.5). It appears in **Settings → Plugin manager** and
lets you:

- discover plugins through OpenDock's catalogue or npm search, filtered by compatibility, category and sort order;
- read a package's details: per-version compatibility, health, links and its README;
- install an exact version, change version, update, remove, and enable or disable a plugin;
- see each configured plugin's actual runtime status (active, failed, disabled, missing or unknown);
- open evidence-based compatibility and conflict reports, with possible alternatives ranked from available metadata.

In **Settings → Plugin manager**, **Installed** shows the configured version or pin and the observed runtime status.
**Discover** searches the selected catalogue. Both views share a list/grid preference. Open a plugin name for information,
then **Plugin report** for compatibility, conflicts, maintenance and alternatives. Installed entries also have a report
under **More actions**. Desktop remembers the view, filters, source and sort order in the current profile.
**Export…** and **Import…** on the Installed tab save the configured plugins as a plugin set (specs and enabled state
only, no settings or secrets) and install a set on another machine after you confirm.

It brings together the best parts of
[lay-wang/opencode-plugin-market](https://github.com/lay-wang/opencode-plugin-market) and
[meiyx7/opencode-plugin-hub](https://github.com/meiyx7/opencode-plugin-hub). Both are MIT-licensed; see
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## Safety model

- **Nothing runs without your confirmation.** Every install, version change, update and removal opens a confirm
  dialog that names the exact package and version first. Searching, reading details and checking for updates are
  read-only, and none of them installs or loads code.
- **No automatic updates.** "Check for updates" only reports. Each update is a separate action that you confirm,
  and "Update all" confirms the whole list once and then applies the updates one at a time.
- **Exact pins stay exact.** A new install is added as `name@<exact version>`. Updating an exact pin moves it to
  another exact version. Entries without a pin are updated through the server's own update route.
- **Local references are respected.** A local plugin (a `file://` URL or a path) is never rewritten. Removing one
  removes only its config entry, never its directory.
- **Official mechanisms only.** The manager uses `opencode plugin add|remove`, the server's `/api/plugin`,
  `/api/plugin/check` and `/api/plugin/update` routes, and the documented `-<id>` disable directive in your config.
  Config edits change a single JSONC node, keep comments and formatting, are atomic, and are refused if the file
  changed since it was read.
- **Honest status.** Each change reports three stages: the command, the config and the runtime. If the server has
  not confirmed a change, the runtime stage shows "unconfirmed", never success. A failed version change offers
  Revert.
- **It protects itself.** The manager will not remove or disable itself.

## Install

The manager is a V2 plugin with a server part (`src/server.ts`, which only claims the `extension-manager` id) and a
prebuilt Desktop GUI (`dist/gui-experimental.cjs`). It is published as
`@pixelqubed/opencode-extension-manager`; release candidates are pre-releases and are never installed by `latest`.
Step-by-step instructions for every route, upgrades, rollback and removal are in the
[installation guide](docs/install.md).

### From npm

```powershell
opencode plugin add @pixelqubed/opencode-extension-manager@0.2.0-rc.2
```

Restart OpenCode Desktop afterwards. The manager adds itself to the global config pinned to that exact version.

### From a release tarball (standalone)

Each release ships `pixelqubed-opencode-extension-manager-<version>.tgz` with a `.sha256` file. Check the hash, then
install it into its own folder with the peers OpenCode provides. With the source checked out:

```powershell
node scripts/install-local.mjs .\pixelqubed-opencode-extension-manager-0.2.0-rc.2.tgz
```

The script prints a `file:///…` URL. Add it to `plugins` in the global `opencode.json` and restart Desktop. Each build
gets its own folder, so an earlier one stays available for rollback. The [installation guide](docs/install.md) gives
the same steps without the script.

### From a checkout

Add the repository folder to `plugins` (`"file:///C:/path/to/opencode-extension-manager"`) and restart Desktop. The
bundle is tracked in Git, so no build is needed.

### Options

| Option | Default | Meaning |
| --- | --- | --- |
| `registry` | `https://registry.npmjs.org` | Public HTTPS npm registry used for search, details and READMEs. Private, loopback and plain HTTP registries are not supported. |
| `catalogueHours` | `6` | How long a catalogue or source answer is reused before it is read again (1–72). Refresh always reads again. |
| `icons` | `true` | Show plugin icons: the image a plugin declares in its own package, otherwise the GitHub avatar OpenDock shows for its owner (read again daily, so a changed avatar follows). Off shows category glyphs only and makes no image requests. |
| `idleUpdates` | `true` | Let plugins whose "Update when idle" switch is on update while no session runs. Off pauses every such update. |

Edit them in **Plugin manager → ⋯ → Settings…** on the manager's own row. Changes apply at once, without a restart.

### Other plugins' settings

**⋯ → Settings…** on any plugin shows where that plugin keeps its settings and offers a form when this is known:
OpenCode's inline options, a settings file of its own (global or per project), environment variables, or controls in
the plugin's own interface. Descriptions come from the package itself or from descriptors verified against specific
plugin versions (currently DCP 3.2.2, Token Usage 0.5.21–0.5.23 and Antigravity ACP 0.2.2). Saves keep comments,
unknown settings and secrets, and the dialog says when a restart is needed. A value that another file read later
(the `OPENCODE_CONFIG_DIR` folder or a project's) sets again is marked as overridden rather than shown as in effect.
See [plugin configuration](docs/configuration.md).

### Turning the manager off or removing it

Open **⋯ → Turn off or remove…** on the manager's own row. Each choice names what stops working and the way back:

| Choice | Way back |
| --- | --- |
| Hide the Desktop page | Settings › Extensions › Plugins: switch `extension-manager` back on. |
| Turn off the whole plugin (writes `"-extension-manager"` to the global config) | Delete that line from the global `opencode.json` (Settings › Extensions › Plugins › Manage in opencode.json) and save. |
| Uninstall | `opencode plugin add <spec>`; for a local directory, add its `file:///…` line back to `plugins`. |

## Catalogue sources

| Source | Used for | Notes |
| --- | --- | --- |
| OpenDock MCP (`https://www.opendock.net/api/mcp`) | Default search, categories, health, compatibility | Uses the documented `search_plugins`, `get_plugin` and `list_categories` tools. The obsolete `plugins-index.json` endpoint is not used. |
| npm registry | npm search, versions, manifests, READMEs | Compatibility comes from each package's manifest: a dependency on `@opencode/plugin` means V2, `@opencode-ai/plugin` means V1, and a `./gui-experimental` export means it has a Desktop GUI. |

Caching:

- Answers are cached in memory and in `<XDG_CACHE_HOME or ~/.cache>/opencode/extension-manager/catalogue.json`, and
  served fresh for 6 hours.
- If a refresh fails, a cached answer up to 7 days old is shown, marked stale, with the reason.
- If OpenDock cannot be reached and nothing is cached, npm search answers instead, marked as a fallback.
- The provenance line under the results shows which of these applies.

## Intelligence and catalogue security

Reports distinguish package declarations from runtime observations, identify possible overlap without asserting a conflict, and show the evidence and limitations behind maintenance and alternative rankings. See [Intelligence](docs/intelligence.md).

Remote metadata requests refuse redirects and private or reserved network destinations and pin validated DNS answers. Explicitly authorised loopback manifest catalogues remain available. README Markdown is rendered without HTML, images or automatic requests. See [Plugin sources](docs/sources.md) for the exact boundary and limitations.

## Localisation

The interface uses English by default. A partial Simplified Chinese catalogue (`zh`) is included, and missing
keys fall back to English. To add a language, add a catalogue to `src/i18n.ts` and rebuild.

## Release roadmap

See the [release roadmap](docs/release-roadmap.md) for milestone scope and acceptance status.

## Development

```powershell
npm install
```

```powershell
bun run check
```

`check` runs `tsc --noEmit`, `bun test` (unit tests with a mock OpenDock MCP server, a fake CLI and a fake runtime
on real temporary configs) and `vite build`, which writes `dist/gui-experimental.cjs`. Commit the rebuilt bundle
together with any GUI change.

[docs/architecture.md](docs/architecture.md) describes the design. [docs/qualification.md](docs/qualification.md)
records the checks run against real, isolated OpenCode 2.4.4 and 2.4.5 servers and Desktops.

## Screenshots

| Installed plugins | Plugin settings |
| --- | --- |
| ![Installed plugins in the grid view](docs/screenshots/installed.jpg) | ![The manager's own settings, generated from its declared options schema](docs/screenshots/settings.jpg) |
| **Discover** | **Light theme** |
| ![Discover tab with OpenDock results](docs/screenshots/discover.jpg) | ![Installed plugins in the light theme](docs/screenshots/installed-light.jpg) |

## Platforms

| Platform | OpenCode | Status |
| --- | --- | --- |
| Windows 11 Pro 10.0.26200, x64 | Desktop and CLI 2.4.5 | Qualified (M4, M5) |
| Windows 11 Pro 10.0.26200, x64 | Desktop and CLI 2.4.4 | Qualified (M1–M3); not re-run for 0.2.0-rc.1 |
| macOS, Linux | any | Not tested. The code has no Windows-only paths, but nothing has been run there. |
| OpenCode 2.4.6 or later, or V1 (1.x) | — | Not tested; V1 is not supported. |

## Known limitations

- Messages produced in the main process (mutation results, catalogue errors) are English only. The page's own
  labels are localised.
- The server loads its plugin list lazily. Right after Desktop starts, statuses can read "unknown" until the first
  list arrives. Use the refresh button to update them.
- A fresh npm install takes the server about 40–50 s to load. The manager waits up to 150 s before reporting the
  runtime stage as unconfirmed.
- Enable and disable need the plugin's runtime id. The manager records each id while the plugin is loaded. If a
  plugin has never loaded in the current configuration, its switch stays disabled with an explanation.
- Tested on Windows only (see Platforms). The Desktop GUI plugin API is experimental, so a newer OpenCode may change
  it.
- Rollback history keeps hidden values masked. Restoring an earlier value keeps each secret that is still in the file
  at the same place; a secret that was removed or moved since must be typed again.
- `OPENCODE_CONFIG_DIR` set for the server but not for Desktop: the plugin list is then edited in the default folder,
  which the server does not read (covered by unit tests only).
- Installing from Git accepts GitHub and GitLab only, and is qualified with a public GitHub repository pinned to a
  commit. Private repositories depend on your Git credentials and are not tested.
- Screen-reader speech has not been tested.

## Licence

MIT. See [LICENSE](LICENSE) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
