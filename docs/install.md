# Installation, upgrade, rollback and removal

The package `@pixelqubed/opencode-extension-manager` includes the Desktop and TUI plugins. Native terminal
support starts with 1.3.0. The runtime ID is `extension-manager`. On Windows, the terminal was tested
on OpenCode 2.4.4, 2.4.5 and 2.5.1. Desktop requires 2.4.4 or later. You can use either interface independently.

Keep one entry in the `plugins` list of the global `opencode.json` or `opencode.jsonc`. Look in
`$OPENCODE_CONFIG_DIR` if set, otherwise `~/.config/opencode` (`%USERPROFILE%\.config\opencode` on
Windows, or `$XDG_CONFIG_HOME/opencode`). Restart the client you use after changing the entry.

## Install

### A. From npm

```powershell
opencode plugin add @pixelqubed/opencode-extension-manager
```

To pin a release, check `npm view @pixelqubed/opencode-extension-manager version` and append
`@<version>` to the package name. Replace an older pin if you want to use the terminal menu.

### B. From an npm tarball

In a new folder, fetch the current release and install it locally. To use a specific version, set
`$version` to that version instead. npm checks the download against the registry integrity value.

```powershell
$version = (npm view @pixelqubed/opencode-extension-manager version).Trim()
$archive = npm pack "@pixelqubed/opencode-extension-manager@$version" --ignore-scripts --silent
if ($LASTEXITCODE -ne 0) { throw "Package download failed" }
npm install --prefix . --ignore-scripts --no-audit --no-fund --omit=dev "./$archive"
```

Add the installed package directory to `plugins` as a `file:` URL. For example, if you ran these
commands in `C:\OpenCodePlugins\extension-manager`, use
`"file:///C:/OpenCodePlugins/extension-manager/node_modules/@pixelqubed/opencode-extension-manager"`.

If you have the source checkout, you can also use `node scripts/install-local.mjs <path-to-tarball>`.
The script prints the URL and leaves existing installations intact.

### C. From a checkout

Add the repository folder to `plugins` in the global `opencode.json` and restart OpenCode:

```json
{ "plugins": ["file:///C:/path/to/opencode-extension-manager"] }
```

The GUI bundle is tracked in Git, so no build is needed.

## Check that it works

In the terminal, run `/extensions`. Look for **Installed** and **Discover**. Press N to check which
plugins are active in this client. See [Getting started](getting-started.md) for the read-only browser.

On Desktop, open **Settings → Plugin manager**. The manager’s own row reads **Active** with the **This manager** tag. The
server lists the id `extension-manager` as active.

## Upgrade

- **npm.** Run `opencode plugin add @pixelqubed/opencode-extension-manager@<new version>` after removing the old
  entry, or edit the version in the entry, then restart OpenCode.
- **Standalone.** Install the new tarball into a new folder (step B), replace the one `plugins` line with the new
  URL, and restart OpenCode. Keep the old folder until you are satisfied: it is the rollback.
- **From 0.1.0.** Version 0.1.0 was unscoped (`opencode-extension-manager`, never published to npm). Replace its
  `plugins` line with the scoped npm entry. Settings kept by Desktop (view, filters, sources, history and the
  "Update when idle" switches) carry over, because the runtime id is unchanged.
- **From 0.2.0-rc.1 or 0.2.0-rc.2.** Replace the version in the entry. The page's layout default is now the grid, but a
  layout you chose earlier is kept.
- **The manager can update itself.** Its own card offers the update like any other. An exact pin is changed to the new
  exact version in the config; restart Desktop afterwards to load it.

## Roll back

Put the previous `plugins` line back (the previous version, or the previous folder's URL) and restart OpenCode.
Desktop settings written by a newer version are read by the older one; anything it does not know falls back to
its default. Rollback between 0.1.0 and 0.2.0-rc.1 was qualified, and so was updating the manager from 0.2.0-rc.1 to 0.2.0-rc.2 from its own card; see [qualification](qualification.md).

## Remove

- **In the app.** On the manager's own row, **⋯ → Turn off or remove…** offers hiding the page, turning the plugin
  off, or uninstalling. Each choice names what stops working and the way back before it runs.
- **By hand.** Delete the manager's line from `plugins` and restart OpenCode.

| Choice | Way back |
| --- | --- |
| Hide the Desktop page | Settings › Extensions › Plugins: switch `extension-manager` back on. |
| Turn off the whole plugin (writes `"-extension-manager"` to the global config) | Delete that line from the global `opencode.json` (Settings › Extensions › Plugins › Manage in opencode.json) and save. |
| Uninstall | `opencode plugin add <spec>`; for a local directory, add its `file:///…` line back to `plugins`. |

Removing the entry does not delete:

- a standalone folder (delete `%LOCALAPPDATA%\opencode-extension-manager\<folder>` yourself);
- the catalogue, icon and schema cache in `<XDG_CACHE_HOME or ~/.cache>/opencode/extension-manager`;
- the manager's Desktop storage (view, sources, history), which Desktop keeps per plugin id and which a reinstall
  picks up again.

Settings files the manager edited for other plugins (for example DCP's `dcp.jsonc`) belong to those plugins and stay.
