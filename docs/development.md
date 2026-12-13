# Development

The manager is a V2 plugin with a server part (`src/server.ts`, which only claims the `extension-manager` id), a
prebuilt Desktop GUI (`dist/gui-experimental.cjs`) and a native terminal entry (`src/tui/index.tsx`). It is published as `@pixelqubed/opencode-extension-manager`.

```powershell
npm install
```

```powershell
bun run check
```

`check` runs `tsc --noEmit`, `bun test` (unit tests with OpenDock public API fixtures, a fake CLI and a fake runtime
on real temporary configs) and `vite build`, which writes `dist/gui-experimental.cjs`. Commit the rebuilt bundle
together with any GUI change.

The TUI reads the current location through `ctx.client.plugin.list` and refreshes on `plugin.updated`.
The native `plugins.list` command owns TUI state and toggles. Discover reuses the OpenDock parser,
compatibility rules and guarded fetch. Results live in memory while the page is open. Setting
`NPM_CONFIG_OFFLINE=true` disables discovery. Tests use fixture responses.

The Desktop page lives in `src/gui`: `page.tsx` (the tabs), `installed.tsx` and `discover.tsx` (the two lists),
`card.tsx` (what a card shows), `detail.tsx` and `morph.ts` (the details dialog and its animation) and `styles.ts`.
The main-process side is in `src/main` and the shared logic in `src/core`. [Architecture](architecture.md)
describes the design, [qualification](qualification.md) records the checks run against real, isolated
OpenCode 2.4.4 and 2.4.5 servers and Desktops, and the [release roadmap](release-roadmap.md) and
[changelog](../CHANGELOG.md) record what each version changed.

`scripts/pack.mjs` builds `pixelqubed-opencode-extension-manager-<version>.tgz` with a `.sha256` file. Publishing is
described in [release](release.md).

README and user documentation follow the
[PixelQubed README guide](https://github.com/PixelQubed/.github/blob/main/branding/README-GUIDE.md).
