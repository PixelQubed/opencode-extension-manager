# Desktop and terminal qualification for @pixelqubed/opencode-extension-manager 1.3.1

## Windows Desktop 2.5.1

All four packed candidates ran together in a disposable, signed-out profile on 13 December 2026.
Configurator 1.1.1, Status Bar 1.2.1, Wide Mode 1.2.1 and Extension Manager 1.3.1 activated.
Plugin manager listed all four package versions as active. Disabling and re-enabling Status Bar unloaded and restored its server and settings page without a restart.

Only `package.json` changed in the Desktop and companion input set. The new description and search
keyword identify terminal support. Comparing the candidate with the published 1.3.0 archive
showed identical file lists and 74 byte-identical files, including every
runtime file. Only the README, changelog and package metadata differed.

PixelQubed authorised the documentation release. These automated checks supplement the
[previous native qualification](desktop-1.3.0.md) for unchanged Desktop and terminal behaviour.

## Terminal and service checks

The new screenshot comes from an isolated OpenCode 2.5.1 terminal on Windows using the published
plugins with demonstration data. The previous terminal checks apply to these identical runtime files.

Fresh installation and upgrade from 1.3.0 passed on OpenCode services 2.4.4 and 2.5.1.

## Local qualification inputs

- Tested source `a9ff168236d7c7cc83331202ae2f3664c3b92d43`
- Identical tree on main `0f2c3063792c52db1ae9f1ee10e953ea1a0b2a3b`
- Desktop and companion inputs (SHA-256) `21d1afe3849dee4510829c63331c2675648e3f1ef8b1edf00745ad01337357fa`
- Local archive (SHA-256) `c5f93ffa670c6c74f7a9f512665db90f40c5a430b388b9cab7b83e08b4e54be0`

The protected workflow builds, verifies and attests the release archive at the merge commit.
