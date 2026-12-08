# Installation, upgrade, rollback and removal

The package is `@pixelqubed/opencode-extension-manager`. It needs OpenCode V2 Desktop 2.4.4 or later (qualified on
2.4.5, Windows). The runtime id is always `extension-manager`, whichever route installed it.

Every route ends with one entry in the `plugins` list of the global `opencode.json`, in `$OPENCODE_CONFIG_DIR` when
that is set, otherwise `%USERPROFILE%\.config\opencode` (or `$XDG_CONFIG_HOME/opencode`). Restart OpenCode Desktop
after any change to that entry. The background server reloads plugins by itself; the Desktop part loads on restart.

## Install

The examples below use 1.1.2, the version in this source tree, which npm and the releases page can lag behind. Check
what is published, and use that number:

```powershell
npm view @pixelqubed/opencode-extension-manager version
```

### A. From npm

```powershell
opencode plugin add @pixelqubed/opencode-extension-manager@1.1.2
```

The CLI installs the package and writes the pinned entry. Naming the exact version keeps the entry pinned, so the
manager only changes when you change it (or when you switch on "Update when idle" for it).

### B. From a release tarball (standalone, no npm registry access needed for the manager itself)

Each release has `pixelqubed-opencode-extension-manager-<version>.tgz` and a `.sha256` beside it, built by
`scripts/pack.mjs`.

1. Check the hash. The two values must match:

   ```powershell
   (Get-FileHash .\pixelqubed-opencode-extension-manager-1.1.2.tgz -Algorithm SHA256).Hash.ToLower()
   ```

   ```powershell
   Get-Content .\pixelqubed-opencode-extension-manager-1.1.2.tgz.sha256
   ```

2. Install it into a folder of its own. With the source checked out, one command does this and never overwrites an
   existing folder:

   ```powershell
   node scripts/install-local.mjs .\pixelqubed-opencode-extension-manager-1.1.2.tgz
   ```

   Without the source, do the same by hand: create a folder such as
   `%LOCALAPPDATA%\opencode-extension-manager\1.1.2`, copy the tarball into it, add a `package.json` containing
   `{ "private": true, "dependencies": { "@pixelqubed/opencode-extension-manager": "file:./pixelqubed-opencode-extension-manager-1.1.2.tgz" } }`,
   and run `npm install --ignore-scripts --no-audit --no-fund --omit=dev` in it. This installs the plugin and its one
   dependency, `jsonc-parser`. OpenCode supplies `@opencode/plugin` and `effect` itself, so they are declared as
   optional peers and are not installed beside the plugin. No install scripts run.

3. Add the folder's plugin directory to `plugins`, as a `file:` URL, for example
   `"file:///C:/Users/<you>/AppData/Local/opencode-extension-manager/1.1.2/node_modules/@pixelqubed/opencode-extension-manager"`.
   The script prints this URL. Restart Desktop.

### C. From a checkout

Add the repository folder to `plugins` in the global `opencode.json` and restart Desktop:

```json
{ "plugins": ["file:///C:/path/to/opencode-extension-manager"] }
```

The GUI bundle is tracked in Git, so no build is needed.

## Check that it works

**Settings → Plugin manager** opens, and the manager's own row reads **Active** with the **This manager** tag. The
server lists the id `extension-manager` as active.

## Upgrade

- **npm.** Run `opencode plugin add @pixelqubed/opencode-extension-manager@<new version>` after removing the old
  entry, or edit the version in the entry, then restart Desktop.
- **Standalone.** Install the new tarball into a new folder (step B), replace the one `plugins` line with the new
  URL, and restart Desktop. Keep the old folder until you are satisfied: it is the rollback.
- **From 0.1.0.** Version 0.1.0 was unscoped (`opencode-extension-manager`, never published to npm). Replace its
  `plugins` line with the 1.1.2 entry. Settings kept by Desktop (view, filters, sources, history and the
  "Update when idle" switches) carry over, because the runtime id is unchanged.
- **From 0.2.0-rc.1 or 0.2.0-rc.2.** Replace the version in the entry. The page's layout default is now the grid, but a
  layout you chose earlier is kept.
- **The manager can update itself.** Its own card offers the update like any other. An exact pin is changed to the new
  exact version in the config; restart Desktop afterwards to load it.

## Roll back

Put the previous `plugins` line back (the previous version, or the previous folder's URL) and restart Desktop.
Desktop settings written by a newer version are read by the older one; anything it does not know falls back to
its default. Rollback between 0.1.0 and 0.2.0-rc.1 was qualified, and so was updating the manager from 0.2.0-rc.1 to 0.2.0-rc.2 from its own card; see [qualification](qualification.md).

## Remove

- **In the app.** On the manager's own row, **⋯ → Turn off or remove…** offers hiding the page, turning the plugin
  off, or uninstalling. Each choice names what stops working and the way back before it runs.
- **By hand.** Delete the manager's line from `plugins` and restart Desktop.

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
