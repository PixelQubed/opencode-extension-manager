# Changelog

All notable changes. Versions follow semantic versioning; 0.x releases may change behaviour between minor versions,
because the OpenCode Desktop GUI plugin API is experimental.

## 0.2.0-rc.1 (release candidate, unpublished)

First public candidate. Renamed to `@pixelqubed/opencode-extension-manager`, because the unscoped name belongs to
another package; the runtime id stays `extension-manager`.

### Added

- **Lifecycle.** Version policies (exact pin, unpinned, `@latest`, ranges) with a preview of the spec and the
  version OpenCode is expected to run; opt-in "Update when idle" per plugin; restart when idle, with an opt-in
  server restart; installed, loaded and configured versions shown apart.
- **Sources.** OpenDock, npm, manifest catalogues and GitHub or GitLab repositories, with provenance, caching,
  stale fallbacks and source management. Plugins install from Git pinned to a commit.
- **Intelligence.** Compatibility and conflict reports, maintenance assessments and ranked alternatives, each with
  its evidence and limitations.
- **Interface.** A Plugin manager page in the style of Settings › Extensions: list and grid views, status filters,
  search, sorting, plugin icons declared by packages, safe README rendering, light and dark themes and keyboard
  operation.
- **Options and settings.** A schema-generated form for a plugin's inline options, and descriptor-based settings for
  plugins that keep their own files (bundled, verified descriptors for DCP 3.2.2, Token Usage 0.5.21–0.5.23 and
  Antigravity ACP 0.2.2). Global, `OPENCODE_CONFIG_DIR` and project scopes; values a later file overrides are marked;
  minimal JSONC edits keep comments and unknown keys; secrets stay masked in the window and the rollback history.
- **Self-management.** Turn off or remove the manager, with the way back stated first.

### Security

- Remote requests refuse redirects and private or reserved addresses and pin validated DNS answers.
- Secrets inherited by a project scope, and lists of secrets, are masked (found and fixed during M4
  qualification; no stored history held unmasked values).
- Only `jsonc-parser` (MIT) is bundled; no install scripts run.

## 0.1.0 (owner deployment, unpublished)

Initial extension manager: OpenDock and npm discovery, exact-version installs, updates, removal and enable or
disable with runtime status.
