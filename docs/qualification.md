# Qualification

Qualification ran on 2026-12-04, on Windows 11 Pro (10.0.26200), with OpenCode Desktop and CLI 2.4.4. Every
step used an **isolated** configuration, service and Desktop profile under `.qualification/` (git-ignored). The
owner's live configuration (`~/.config/opencode`) and live service were not modified, and the live service's
process was confirmed running after each phase.

Test package: `@chenlongapps/opencode-token-usage`, versions 0.5.21, 0.5.22 and 0.5.23 (MIT, V2 with a Desktop GUI).

## Isolation recipe

OpenCode Desktop honours `OPENCODE_DESKTOP_TEST_ROOT`. It creates `data`, `config`, `cache`, `state`, `desktop`,
`session` and `documents` under that root, points the XDG variables at them and uses `desktop` as Electron's
`userData`. Two Windows details matter:

- On win32, Desktop removes `XDG_STATE_HOME`, so the service state file falls back to
  `<home>/.local/state/opencode/service.json`. Without a separate home, the isolated Desktop would find and use
  the live service. `USERPROFILE` and `HOME` must therefore point inside the root.
- Overriding `USERPROFILE` alone makes Electron exit with "Failed to get 'appData' path". `APPDATA` and
  `LOCALAPPDATA` must be overridden too.

```powershell
$Desktop = Join-Path $env:LOCALAPPDATA 'Programs\ai.opencode.desktop\OpenCode.exe'   # resolve before overriding
$Q = 'P:\Git\tools\opencode-extension-manager\.qualification'
$env:OPENCODE_DESKTOP_TEST_ROOT = $Q
$env:USERPROFILE = "$Q\home"; $env:HOME = "$Q\home"
$env:APPDATA = "$Q\home\AppData\Roaming"; $env:LOCALAPPDATA = "$Q\home\AppData\Local"
$env:XDG_CONFIG_HOME = "$Q\config"; $env:XDG_DATA_HOME = "$Q\data"; $env:XDG_CACHE_HOME = "$Q\cache"; $env:XDG_STATE_HOME = "$Q\state"
Start-Process $Desktop
```

The isolated Desktop started its own service from `.qualification\desktop\cli\2.4.4-x64\opencode-cli.exe`, on its
own port, with its own password. The harness read that password from the isolated `service.json` and never
printed it. To stop the instance, run `opencode-cli service stop` in the same environment, then end the
Desktop process, which stays in the tray after its window closes.

## Phase 1: headless, against the isolated server and CLI

`.qualification/harness.ts` drove the real `Manager`, `Cli`, `Runtime` and `Catalogue`. Results are in
`.qualification/results-*.json`.

| Step | Result | Time |
| --- | --- | --- |
| Manager loads as a local plugin (`extension-manager`, active, self) | PASS | 82 ms |
| Self-protection: remove and disable refused | PASS | 6 ms |
| OpenDock search (V2, "token"): 324 results | PASS | 558 ms |
| npm search with compatibility enrichment: 16 results | PASS | 2.9 s |
| Details: per-version verdicts, health ok | PASS | 65 ms |
| OpenDock unreachable falls back to npm, marked fallback, with reason | PASS | 1.2 s |
| Install 0.5.21 (pinned, active; CLI, config and runtime succeeded) | PASS | 951 ms (cached) |
| Installing the same package again is refused | PASS | 2 ms |
| Update check is read-only and reports 0.5.23 | PASS | 256 ms |
| Exact pin 0.5.21 → 0.5.23 by config edit, stays pinned, runtime confirmed | PASS | 971 ms |
| Change version to 0.5.22 | PASS | 764 ms |
| Disable by id (`-opencode-token-usage` appended, unloaded) | PASS | 768 ms |
| Enable by id (directive removed, active) | PASS | 765 ms |
| Unpinned spec already current: update is a no-op reported as ok | PASS | 2.1 s |
| Remove the registry package with the CLI | PASS | 872 ms |
| Local reference: added, then removed from the config only, directory kept | PASS | 6.1 s / 762 ms |

## Phase 2: real Desktop interactions

The isolated Desktop was driven through its own UI, and the config file was read after each action.

| Interaction | Observed | Result |
| --- | --- | --- |
| Open Settings → Extension manager | Native settings layout. Installed lists the manager as Active / Local with no switch or remove option. | PASS |
| Search "token usage" (OpenDock, V2) | Results with generation, health, downloads, stars and category. | PASS |
| Details | Dialog over Settings: version select (latest and configured tags), verdict, links, README. | PASS |
| Install → Cancel | Config unchanged. | PASS |
| Install 0.5.21 → confirm | Config `@chenlongapps/opencode-token-usage@0.5.21`. Row shows Active and Pinned, catalogue row shows Installed. Toast: "Command: done · Config: done · Runtime: done". | PASS |
| Check for updates | "0.5.23 available", "Update to 0.5.23" and "Update 1". | PASS |
| Update to 0.5.23 → confirm | Config `@0.5.23`, Active and Pinned, footer "Everything is up to date". | PASS |
| Switch off | Config appends `-opencode-token-usage`. Row shows Disabled with the rule that set it. | PASS |
| Switch on | Rule removed, Active. | PASS |
| Menu → Change version → 0.5.22 → Switch → confirm | Config `@0.5.22`, Active and Pinned. | PASS |
| Menu → Remove → confirm (dialog names the config file) | Entry removed, catalogue's Installed tag gone. | PASS |
| After a downgrade, the footer still said "Everything is up to date" | Defect found here and fixed: the window now repeats the last update check after every change. After the fix, installing 0.5.22 immediately showed "0.5.23 available" (`.qualification/evidence/installed-after-downgrade.jpg`). | FIXED, re-verified |

## Findings that shaped the design

1. **`opencode reload` can end the server.** When `opencode reload` was sent while the server was installing a
   package from npm, the server process ended (ECONNRESET), and the CLI then started a new service. The server
   already reloads when its config directory changes, so the manager only polls and never sends reload.
2. **Fresh npm installs take 40–50 s to load. Cached versions take about 1 s.** The settle deadline is 150 s for
   loads and 30 s for unloads.
3. **`/api/plugin/update` rejects packages the server has not loaded yet** (HTTP 400, "not in the current server
   inventory"). Unpinned updates therefore check `/api/plugin/check` first.
4. **The renderer's Ipc client reserves `state()` and `on()`.** A contract method named `state` was silently
   shadowed and returned `undefined`, which left Installed stuck on "Loading…". The method was renamed `snapshot`,
   and `test/contract.test.ts` now guards the reserved names.
5. **The plugin list loads lazily.** The first `/api/plugin` after startup can return an empty list.

## Not covered

- Publishing to npm and installing the manager from npm.
- Replacing `opencode-plugin-market` or `opencode-plugin-hub` in the live configuration. That is the owner's
  decision.
- Git-hosted plugin specs, which are covered by unit tests only.
- Non-Windows platforms and OpenCode versions other than 2.4.4.
- The `zh` locale in the real Desktop.
