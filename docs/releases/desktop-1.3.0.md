# Desktop and terminal qualification for @pixelqubed/opencode-extension-manager 1.3.0

## Windows Desktop 2.5.1

All four packed candidates ran together in a disposable, signed-out profile on 13 December 2026.
Configurator 1.1.0, Status Bar 1.2.0, Wide Mode 1.2.0 and Extension Manager 1.3.0 activated.
Plugin manager listed all four candidate versions. Disabling Status Bar unloaded its service and settings page. Enabling it restored both without a restart.

The Desktop bundle matched the previous stable release byte for byte. Only `package-lock.json`, `package.json`
changed in the Desktop and companion input set. The [previous Desktop checks](desktop-1.2.0.md)
remain applicable to unchanged controls and companion contracts.

PixelQubed authorised this release subject to successful preview and verification.
This record combines the earlier maintainer review with automated checks of the new packages.

## Terminal and service checks

The Extensions menu showed the installed inventory, search, details, offline Discover and the native plugin controls. The active session survived opening and closing the menu.
Combined Windows terminal runs used OpenCode 2.5.1 and 2.4.5 in opposite plugin orders with synthetic readings.
Fresh installation and upgrade from 1.2.0 passed on OpenCode services 2.4.4 and 2.5.1.

## Local qualification inputs

- Source `f0bd6f38f2039fd8b5ae9ba4fc0e86a34446aa36`
- Desktop and companion inputs (SHA-256) `31ac489a2b933eeefdc480fa83700770d185bd6a1843ed9aba96e5845f9f4c88`
- Local archive (SHA-256) `929cabe69769196b99b49b8b09d0c1c5c9300cb27c04653de9059f51dd7f58bb`

The protected workflow builds, verifies and attests the release archive at the merge commit.
