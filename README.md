![OpenCode Extension Manager: find, install and configure plugins. Nothing changes until you confirm.](https://raw.githubusercontent.com/PixelQubed/.github/main/branding/assets/opencode-extension-manager/banner.svg)

[![npm](https://img.shields.io/npm/v/@pixelqubed/opencode-extension-manager?style=flat-square&label=npm&color=8E7CF0)](https://www.npmjs.com/package/@pixelqubed/opencode-extension-manager)
![OpenCode Desktop 2.4.4 or later](https://img.shields.io/badge/OpenCode%20Desktop-2.4.4%2B-3B3350?style=flat-square)
[![Licence: MIT](https://img.shields.io/badge/licence-MIT-3B3350?style=flat-square)](https://github.com/PixelQubed/opencode-extension-manager/blob/main/LICENSE)
[![Buy me a brew](https://img.shields.io/badge/Buy%20me%20a%20brew-FF5E5B?style=flat-square&logo=ko-fi&logoColor=white)](https://ko-fi.com/pixelqubed)

**Extension Manager brings plugin discovery to the OpenCode terminal.** Browse installed server
plugins and search OpenDock from `/extensions`. On **OpenCode Desktop 2.4.4 or later**, use
**Settings → Plugin manager** to install, update and configure plugins.

- **In the TUI**, filter the installed list and inspect server status and package entry points.
- **Browse Discover** on demand and filter the downloaded OpenDock catalogue locally.
- **On Desktop**, search npm and your own sources, including pinned Git repositories.
- **Check compatibility** by version and review the README, conflicts, maintenance and alternatives.
- **Confirm each change** to install, update, remove, enable or disable a plugin on Desktop.
- **Edit recognised settings** on Desktop and move your plugin set to another machine.

![The Discover tab: search, category filters and plugin cards showing compatibility, health, downloads and stars](https://raw.githubusercontent.com/PixelQubed/opencode-extension-manager/main/docs/screenshots/discover-hero.jpg)

![Extension Manager in the TUI filtered to Status Bar, with its server state and available plugin entry points](https://raw.githubusercontent.com/PixelQubed/opencode-extension-manager/main/docs/screenshots/terminal.png)

*OpenCode 2.5.1 on Windows. Active describes the connected server. Use `/plugins` to check the terminal.*

## Install

```powershell
opencode plugin add @pixelqubed/opencode-extension-manager
```

Restart OpenCode. Run `/extensions` in the TUI, press **Tab** to switch lists and **/** to filter.
Press Enter for details. This browser is read-only. Press **N** for OpenCode’s native plugin controls.

On Desktop, open **Settings → Plugin manager**.
See [Installation](https://github.com/PixelQubed/opencode-extension-manager/blob/main/docs/install.md) for other sources, upgrades and removal.

## Compatibility and limits

- **Plugins run with OpenCode’s permissions.** Review each package. Reports cannot guarantee safety.
- **Automatic updates** require “Update when idle” for each plugin.
- **Windows TUI and Desktop** were tested on OpenCode 2.4.4, 2.4.5 and 2.5.1. Linux checks cover builds and tests. Linux and macOS interfaces are unverified. V1 is unsupported.
- **The Desktop plugin API is experimental**, so a newer OpenCode may change it.
- **Desktop Discover** sends npm searches to the registry, including fallback searches if OpenDock is unavailable.
  If npm omits a README, the manager can request the exact package version from jsDelivr.
- **README images load from their own hosts**, which see your address.

Details: [compatibility and known limitations](https://github.com/PixelQubed/opencode-extension-manager/blob/main/docs/compatibility.md)
and [security](https://github.com/PixelQubed/opencode-extension-manager/blob/main/SECURITY.md), including how to report
a vulnerability.

## Documentation

- [Getting started](https://github.com/PixelQubed/opencode-extension-manager/blob/main/docs/getting-started.md): the page, everything it does, and screenshots.
- [Configuration](https://github.com/PixelQubed/opencode-extension-manager/blob/main/docs/configuration.md): the manager's options and other plugins' settings.
- [Plugin sources](https://github.com/PixelQubed/opencode-extension-manager/blob/main/docs/sources.md): OpenDock, npm, your own catalogues and Git.
- [Safety model](https://github.com/PixelQubed/opencode-extension-manager/blob/main/docs/safety.md) and [plugin reports](https://github.com/PixelQubed/opencode-extension-manager/blob/main/docs/intelligence.md): what is guaranteed, and what is not.
- [Wide pages](https://github.com/PixelQubed/opencode-extension-manager/blob/main/docs/wide-mode.md): working with Wide Mode and other layout plugins.
- [Development](https://github.com/PixelQubed/opencode-extension-manager/blob/main/docs/development.md): building, testing, architecture and releases.
- [Changelog](https://github.com/PixelQubed/opencode-extension-manager/blob/main/CHANGELOG.md): what changed in each version.

<!-- pixelqubed:more (generated from PixelQubed/.github branding/products.json; do not edit by hand) -->
![](https://raw.githubusercontent.com/PixelQubed/.github/main/branding/assets/opencode-extension-manager/divider.svg)

## More from PixelQubed

[![Wide Mode for OpenCode: use your whole screen width](https://raw.githubusercontent.com/PixelQubed/.github/main/branding/assets/opencode-wide-mode/card.svg)](https://github.com/PixelQubed/opencode-wide-mode)
[![Status Bar for OpenCode: allowances, context, branch](https://raw.githubusercontent.com/PixelQubed/.github/main/branding/assets/opencode-status-bar/card.svg)](https://github.com/PixelQubed/opencode-status-bar)
[![Configurator for OpenCode: every setting, with previews](https://raw.githubusercontent.com/PixelQubed/.github/main/branding/assets/opencode-configurator/card.svg)](https://github.com/PixelQubed/opencode-configurator)
<!-- /pixelqubed:more -->

## Support

If you've found this project useful and fancy buying me a brew, you can support my work on Ko-fi. Contributions are
always appreciated, but never expected. ☕

[Buy me a brew](https://ko-fi.com/pixelqubed)

## Licence

MIT, see [LICENSE](https://github.com/PixelQubed/opencode-extension-manager/blob/main/LICENSE). It brings together the
best parts of [lay-wang/opencode-plugin-market](https://github.com/lay-wang/opencode-plugin-market) and
[meiyx7/opencode-plugin-hub](https://github.com/meiyx7/opencode-plugin-hub), both MIT-licensed; see
[third-party notices](https://github.com/PixelQubed/opencode-extension-manager/blob/main/THIRD_PARTY_NOTICES.md).
