![OpenCode Extension Manager: find, install and configure plugins. Nothing changes until you confirm.](https://raw.githubusercontent.com/PixelQubed/.github/main/branding/assets/opencode-extension-manager/banner.svg)

[![npm](https://img.shields.io/npm/v/@pixelqubed/opencode-extension-manager?style=flat-square&label=npm&color=8E7CF0)](https://www.npmjs.com/package/@pixelqubed/opencode-extension-manager)
![OpenCode Desktop 2.4.4 or later](https://img.shields.io/badge/OpenCode%20Desktop-2.4.4%2B-3B3350?style=flat-square)
[![Licence: MIT](https://img.shields.io/badge/licence-MIT-3B3350?style=flat-square)](https://github.com/PixelQubed/opencode-extension-manager/blob/main/LICENSE)
[![Buy me a brew](https://img.shields.io/badge/Buy%20me%20a%20brew-FF5E5B?style=flat-square&logo=ko-fi&logoColor=white)](https://ko-fi.com/pixelqubed)

A plugin manager for **OpenCode V2 Desktop** (2.4.4 or later; qualified on 2.4.5). It adds a **Plugin manager** page to
Settings where you find, install, update and configure plugins, and where nothing changes until you confirm it.

- **Discover** plugins by searching the full OpenDock catalogue locally, npm or your own sources, including pinned Git repositories.
- **Check first:** per-version compatibility, the README, and reports on conflicts, maintenance and alternatives.
- **Install, update, remove, enable and disable**, each confirmed with the exact package and version.
- **See what is really running:** each plugin's status and its configured, installed and loaded versions.
- **Configure and move:** edit settings the manager recognises, and export your plugin set to another machine.

![The Discover tab: search, category filters and plugin cards showing compatibility, health, downloads and stars](https://raw.githubusercontent.com/PixelQubed/opencode-extension-manager/main/docs/screenshots/discover-hero.jpg)

## Install

```powershell
opencode plugin add @pixelqubed/opencode-extension-manager
```

Restart OpenCode Desktop, then open **Settings → Plugin manager**. To pin a version, install from a tarball or checkout,
upgrade or remove it, see [Installation](https://github.com/PixelQubed/opencode-extension-manager/blob/main/docs/install.md).

## Compatibility and limits

- **Plugins you install run with OpenCode's permissions.** The manager cannot make them safe, and its reports do not
  establish that a package is safe. Read what you install.
- **Updates are opt-in.** A plugin updates by itself only if you switch on "Update when idle" for it.
- **Tested on Windows only**, with 2.4.4 and 2.4.5; the 1.x interface was checked by hand rather than fully
  re-qualified. macOS, Linux and 2.4.6 or later are untested. OpenCode V1 is not supported.
- **The Desktop plugin API is experimental**, so a newer OpenCode may change it.
- **Discover** sends npm searches to the registry, including fallback searches if OpenDock is unavailable.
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
