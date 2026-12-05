# Plugin configuration

Plugins keep their settings in different places. Some read OpenCode's inline `options`. Some read a JSON or JSONC
file of their own. Some take environment variables, keep settings in their own interface, or have none at all.
**Plugin manager → ⋯ → Settings…** shows what is known about a plugin and offers a form only where the source is
known.

## Where the manager learns a plugin's settings

In order of preference:

1. **The package's own descriptor:** `opencode.configuration` in the installed package's `package.json`. This is
   a proposed convention, described below. It applies to that package's own version.
2. **A bundled descriptor** shipped with the manager in `src/descriptors/`. Each one was verified against the
   plugin's installed code and its documentation, and it applies only within its verified npm range. Outside that
   range, the dialog says the descriptor is not verified for the installed version, and the form is not offered.
3. **A native options schema:** `opencode.options` in the package (inline, or a package file). The manager's own
   options use this route.
4. Otherwise the dialog says the manager does not know where the plugin keeps its settings. The inline options
   JSON is still shown under Advanced, because OpenCode passes it to every plugin.

A descriptor that states the plugin has no settings (`none`) shows that message instead of an empty editor.

## Bundled descriptors (verified 5 December 2026)

| Plugin | Versions | Settings | Evidence |
| --- | --- | --- | --- |
| `@tarquinen/opencode-dcp` | 3.2.2 | `dcp.jsonc` or `dcp.json`, global and project scope, read when the server loads the plugin | `lib/config.ts` and README of the installed 3.2.2 package; `dcp.schema.json` at tag `v3.2.2` (SHA-256 `8f6c7261…53cf27`, byte-identical to `master`) |
| `@chenlongapps/opencode-token-usage` | 0.5.21–0.5.23 | None: no options, file or environment variables | Installed 0.5.22 source and README |
| `opencode-antigravity-acp` | 0.2.2 | No file or inline options; `AGY_BIN`, `ANTIGRAVITY_ACP_AUTH_METHOD` and `GEMINI_API_KEY` (secret) in the server's environment; approval modes and Code Mode/Pure ACP in the plugin's own popover | Source and README of 0.2.2 |

DCP specifics that the descriptor encodes:

- **Layers.** DCP reads the global folder, then `$OPENCODE_CONFIG_DIR`, then the nearest `.opencode` folder at or
  above the project. Each layer deep-merges over the previous one, and protected-tool lists are added to DCP's
  built-in lists. The manager edits the global and project layers. It does not edit an `OPENCODE_CONFIG_DIR` layer.
  If that variable is set, a value there can override what the form shows.
- **Overrides.** DCP's code requires `turnProtection.turns` and `strategies.purgeErrors.turns` to be at least 1,
  which its published schema does not say. Two protected-tool descriptions name the built-in lists.
  `showUpdateToasts` is still accepted but unused: it is shown only when a file sets it.
- **Restart.** A change takes effect only after the server restarts (observed: no effect after 30 s without a
  restart; DCP re-read the file within 1 s of `opencode service restart`).

## Editing

- **Form.** Switches, dropdowns, number fields with their limits, text fields (secret fields masked), editable lists,
  name/value maps and nested groups come from the schema. Each field shows its description and its default, or the
  value it inherits from the global file when the project scope is edited. Undeclared keys are kept and flagged, not
  removed. JSON is under Advanced only.
- **Minimal edits.** A save changes only the values that differ, in place. Comments, trailing commas, indentation,
  line endings, unknown properties and secret values the form did not change are preserved. A new key is added
  below the last property, including below its trailing comment. The result is re-parsed before an atomic write.
- **Refusals.** A save is refused if the file changed since the dialog read it, if the file does not parse, if the
  schema could not be verified, or if a value breaks a rule the plugin enforces.
- **Scopes.** The global file sits in OpenCode's config folder. Project files sit in the `.opencode` folder of a
  project the server reports; `nearest` follows the plugin's upward search. A file is created only by saving, with
  the descriptor's `initial` content (for DCP, its `$schema`).
- **When changes apply.** The descriptor's `applies` value and note are shown above the form. A plugin that applies
  changes on restart is marked "Restart pending" after a save, and the page offers Restart when idle. Restarting
  the server stays opt-in, as for other restarts. The mark clears once the server has reconnected after the save.
- **Rollback.** The last ten earlier values of each file and scope are kept. Restoring one is an ordinary save, with
  the same minimal edit and refusals.

## Descriptor format (format 1)

A descriptor is JSON data. The manager reads it and never runs it.

```jsonc
{
  "format": 1,
  "package": "@scope/name",           // bundled only; a package's own descriptor uses its own name
  "versions": "3.2.2",                // bundled only: the verified npm range
  "verified": { "version": "3.2.2", "on": "2026-12-05", "evidence": ["…"] },
  "documentation": "https://…",
  "targets": [
    {
      "kind": "file",                 // or "options" for OpenCode's inline options
      "id": "dcp",                    // lower case, up to 32 characters
      "label": "DCP settings",
      "description": "…",
      "names": ["dcp.jsonc", "dcp.json"],   // bare names, looked up in this order
      "global": true,
      "project": "nearest",          // "", "nearest" or "own"
      "merge": "deep",               // or "replace"
      "schema": { "inline": { } } ,  // or { "file": "schema.json" } or { "url": "https://…", "sha256": "…" }
      "overrides": { "/turnProtection/turns": { "minimum": 1 } },
      "applies": "restart",          // "live", "reload" or "restart", as observed
      "appliesNote": "…",
      "initial": { "$schema": "https://…" }
    }
  ],
  "environment": [ { "name": "GEMINI_API_KEY", "description": "…", "secret": true, "values": [], "read": "…" } ],
  "controls": "Settings kept in the plugin's own interface",
  "none": "Why there is nothing to configure (required when targets is empty)"
}
```

### Security limits

- **Files.** File names are bare names matching `[A-Za-z0-9][A-Za-z0-9._-]{0,63}.json(c)`. They cannot be paths. The
  manager supplies the only folders a name is looked up in: the global config folder, and `.opencode` folders of
  projects the server reports. A descriptor cannot point anywhere else on disk.
- **Schemas.** A `file` schema must stay inside the package. A `url` schema is allowed only in bundled descriptors,
  only over HTTPS, without credentials or a port, and only on `raw.githubusercontent.com`, `cdn.jsdelivr.net`,
  `json.schemastore.org` or `unpkg.com`. It must carry the SHA-256 of the exact bytes. Schemas are fetched without
  redirects, with a 15 s timeout and a 512 KiB limit. A mismatching hash is refused. Verified copies are cached by
  hash.
- **Overrides.** Overrides may set only `title`, `description`, `default`, `enum`, limits, `pattern`, `format`,
  `writeOnly`, `deprecated`, `type` and `items`. They refine one schema node each and cannot change which files are
  read.
- **Environment variables.** These are described only. The manager never reads or writes them.
- **Validation.** Another format, a missing required field, an invalid value, or a remote schema in a package's own
  descriptor makes the whole descriptor invalid, and the dialog says why. Unrecognised fields are ignored.

### Adding support for a plugin

1. Read the installed version's code to find what it actually reads: file names and folders, merge order, when it
   reads them, and the rules it enforces. Do not rely on the README alone, and do not assume inline `options`.
2. Write `src/descriptors/<name>.json` with the verified range and evidence, and add it to
   `src/descriptors/index.ts`. Prefer the plugin's published schema pinned by hash. Use `overrides` only for rules
   the code enforces.
3. Add a test to `test/descriptor.test.ts`. Then qualify a save, the restart behaviour and a rollback in the isolated
   profile (see [qualification](qualification.md)).

A plugin author can instead publish the same object under `opencode.configuration` in `package.json`, using
`inline` or `file` schemas. No bespoke interface code is needed either way.
