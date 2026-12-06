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

## Milestone 1: lifecycle, restart and options (2026-12-04)

The isolated config pointed at the development checkout (`file:///P:/Git/tools/opencode-extension-manager`); the
owner's live install kept the packed 0.1.0 deployment. Automated: `bun run check` (typecheck, 115 tests, build).
Rendered Desktop interactions, isolated instance:

| Check | Result |
| --- | --- |
| Invalid JSON in the options editor | Flagged as typed; Save disabled |
| Save `{"probe": 2}` for token-usage | String entry became `{package, options}` in place; other entries untouched; toast "Config: done · Runtime: done" after `config.updated` |
| Remove options | Entry back to the plain string; Earlier values offered |
| Unpin token-usage 0.5.22 | Preview predicted 0.5.23 (the copy installed for the bare spec); server then ran 0.5.23; no automatic update shown |
| Pin to 0.5.22 through the policy dialog | Config and server back on 0.5.22 |
| External config edit | List updated within 3 s without any click |
| Restart, server switch off | App relaunched (new PID); server PID unchanged |
| Restart, server switch on | `opencode service restart` restarted the isolated server (new PID, same port 28912), then the app relaunched |
| Live processes | Live app and live server PIDs unchanged throughout |

Findings:

1. **Relaunching Desktop does not restart the server.** On quit, Desktop shows "OpenCode keeps running in the
   background" and leaves the service running when its `keepServiceRunning` setting is on (the default). The
   design was corrected with the owner: relaunch by default, server restart opt-in.
2. **Desktop hot-reloads a plugin's window bundle but not its main-process bundle** when the plugin's source
   changes. Until a relaunch, the two can come from different builds.
3. **The idle-update switch outlived a pin.** Found while re-pinning; the switch is now dropped whenever the
   entry stops being unpinned.

Not exercised in the rendered Desktop: a refused restart while a session runs (no model credentials in the
isolated profile; covered by `test/restart.test.ts`), the project scope selector (no isolated project with its
own config is known to the server; covered by `test/manager.test.ts`), and a plugin with a declared options
schema (none of the test packages declares one; covered by unit tests).

## Milestone 2: sources and catalogue qualification (2026-12-04)

Continuation from `9ad95466d9e41251225e56ec390d4bebcc8e5094`, Windows 11, OpenCode Desktop and
service 2.4.4. The Desktop used `.qualification` and the development checkout; the live installation remained on
the packed stable build. The source fixture was restored byte-for-byte after the checks.

| Check | Result and evidence |
| --- | --- |
| Source management | PASS: added and read the loopback manifest (2 valid, 2 invalid entries); renamed, disabled, re-enabled, refreshed and removed it. Removal prompted that installed plugins remain, and Discover returned to OpenDock. The existing installed entries remained present. |
| Provenance after rename | Initially FAIL: cached result rows and Git confirmation used the old source label. Fixed by applying the current source label to cached results. Rechecked in the relaunched isolated Desktop: the cached result displayed the renamed source. A regression test covers the same cache hit. |
| Git confirmation | PASS through confirmation: the host resolved `github:PixelQubed/sbox-knowledge-mcp` to commit `16c837520cb0ece9a77cdc9508fea3da02cbd3bf`; the preview and confirmation named the exact pin, source and code-execution risk. Unpinning displayed a moving-reference warning. The preview and successful-install status wording was corrected to distinguish a moving ref from automatic branch updates; bare Git status is covered by a fake-runtime test. Cancelled; no Git package was installed. Actual Git installation/runtime remains unverified because no test Git package was authorised. |
| Added-source npm warning | Initially FAIL: a single-source result claimed no built-in catalogue knew a package even though OpenDock listed it. The wording now limits the claim to the current view. Rechecked the confirmation using a temporary manifest entry for `@plannotator/opencode@0.29.18`; it named the source, explained other catalogues may not have been checked, and was cancelled. No npm package was installed. |
| Compatibility filtering | PASS for the fixture: V2 showed the known V2 npm entry and excluded the Git entry with unknown compatibility; Any showed both. Desktop UI returned no matching entries for this fixture. The filters are based on declared metadata, not proof a package runs. |
| Redirect review | Initially FAIL: fetch followed a redirect before checking the final response URL. Added `redirect: error` for added catalogue reads. A real loopback regression test verifies the redirect target receives no request; all redirects are refused, including otherwise legitimate ones. This test ran in Bun, not against an external HTTPS server. |
| Private networks and untrusted metadata | WARN: direct HTTPS source URLs can address private networks, and DNS is neither IP-range-filtered nor pinned. Redirect rejection is not a network-isolation boundary. Source URLs including query strings are stored and requested; do not put secrets in them. Catalogue labels, version claims and install targets are untrusted, and READMEs may load remote images through the host Markdown component. Use trusted sources and network isolation where necessary; no comprehensive Markdown sanitisation or DNS-rebinding test was performed. |
| Automated verification | PASS: `bun run check` in the feature checkout, Bun 1.3.14: TypeScript, 138 tests and Vite build; 0 test failures. Focused regressions cover the rename cache, the unfollowed loopback redirect, and the status message for a bare Git spec. |
| Housekeeping | PASS: restored the temporary manifest to SHA-256 `1528921A73414CCCB7349A2DE675F44447EE5E41281B84EEDFB4572DFF51F53B`; after confirming no active test sessions, stopped the isolated Desktop, isolated service and loopback fixture server by verified process identity. Removed the verified empty qualification-created `Documents/Default Project`. Live Desktop and service remained running. |

The live server configuration hash changed during this continuation (from `439449b0b856...` to
`3ee3d2156659...`; last modified 23:33:26 UTC). This qualification did not intentionally write it; the writer
and cause are unverified, so it was not restored or overwritten. Its current manager registration still points to
the packed `0.1.0-4bd12c2d` installation, the terminal configuration hash was unchanged, and the live Desktop
and service remained running. This is not evidence that every live setting was unchanged.

The catalogue security review does **not** establish a private-network boundary or guarantee that third-party
metadata and Markdown are safe. Publishing and live deployment were outside this qualification.

## Milestone 3: intelligence and network boundary (2026-12-05)

Candidate based on `c1db7b540dd146d42f9f2c6804131279e6c86c07`, Windows 11, Bun 1.3.14 and OpenCode Desktop/server 2.4.4. A separate test profile used loopback service port 28952 and a fixture on 28951. The first test launch attempted the default port 28894, which was occupied by the live service; configuring the isolated profile's port allowed the test app to start without stopping the live service.

| Check | Result and evidence |
| --- | --- |
| Intelligence rules | PASS: focused tests cover host and SDK peer declarations, incompatible and unsupported ranges, declared versus observed versions, duplicate IDs, overlap, ordinary load failures, maintenance age/archive evidence and deterministic alternative ordering. A failed runtime is not automatically called an incompatibility. |
| Network isolation | PASS: regression tests reject private/reserved IPv4 and IPv6 and mixed DNS answers, check that a validated answer is reused, abort a stalled resolver and verify redirects are not followed. The opt-in is restricted to explicit loopback hosts and their loopback answers. Real public-network smoke checks read npm and OpenDock through the guard. |
| Isolated Desktop | PASS: the report for `@chenlongapps/opencode-token-usage@0.5.23` showed separate declared compatibility and unobserved runtime, API/dependency and interface evidence, repository/archive status, release date and scored alternatives. No plugin was installed. Without local opt-in the fixture was rejected; with it, two fixture entries loaded. After the rebuilt GUI hot-reloaded, the README appeared as literal text including HTML rather than rendered remote images. |
| Verification | PASS: `bun run check`: TypeScript, 148 tests, 494 assertions and Vite production build. Compatibility labels were corrected after Desktop exposed an overconfident summary; host and peer ranges are both considered. |
| Housekeeping | PASS: after checking the isolated server had no active sessions and verifying each process identity, stopped the test Desktop, service and fixture. Removed the empty `Documents/Default Project` created by that Desktop. The live service remained on port 28894. |
| Live configuration audit | The live `opencode.json` hash changed from `439449b0b856...` to `3ee3d2156659...` at 23:33:26 UTC on 4 December. No immediate pre-change content snapshot was captured. Logs show DCP 3.2.2 loading at 23:33:26.630, followed by `config.updated` events, and `dcp.jsonc` was written at 23:33:27.106; the timing correlates with DCP loading but does not establish the writer or exact diff. An older 22:35 backup differs in the plugin list, but cannot identify what changed at 23:33. The current manager registration remains the packed stable build; the terminal config hash was unchanged. No live config was restored or edited. |

The M2 warning about unfiltered catalogue DNS and automatically rendered README images is superseded by the M3 changes. The address policy classifies standard IP ranges and pins the connection; it is not a substitute for network isolation against unusual public-address routing or tunnels. Public HTTPS redirects and proxies are deliberately unsupported. Existing local manifests require explicit opt-in. Metadata, archive responses, inferred features and alternatives remain untrusted or incomplete, and no Git plugin was installed. Non-Windows Desktop and other host versions have not been qualified.

## Milestone 4 UI and usability

Qualified on 5 December 2026 using Windows OpenCode Desktop and service 2.4.5 (corrected; this record first said 2.4.4 — see the version note under the owner feedback below), Bun 1.3.14 and the feature checkout based on `81ae735`. The acceptance profile had a private home, config, data directory and authenticated loopback service on port 28971. Its manager registration points to the checkout's tracked Desktop bundle. Owner visual acceptance is pending. See the [release roadmap](release-roadmap.md).

| Check | Observed result |
| --- | --- |
| Navigation | Installed and Discover open separately. Native settings search selects the matching view while the manager is open. The built-in Extensions page retains its own navigation destination. |
| Layout and themes | Native Light and Dark schemes rendered at 100% zoom. At 1282 × 802 the catalogue showed two grid columns. At 878 × 802 the toolbar wrapped. At 701 × 802 the host replaced the settings sidebar with a selector. At 470 × 802 the grid used one column and the detail and report controls wrapped inside their dialogs. Dimensions describe captured windows in logical pixels. |
| Preferences | Changing to Appearance and back preserved Discover, Grid, npm, Desktop UI and Downloads. A fresh Desktop process reopened Discover with Grid, OpenDock, Any compatibility, Downloads and the Light scheme. Search text cleared on relaunch. |
| Browsing and recovery | The Installed status filter isolated the failed fixture. Combining that filter with an unmatched query showed an empty state, and Clear filters restored the entries. Catalogue search changed the results. Loading appeared during catalogue, package and report requests. An invalid Git source showed a correction in the Sources dialog. |
| Package information | At the narrow size, the DCP 3.2.2 dialog exposed version selection, declared compatibility, package statistics, inert README text and the report. Its report showed the package declaration, an unobserved runtime and the absence of an independent functionality test. Maintenance and ranked alternatives were accessible from the report header. |
| Runtime and keyboard | The manager showed Active and its on-disk version. A local fixture with an invalid entry point showed Failed with its version. Its report classified the load failure and displayed the server evidence. The right arrow changed the report section and drew a visible focus ring. Escape dismissed the report and the configuration dialog. |
| Conflict indicators | Two local review fixtures declared the same runtime identifier. Installed showed one active and one failed. The report named the duplicate identifier under Potential conflict, identified the second configured entry, and presented the inferred functional overlap separately. |
| Status colours | The shared contrast checker passed 12 text/background pairs derived from the stock Light and Dark theme tokens. The lowest calculated ratio was 4.83:1. The light catalogue warning measured 5.64:1 after adjustment, up from 2.35:1. These calculations cover the sampled tokens and surfaces. |
| Regression suite | TypeScript, 151 Bun tests with 504 assertions, and the Vite production build passed. Three browsing tests cover combined filters, sort order and source restoration. M1–M3 runtime and security qualification remains in the earlier sections. |
| Stable installation | The live server and CLI config hashes matched their pre-M4 values (`3ee3d2156659…` and `32c0f25b46ff…`). The final test Desktop launched against the private service through the review launcher. |

This qualification covers the stock OpenCode theme on Windows 2.4.5. Screen-reader speech, other operating systems, third-party themes and other host versions await separate qualification. Actual Git installation and release packaging remain M5 work.

## Milestone 4 owner feedback

The owner's hands-on review of the M4 candidate did not pass visual acceptance. The refinements were qualified on 5 December 2026 in the isolated `.qualification` profile (own home, config, data, cache and state; authenticated loopback service on port 28912) against the development checkout based on `9585a79`, with Bun 1.3.14 on Windows 11 Pro 10.0.26200. Owner acceptance of the refined candidate is pending.

**Versions.** `opencode-cli --version` reports `opencode v2.4.5` for the live service (PID 46416), the M4 review profile's service and the isolated service; the installed Desktop is 2.4.5 (file version 2.4.5.0). The Desktop binary was updated at 23:22 on 4 December and the review profile's only CLI (`2.4.5-x64`) was unpacked at 00:52 on 5 December, so the M4 run above used 2.4.5, not 2.4.4 as first recorded. M1–M3 records are unchanged.

| Check | Observed result |
| --- | --- |
| Native integration | The 2.4.4 and 2.4.5 SDKs offer `SettingsPage` targets `general` and `servers` only; nothing adds to Settings › Extensions › Plugins. Without patching the host or its DOM, integration there is unavailable; the owner chose an own page in the native style. The page is now "Plugin manager" with a puzzle icon. The native MCPs, Plugins and Skills tabs were unchanged. |
| Layout | Installed and Discover in list view render one bordered card of rows; grid view renders separate tiles (two columns at 100% zoom), with actions on a footer row. Sources… and Refresh sit in their own group on the Discover heading; Update all and Check for updates on the Installed heading. |
| Tags and status | Status, restart pending, version, pin, source and generation tags are short and coloured from theme tokens; "Declared:" no longer appears in browsing views (evidence stays in tooltips, details and reports). The status filter offers All, Active, Disabled and Failed with counts; Loading, Not reported and Unknown appear under All only, in neutral or info tones. |
| Plugin icons | 52 packages listed by OpenDock and the installed entries were checked: none declares `opencode.icon` or `icon`, so every row showed its category glyph and no image was downloaded. Fetching, type sniffing, the 256 KiB limit, SVG refusal, path containment, caching and re-validation of cached files are covered by unit tests only. |
| README rendering | The Context7 README rendered headings, paragraphs, bold, inline code, bullet lists, highlighted JSON and shell blocks and a styled link. The parser is covered by 12 tests, including raw HTML reduced to text, images as placeholders, `javascript:`/`data:`/`file:` links refused and relative links confined to the package's repository. |
| Options editor | The manager's own options opened as a form generated from its declared schema: two fields and two switches, each with description, limits, default and a reset. `catalogueHours` 0 showed "must be at least 1" next to the field and disabled Save. Saving 12 wrote `{"package": "file:///…", "options": {"catalogueHours": 12}}`; the main process logged "settings applied" with `catalogueHours: 12` 0.22 s later, without a restart. Raw JSON is under a collapsed Advanced section. |
| Self-management: Desktop page | The host's switch in Settings › Extensions › Plugins removed the Plugin manager page live. With it off, a config edit produced no "settings applied" log; after switching it on, the same kind of edit was applied within 5 s. So the switch also stops the manager's main-process work. The dialog's "Open Extensions settings" opens Settings › Extensions (on its MCPs tab; the API cannot choose the Plugins tab, so the text says to choose it). |
| Self-management: whole plugin | Confirming "Turn off the whole plugin" appended `"-extension-manager"` to `plugins`; the page and the host's Plugins row disappeared at once. Deleting only that line (leaving a trailing comma, which the host accepted) brought both back live, without a restart. |
| Self-management: uninstall | Confirming "Uninstall" removed the `file:///…` entry and its options; the page disappeared at once. `opencode plugin add file:///P:/Git/tools/opencode-extension-manager` was **refused** by the 2.4.5 CLI ("Plugin target must be an npm registry package or Git package specifier"), so the dialog now gives a local install the config line to add back instead; adding it restored the page live. Sources added earlier were still listed afterwards. For registry and Git installs the recovery is `opencode plugin add <spec>`, the path M1 qualified for installs; reinstalling the manager from npm awaits publication. |
| Keyboard and zoom | Arrow keys move between Installed and Discover in both directions (the return direction lost focus at first; fixed and re-checked). At 200% zoom the Installed page stayed legible without clipping or overlap. |
| Themes | Installed (list and grid), Discover (grid), the options form, the self-management dialog, details and Sources were reviewed in Dark; Installed (list), Discover (grid) and the status filter in Light. The isolated profile's scheme and zoom were restored to System and 100% afterwards. |
| Regression suite | TypeScript, 176 Bun tests with 620 assertions across 17 files, and the Vite build passed. New tests cover README parsing and link safety, icon caching and refusal, the options form helpers, the manager's own settings schema, confirmed self-disable and self-removal, and every literal message key (including plurals, which three earlier strings read incorrectly). |
| Stable installation | The live service (2.4.5, PID 46416) and its config were not touched. The M4 review profile, which loads this checkout, was not touched or restarted; it picks up the rebuilt bundle the next time it loads the plugin. |

Not covered: a narrow window below the host's settings width (the window could not be resized safely beside other open OpenCode windows; 200% zoom was used instead); an actual package icon in the app; screen-reader speech; Light-theme review of every dialog.

## Milestone 4 configuration acceptance

The owner kept M4 open because the options editor depended on plugins declaring an OpenCode options schema. The
descriptor-based settings ([configuration](configuration.md)) were qualified on 5 December 2026 in the isolated
`.qualification` profile (OpenCode 2.4.5 service on port 28912 and Desktop 2.4.5) against the development checkout based
on `3d968f1`, with Bun 1.3.14 on Windows 11 Pro 10.0.26200. Owner acceptance is pending.

**Investigation (installed versions, code first).** DCP 3.2.2 reads `dcp.jsonc`/`dcp.json` from the global config
folder, `$OPENCODE_CONFIG_DIR` and the nearest `.opencode` folder above the project. It reads them once at setup and
deep-merges them, and adds protected-tool lists to its built-ins. It enforces `turns >= 1`, which its schema omits.
Token Usage 0.5.21–0.5.23 reads no options, file or environment. Antigravity ACP 0.2.2 reads no options or file,
only `AGY_BIN`, `ANTIGRAVITY_ACP_AUTH_METHOD` and `GEMINI_API_KEY`; its session controls live in its own popover. None
of the three consumes OpenCode's inline `options`.

| Check | Observed result |
| --- | --- |
| Install and discovery | `@tarquinen/opencode-dcp@3.2.2` added through the isolated CLI loaded live and created its own `dcp.jsonc` with `$schema`. The bundled descriptor covered 3.2.2; the published schema was fetched, its SHA-256 matched the pin and it was cached (13,871 bytes, 14 settings). The global scope and the three projects the server reported were offered; project files were absent and shown as "not created yet". |
| Form | Switches, dropdowns, numbers with limits, number-or-percentage fields, name/value maps, editable lists and nested groups rendered with DCP's descriptions and defaults. `$schema` and the unused `showUpdateToasts` were hidden until set. Token Usage showed only its "nothing to configure" message, with no JSON editor. |
| Save and restart (headless, real Manager) | Setting `debug: true` and `compress.nudgeForce` wrote only those keys and marked DCP "Restart pending". No DCP log appeared within 30 s. After `opencode service restart`, "DCP V2 initialized" was logged within 1 s (01:59:33 UTC), so DCP needs a server restart, as the descriptor states. |
| Rollback | Restoring the earlier value from history produced a byte-identical file (same SHA-256). After a restart with debug off, DCP was active and wrote no new log lines. |
| Comments and formatting | A hand-written file with comments, trailing commas, four-space indentation and the legacy key kept all of them through an edit; DCP loaded it after the restart. Unit tests cover CRLF, new keys below a trailing comment, unknown keys and unchanged secrets. |
| Save in the Desktop | A form save showed the restart banner and the "Restart pending" tag. Restart when idle with Also restart the server relaunched the Desktop, cleared both, and DCP logged a new start (02:03:00 UTC). Earlier values were listed; restoring one through the form brought back the commented file and the pending mark. |
| Package-declared descriptor | A local package's own `opencode.configuration` produced a form for its file, with a live-apply notice, "not created yet", its own-controls note and an environment section marking the secret variable. |
| Antigravity | Against the owner's checkout (read only, not loaded): 0.2.2, bundled descriptor covered, no file targets, three environment variables. Its dialog was not opened in the Desktop. |
| Refusals | Unit tests: a stale base, a parse error, an invalid value, an unknown project, a moved file and a schema error each refuse without writing; descriptors with paths, remote schemas in a package, unpinned or non-allow-listed URLs, or overrides beyond the permitted keywords are invalid. |
| Regression suite | TypeScript, 207 Bun tests with 742 assertions across 19 files, and the Vite build passed. |
| Stable installation | The live service (PID 46416), the M4 review profile (server PID 3736, Desktop PID 16876) and the owner's Antigravity checkout were not touched. The isolated profile was restored afterwards: DCP and the test package were removed from its config and DCP's file deleted. |

Not covered: saving to a real project's `.opencode` folder in the Desktop (reads verified; writes unit-tested only);
an `OPENCODE_CONFIG_DIR` layer; the "Read:" label on environment variables, added after the visual check; a narrow
window, the Light theme and screen-reader speech for the settings dialog. All but screen-reader speech were
qualified in the [next section](#milestone-4-configuration-qualification).

## Milestone 4 configuration qualification

Continued from `2f4e047` on 5 December 2026 in the isolated `.qualification` profile: OpenCode 2.4.5 service (port
28912) and Desktop 2.4.5, Bun 1.3.14, Windows 11 Pro 10.0.26200. The isolated service was started with
`OPENCODE_CONFIG_DIR` pointing at `.qualification/configdir`, which held DCP 3.2.2, Token Usage 0.5.22, Antigravity
ACP 0.2.2 and the manager. Owner acceptance is pending.

| Check | Observed result |
| --- | --- |
| `OPENCODE_CONFIG_DIR` in OpenCode | `/api/config` listed only the variable's folder as the global layer. A plugin listed only in the default folder's `opencode.json` was not loaded; one listed only in the variable's folder was. The service also read its port and password there, so a copy of the isolated `service.json` was needed to avoid the live port. The variable replaces the global folder; it does not add a layer. |
| `OPENCODE_CONFIG_DIR` in DCP 3.2.2 | Code read (`lib/config.ts`): the default folder is always read, then the variable's folder, then the nearest `.opencode`. Scalars are replaced, five list settings are unioned and the two model-limit maps are replaced whole. The bundled descriptor now states this with `configDir` and `combine`. |
| Discovery | The dialog showed the server-reported folder as the "OPENCODE_CONFIG_DIR folder" scope, between Global and the projects. Unit tests cover the four discovery cases (server and Desktop agree; server only; server unreachable with and without Desktop's variable), saving to that scope, and refusing an unknown one. |
| Overridden values | With `pruneNotification` set differently in the global and variable files, the Global scope showed a banner ("files read after it set 2 of them again") and an "Overridden" tag naming the `OPENCODE_CONFIG_DIR` folder. `commands.protectedTools` read "adds to this list" rather than overridden. After the project save below the banner counted 3, and Debug named Project disp-a, "used in that project". |
| Project save (disposable project) | The `disp-a` scope (a `git init` folder under `.qualification/projects`) showed the inherited `detailed` and `["qual_tool"]` values from the two earlier layers. Saving `debug: true` in the Desktop created `.opencode/dcp.jsonc` with only `$schema` and `debug`, showed the restart banner and "Restart pending"; Restart when idle with the server restart cleared both. DCP logged "DCP V2 initialized" only once the `disp-a` location loaded, as the global and variable files keep debug off. |
| Rollback | Earlier values listed "Before the change …". Restoring the pre-save value through the form wrote `{ "$schema": … }` and kept the pointer; the other two files kept their modification times. After a relaunch DCP was active with no new log line. |
| Antigravity ACP 0.2.2 | Installed from npm in the isolated profile with `AGY_BIN` pointing at a missing file, so the plugin's model refresh could not start the owner's `agy`. It loaded as active, no `agy` process ran, and its dialog showed the "nothing to configure in files" message, its own-controls note and the three environment variables (`GEMINI_API_KEY` as secret, each with its "Read:" label), with no JSON editor. |
| Themes and narrow layout | The DCP dialog was checked in Light and Dark and in a window about 705 CSS px wide: it fitted, text wrapped, and maps, lists and number fields stayed usable. The warning tone was darkened (about 4.0:1 → 5.4:1 against the light surface); the dark theme was already high contrast. The profile's scheme was returned to System. |
| History and secrets review | History stores masked values only. Two defects were found and fixed: the project scope's inherited values were combined before masking, so a secret from the global file reached the window; and a list under a secret key (`apiKeys: […]`) was not masked. Unit tests now assert neither value reaches the window. The history label "Saved …" described the value before the save, and now reads "Before the change …"; restoring an empty earlier value no longer drops `$schema`. |
| Regression suite | TypeScript, 212 Bun tests with 779 assertions across 19 files, and the Vite build passed. |
| Stable installation | The live service (PID 46416) and its config were not touched, and the M4 review profile's server (PID 3736) kept running throughout. The owner's Antigravity checkout was read only through `git show v0.2.2:…`. Only the disposable project's `.opencode` was written; the repository has no `.opencode` folder. |

**Incident.** While the previous isolated service (started without `AGY_BIN`) was running, adding Antigravity to
the config made it begin an npm install. The instance was stopped within seconds: only a partial `.staging` folder
existed, no `agy` process had started and the log had no Antigravity lines. The folder was removed, and the restart
script now always sets `AGY_BIN` to a missing path.

Not covered: screen-reader speech; `OPENCODE_CONFIG_DIR` set for the server but not for Desktop, observed only in
unit tests (the plugin list itself is then edited in the default folder, which the server does not read); plugins
other than DCP that read `OPENCODE_CONFIG_DIR`, because no other bundled descriptor reads a file.

## Milestone 5: release candidate 0.2.0-rc.1 (2026-12-05)

Qualified on Windows 11 Pro 10.0.26200 x64 with OpenCode Desktop and CLI 2.4.5, Node 26.14.0, npm 11.21.3 and Bun
1.3.14, in the isolated `.qualification` profile (service on port 28912). The candidate is commit `e7df0bb` (package
files) and tarball `pixelqubed-opencode-extension-manager-0.2.0-rc.1.tgz`, SHA-256
`dd8fcdd092cb00c8e2ba085e5907ac4c0e911f02a9a3eca42252ad08f8442de1`, 59 files. Owner approval is pending.

| Check | Observed result |
| --- | --- |
| npm name | `opencode-extension-manager` is taken (another maintainer's CLI, 0.1.3). The owner chose `@pixelqubed/opencode-extension-manager`, which is free. The runtime id stays `extension-manager`. Self-detection now uses the scoped name, so the other package can no longer be mistaken for the manager. |
| Reproducible packaging | `node scripts/pack.mjs <commit>` packs `git archive` output with `npm pack --ignore-scripts`. Two packs of one commit gave identical bytes. `git archive` applied the packer's `core.autocrlf`, which would change the bytes on another machine. The script now forces committed line endings, and a fresh clone with `autocrlf=false` then produced the same SHA-256 as the checkout with `autocrlf=true` (`d588d491…` for `9d9a043`). The final tarball differs from that one only in `README.md` and in `package.json`, which no longer carries `"private": true` (npm refuses to publish a private package). The final commit packed to the same SHA-256 from the checkout and from a fresh clone. |
| Package contents | `src`, the prebuilt `dist/gui-experimental.cjs`, `README.md`, `CHANGELOG.md`, `LICENSE`, `THIRD_PARTY_NOTICES.md` and `package.json`. Contents were checked for secrets, tokens and private keys (none) and for user paths (none). `npm publish --dry-run --tag next --access public` accepted the tarball. Nothing was published. |
| Bundle licences | A source-map build listed one third-party package in the bundle, `jsonc-parser` 3.3.1 (MIT); its licence is now reproduced in the notices. `solid-js`, `effect`, `electron` and `@opencode/plugin` stay external. Both upstream repositories still report MIT. Rebuilding the bundle reproduced the committed file byte for byte. |
| Standalone install | `install-local.mjs` installed 0.1.0 (`4bd12c2d`, the owner's live build) and the candidate into their own folders under `.qualification/installs`. It reads the package name from the tarball. No install scripts ran. |
| Upgrade 0.1.0 → 0.2.0-rc.1 | Replacing the single config line and restarting: the server reported `extension-manager` active from the new folder. The Desktop showed **Plugin manager** with the manager at 0.2.0-rc.1, **Local** and **This manager**. The grid-view preference written earlier carried over. |
| Rollback 0.2.0-rc.1 → 0.1.0 | Restoring the 0.1.0 line: active, and 0.1.0's **Extension manager** page rendered normally on Desktop storage the candidate had written. |
| Removal | Through the real Manager: without confirmation it refused ("does not remove itself"). With the explicit confirmation it removed only the config line (config, runtime: succeeded). The server stopped listing `extension-manager`, and the install folder was kept. |
| Final build | The repacked candidate `b2df6dee` loaded active and rendered in the Desktop. The final candidate `dd8fcdd0`, identical apart from the `private` flag, was installed standalone and loaded active as the manager itself (`self`); the live config was unchanged (`3ee3d215…`). |
| Git installation | The owner authorised a public test repository, [PixelQubed/oxm-git-test-plugin](https://github.com/PixelQubed/oxm-git-test-plugin) (a do-nothing V2 plugin, MIT). `installGit("github:PixelQubed/oxm-git-test-plugin#eb7b137…")` through the real Manager and CLI: command, config and runtime succeeded in 36.6 s. The Desktop showed it **Active**, with the commit and **Pinned**. Removal succeeded on all three stages, and the server no longer listed it. |
| Secret history | The isolated, live and review profiles' Desktop storage (`drafts.sqlite`) was scanned from copies, without printing values. The isolated profile held 7 history entries with no secret-like keys. The live and review profiles hold no history entries. Nothing held an unmasked secret. The copies were deleted. |
| Rollback and secrets | New unit tests restore an earlier value from history for both inline options and a settings file. The file kept the real secret (byte-identical to the original), and the history never held it. A secret removed or moved since the earlier value must be typed again (refused, nothing written). |
| Security review | CLI arguments are validated before `opencode plugin add` (npm names and exact versions; Git specs limited to GitHub and GitLab). Links open only for `http(s)` addresses, and descriptor documentation only for `https`. The only runtime dependency is `jsonc-parser`. Network and README boundaries are as recorded for M3. |
| OpenCode 2.4.5 | Every M5 run used the 2.4.5 CLI and Desktop. The package is typed against the 2.4.4 SDK, which the 2.4.5 host loads unchanged. |
| Regression suite | TypeScript, 213 Bun tests and the Vite build passed. |
| Stable installation | The live config was last modified 2026-12-04 23:33, hash `3ee3d2156659…` as recorded before M4. The live service (46416) and the review profile's service (3736) kept running. The live Desktop the owner reopened at 02:36 (PID 18172) was never matched by the isolation filter. |

### Desktop closures investigated

| When | What happened | Evidence | Cause |
| --- | --- | --- | --- |
| 00:46:36 | Every OpenCode Desktop closed; the live one restarted at 00:46:38 | The review profile's log shows "Install on explicit quitAndInstall", force-run-after | The review profile's Desktop installed a pending 2.4.5 update. All profiles share one per-user installation, so its installer closed every instance. Profile isolation does not isolate the shared binary or its updater. |
| 00:47–02:00 | The live Desktop (started 00:46:38) closed | Its log ends at 00:47:21, and it was absent at 02:00:38; no crash report | Undetermined. No command in this work stopped it. The one forced stop in that period (02:01:52, PID 71492) came after it had gone, and was the isolated Desktop started at 02:00:21. A normal close also leaves no log line. |
| 02:12–02:22 | The review profile's Desktop (16876) closed; its service (3736) kept running | Last log line 02:12:31; the next 10-minute updater check is missing; no crash report | Undetermined. Every stop in that window named an isolated root (64580, 67900). At 02:11:35, none of 16876's five children carried the isolated path. Windows Update was staging an OpenAI Codex app update at 02:14:54; Codex launched this Desktop through PowerShell, but that link was not shown. |

Isolation was tightened: `iso-restart.ps1` now stops a Desktop only when **every** child process carries the exact
`.qualification` path, and never the live or review services by PID. A dry run against the live Desktop matched
none of its four children. Before starting an isolated Desktop, check that no profile has a pending update: its
installer would close every Desktop.

## Release candidate 0.2.0-rc.2 (2026-12-05)

rc.1 was published on 5 December 2026 under `next`. Its registry integrity equalled the qualified tarball's. rc.2
changes packaging and the release process only. It was qualified on Windows 11 x64 with Node 26.14.0, npm 11.21.3
and Bun 1.3.14. The candidate is commit `4ca1e74`, and the local tarball's SHA-256 is
`6ded4aa4b5c4f3ff15c86abf041523f17e3a47247db5df36f8d9e41af550c427` (59 files). Evidence established for rc.1 and
unaffected by these changes is not repeated.

| Check | Observed result |
| --- | --- |
| Manifest | The accidental self-dependency (`"@pixelqubed/opencode-extension-manager": "^0.2.0-rc.2"`) and its `allowScripts` approval were removed; neither was ever published. The lockfile dropped the nested copy of the package and re-marked as `dev` the 339 entries that had been reachable through it (no other entry changed). The production tree is `jsonc-parser` alone. |
| SDK 2.4.5 | `@opencode/plugin` 2.4.5 changes nothing the manager uses. The `gui`, `gui/main`, `gui/vite` and root type declarations are identical to 2.4.4. The differences are a longer icon-name union, a session-domain type and an internal change to the promise tool adapter, none of which the manager calls. The dev pin moved to 2.4.5. The lockfile change is exactly six packages (`@opencode/ai`, `client`, `plugin`, `protocol`, `schema`, `util`, 2.4.4 → 2.4.5). The peer range stays `^2.4.4`. Typecheck passed, 213 tests passed (786 assertions), and the GUI bundle rebuilt byte for byte. |
| Advisories | `npm audit --omit=dev`: 0. Full audit: 17 (3 critical, 1 high, 13 moderate), identical on 2.4.4 and 2.4.5. All come through `@opencode/util`, which pins `cross-spawn` 7.0.6, `pacote` 21.5.1, `@npmcli/arborist` 9.4.0, `glob` 13.0.5 and `minimatch` 10.2.5 exactly. Only an upstream release can clear them; no override was added. |
| Runtime exposure | The server entry's static and dynamic import graph (bundled with Bun to list it) loads `@opencode/plugin` (root) and `@opencode/schema` only. It reaches none of `@opencode/util`, `cross-spawn`, `tar`, `pacote`, `glob` or `minimatch`. The GUI bundle contains no `@opencode/util` code; `@opencode/plugin/gui` is external and supplied by Desktop. The manager runs the OpenCode CLI with `child_process.spawn` without a shell. The cross-spawn advisories concern shell and batch-file argument handling, so they do not apply to that path. |
| Host installation | OpenCode installs npm plugins with their peers into `<cache>/opencode/npm/<spec>/<id>/node_modules` (observed for every plugin in the isolated profile), and `install-local.mjs` does the same. `@opencode/plugin` 2.4.5 and `@opencode/util` with its pinned tree are therefore on disk beside every plugin, this one included, whichever SDK the manager was built with. They are present there but not loaded by the manager; the exposure belongs to the host's install model. |
| Clean install | In a fresh clone, `npm ci --ignore-scripts` installed 293 packages from the lockfile without install scripts. esbuild 0.28.2 transformed TypeScript through its optional platform package, `bun run check` passed, the rebuilt bundle left the tree clean, and the production audit reported 0. |
| Linux | `npm ci --os=linux --cpu=x64 --libc=glibc --ignore-scripts` from the lockfile installed `@esbuild/linux-x64` 0.28.2 (matching `esbuild`'s pinned optional dependency) and `@rollup/rollup-linux-x64-gnu`. The ELF esbuild binary ran on a Linux 6.18 x86_64 kernel (WSL2, Fedora 44) and transformed TypeScript. On GitHub (`ubuntu-latest`, Node 24.22.3, npm 11.21.3, Bun 1.3.14), the qualify job passed in runs [47480700259](https://github.com/PixelQubed/opencode-extension-manager/actions/runs/47480700259) (`cfab952`) and [47480804937](https://github.com/PixelQubed/opencode-extension-manager/actions/runs/47480804937) (`0a89546`). `npm ci` installed 292 packages and esbuild 0.28.2 ran as `linux x64`. 213 tests passed, the build reproduced the committed bundle byte for byte, and the production audit found 0. The Linux tarball's SHA-256 equalled the Windows one, `6ded4aa4…`, and the second run enforced it as the expected value. |
| Workflow | `publish.yml` now has a `qualify` job (no publishing rights; `npm ci`, esbuild check, `bun run check`, a byte-for-byte bundle reproduction check, production audit, pack, inventory and manifest verification, and a not-yet-published check) and a `publish` job. The publish job runs only when asked, only on `main`, in `npm-publish`, and is the only job with `id-token: write`. It publishes the exact uploaded tarball after a SHA-256 check and runs no repository code. Both qualify-only runs skipped `publish`. The first run warned that `upload-artifact@v4` runs on the deprecated Node 20. The workflow now uses `upload-artifact@v7` and `download-artifact@v8` (Node 24; v8 enforces artifact digests), and the second run had no warnings. The publish job, its download step and the OIDC exchange run only when publishing. |
| Artifact | `scripts/verify-pack.mjs` passed: 59 files, exactly `package.json`, `README.md`, `CHANGELOG.md`, `LICENSE`, `THIRD_PARTY_NOTICES.md`, `dist/gui-experimental.cjs` and 53 files under `src/`. The manifest is not private, has no self-dependency and no install scripts, and names the repository (required for provenance). It failed as intended on a wrong SHA-256 and on the 0.1.0 tarball. Packing the commit from the checkout and from a fresh clone gave the same SHA-256, and `npm publish --dry-run --tag next --access public` accepted it. |
| Load | The tarball installed standalone in the isolated profile with peers `@opencode/plugin` 2.4.5 and `effect` 4.1.0 and no nested copy of itself. The server reported it active and as the manager itself. The live config's hash was unchanged. |
| Ignore rule | `.gitignore` ignored all of `/dist/` while the shipped `dist/gui-experimental.cjs` is tracked, so a rebuilt bundle could not be staged normally. The rule now keeps that file visible. |

## Interface checks for 1.x (6 December 2026)

The 1.0.x to 1.1.0 work changed the Desktop page (cards, details dialog and its animation, README images, list and grid
layouts) and the package's dependency declarations. It was checked in an isolated Windows Desktop and profile
(OpenCode 2.4.5), never the live one. Not a new milestone: the earlier records stand.

| Area | Result |
| --- | --- |
| Automated | PASS: `bun run check`: typecheck (also with `--noUnusedLocals --noUnusedParameters`), 266 tests, Vite build. The bundle is byte-identical before and after the dependency overrides. |
| Installed and Discover | PASS by eye: grid and list layouts on both tabs, separated list rows, the `@handle` in both list views, cards keeping their size while data arrives. |
| Details dialog | PASS by eye: it grows out of the clicked card, the text parts merge into one column, rows fade in, and it closes back into the card. The installed spec is shown once. |
| README images | PASS: the Plannotator banner and a licence badge loaded; a failing image falls back to its placeholder. |
| Self-update | PASS earlier in the 1.0.x work: the manager updated itself from 0.2.0-rc.1 to 0.2.0-rc.2 from its own card in the isolated profile. |
| Install without the SDK peers | PASS: the 1.1.0 tarball installed standalone with only `jsonc-parser` beside it (two packages), was loaded from that folder by the isolated Desktop and read **Active**, version 1.1.0, with both pages working. |
| Reduced motion | The system setting is honoured by every animation (CSS and script); there is no separate switch. Not exercised with the setting on in Desktop. |

### Security review of the 1.x changes

| Finding | Action |
| --- | --- |
| README images are requested by the window itself, so the main process's address guard does not cover them. An `https:` image could name `localhost`, an IP address, a port, credentials or a local-network name and make the window call a service on the owner's machine or network. | Fixed: `publicImageUrl` refuses those (numeric and hexadecimal hosts, IPv6 literals, single-label names, `.local`, `.lan`, `.internal` and similar, any port, any credentials). Covered by tests. A redirect, or a public name that resolves to a private address, is not caught and is listed under known limits. |
| A source comment said README images load "without cookies". A plain image request cannot guarantee that. | Comment and documentation corrected: the request has no referrer; the host's own cookies for the image host may still be sent. |
| The package declared `@opencode/plugin` and `effect` as required peers, so npm installed the whole OpenCode SDK tree beside it. Socket's dependency report for 0.2.0-rc.2 lists that tree: a critical and several high and medium CVEs (`cross-spawn`, `tar`, `glob`, `minimatch`), network and shell access, a deprecated package and trivial packages. All of it comes from `@opencode/util` and its npm tooling, which the manager never calls. | Fixed for installs: both peers are optional, because OpenCode supplies them to plugins at run time (its own `runtime-modules` list names them). Verified by loading a tarball install that has neither. A fresh install of 1.1.0 holds the plugin and `jsonc-parser` only. The report for 0.2.0-rc.2 does not change; check the report for 1.1.0 after it is published. |
| The same tree appeared in this repository's own `npm audit` (17 advisories including one critical and one high), through the `@opencode/plugin` dev dependency used to build. | Fixed: `overrides` raise `cross-spawn`, `glob`, `minimatch` and `tar` to patched releases. `npm audit` reports 0 advisories, with and without `--omit=dev`, the lockfile still installs with `npm ci`, and the bundle is unchanged. |
| Main-process network access (catalogue, icons, signals). | Unchanged and re-read: HTTPS only, public addresses only, validated DNS pinned, no redirects, 16 MiB cap, icons sniffed to PNG, JPEG, GIF or WebP and at most 256 KiB. |
| Plugin sets (import). | Re-read: size and count limits, a format marker, and every entry checked with the install path's own validators. |

Linux qualification: run [47658671901](https://github.com/PixelQubed/opencode-extension-manager/actions/runs/47658671901)
on `2331c2a` passed every `qualify` step (install from the lockfile, typecheck, tests, build, the committed bundle
reproduced byte for byte, production audit with 0 vulnerabilities, pack and tarball verification). Its SHA-256,
`8d550654a68ec2e80cde8dfe374ce3fd8b0e954a729a433d45f81a670d70718b`, equals the Windows pack. Nothing was published.

Not covered: a Socket scan of 1.1.0 (it needs the package to be published); GitHub Actions referenced by tag rather than by commit; non-Windows platforms; screen readers.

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

- The isolated Desktop created an empty `Documents\Default Project` folder in the real Documents folder, because
  Windows known-folder paths ignore the environment overrides. It is removed after qualification.

- The publish job: the artifact download, the OIDC exchange, trusted publishing and provenance run only when
  0.2.0-rc.2 is published. Installing the manager from npm with `opencode plugin add`.
- Replacing `opencode-plugin-market` or `opencode-plugin-hub` in the live configuration. That is the owner's
  decision.
- Git-hosted plugin specs other than one public GitHub repository pinned to a commit (M5); GitLab and private
  repositories are covered by unit tests only.
- Running the manager on non-Windows platforms, and OpenCode versions other than 2.4.4 and 2.4.5.
- The `zh` locale in the real Desktop.
