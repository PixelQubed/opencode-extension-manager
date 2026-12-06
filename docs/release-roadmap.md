# Release roadmap

The [qualification record](qualification.md) defines the tested scope, platform and remaining limitations for each milestone.

| Milestone | Status | Scope |
| --- | --- | --- |
| M1 · Plugin lifecycle | Completed | Version policies, pinning and unpinning, automatic refresh, plugin configuration and guarded restart controls. |
| M2 · Discovery sources | Completed within qualified scope | OpenDock, npm, Git repositories, custom catalogues, source management, provenance and resilient caching. [Source handling](sources.md) |
| M3 · Plugin intelligence | Completed within qualified scope | Compatibility reports, conflicts, maintenance assessments, ranked alternatives and catalogue network security. [Evidence model](intelligence.md) |
| M4 · UI and usability | Completed. Accepted by the owner on 5 December 2026 after [refinements](qualification.md#milestone-4-owner-feedback) and [configuration qualification](qualification.md#milestone-4-configuration-qualification) | Compact list and grid views, persistent view, source, filtering and sorting, consistent plugin icons, meaningful status colours, search and navigation, versions, pins and runtime observations, accessible compatibility and conflict indicators, maintenance and alternatives, responsive and keyboard operation, consistent loading, error and empty states, native OpenCode design and light/dark Desktop qualification. |
| M5 · Public release | 0.2.0-rc.1 [qualified](qualification.md#milestone-5-release-candidate-020-rc1-2026-12-05) and published under `next` on 5 December 2026 · 0.2.0-rc.2 [qualified locally](qualification.md#release-candidate-020-rc2-2026-12-05), awaiting the first Linux workflow run and owner approval to [publish](release.md) | Stable 0.2.0-rc.1 candidate, reproducible standalone packaging, installation, upgrade and rollback qualification, actual Git plugin installation, final security and privacy review, licence compliance and upstream attribution, README, screenshots and configuration documentation, changelog and known limitations, platform and OpenCode compatibility reporting, and final owner acceptance before publication. |

M4 is accepted. Version 1.1.0 supersedes the release candidates: it carries the 1.x interface and the dependency and
security changes described in the [qualification record](qualification.md#interface-checks-for-1x-6-december-2026), and
is to be published as the stable release with the [steps in release.md](release.md). Publishing, pushing and merging
each need the owner's approval.

## M4 owner feedback (5 December 2026)

The first M4 candidate did not pass visual acceptance. The feedback and how the refined candidate answers it:

| Feedback | Outcome |
| --- | --- |
| Integrate into Settings › Extensions › Plugins and drop the separate entry | Unavailable without patching the host: the SDK has no target there. Owner chose an own page in the native style, renamed "Plugin manager". |
| Spacing, hierarchy, typography, native controls; distinct list and grid | Rebuilt on the Extensions page's pattern: pill tabs, section headings with actions, bordered row cards; grid uses real tiles. |
| Genuine plugin icons from trustworthy metadata, cached and validated, category fallback | Declared `opencode.icon`/`icon` only, raster files sniffed and size-limited, cached per version, sent as `data:` URLs; category glyphs otherwise. No listed package declares one today. |
| Concise coloured tags; no "Declared:" while browsing | Done; evidence moved to tooltips, details and reports. |
| Status filter All / Active / Disabled / Failed; accurate pending-restart and unknown states | Done; Loading, Not reported and Unknown are neutral, listed under All. |
| Sources and Refresh in their own group; responsive layout | Done on the Discover heading; filters wrap. |
| Safe README Markdown | Own parser and renderer: no HTML, no image loads, links on click only. |
| Graphical plugin configuration | Schema-generated form with descriptions, defaults, per-field and full reset, inline validation and earlier values; raw JSON under Advanced. The manager declares its own four options and applies them live. |
| Disable or remove the manager safely | Three confirmed choices with exact recovery; all three verified in isolation, which corrected the local-install recovery. |
| Verify host versions | Desktop and server are 2.4.5; the M4 record is corrected. |

## M4 configuration acceptance (5 December 2026)

The owner kept M4 open: the options editor relied on plugins declaring an OpenCode options schema, which none of
Token Usage, DCP or Antigravity does. Settings now come from declarative descriptors (the package's own, or bundled and
verified per version) covering settings files, published schemas, documented defaults, global and project scopes,
inherited values, environment variables and plugin-owned controls; a plugin with nothing to configure says so. Edits
keep comments, unknown keys and secrets, and restart needs and rollback were qualified against DCP's observed
behaviour. See [configuration](configuration.md).

The remaining configuration qualification (5 December 2026) resolved `OPENCODE_CONFIG_DIR` (it replaces the global
folder in OpenCode 2.4.5; DCP still reads both), marks values that a later file overrides, qualified a project save
and rollback on a disposable project, the Antigravity dialog, light, dark and narrow layouts, and fixed two secret
masking defects.

### Owner acceptance checklist

1. Open **Plugin manager**: list and grid, filters, Discover and reports behave as before.
2. **⋯ → Settings…** on DCP: the scope list shows Global, the OPENCODE_CONFIG_DIR folder when one is in use, then
   projects; overridden values carry the "Overridden" tag and name the file that wins.
3. In a project you choose, save one DCP setting, see "Restart pending", restart when idle, then restore it from
   **Earlier values** ("Before the change …").
4. Open Antigravity and Token Usage settings: environment variables and "nothing to configure" messages, no JSON
   editor.
5. Switch Light and Dark, and narrow the window: the dialog stays readable.
6. Decide whether M4 is accepted. M4 stays open until then. M5 has not started and nothing is published.

## M5 release candidate (5 December 2026)

`@pixelqubed/opencode-extension-manager@0.2.0-rc.1` is packed reproducibly, and its install, upgrade from 0.1.0,
rollback and removal were qualified on OpenCode 2.4.5. The unscoped npm name belongs to another package, so the
owner chose the scoped name. Evidence is in the [qualification record](qualification.md#milestone-5-release-candidate-020-rc1-2026-12-05),
and the [publication instructions](release.md) list the hashes and the owner's steps.

| Requirement | Outcome |
| --- | --- |
| Final security and privacy review | Done; no new findings. Inherited and list secrets were fixed in M4. |
| Stored history checked for unmasked secrets | Done; none in the isolated, live or review profiles. |
| Rollback preserves actual secret values | Verified by unit tests (byte-identical file, secret never in history). |
| Git plugin installation | Qualified with an owned public test repository, pinned to a commit. |
| Standalone install, upgrade, removal, rollback | Qualified in isolation, in both directions between 0.1.0 and 0.2.0-rc.1. |
| Desktop closures and isolation | Investigated: one caused by a shared Desktop auto-update, two undetermined with no tooling involvement. Isolation tightened. |
| OpenCode 2.4.5 compatibility | Qualified on Windows. |
| Platforms | Windows 11 x64 tested; macOS and Linux not tested (README, Platforms). |
| Licences and attribution | MIT; upstream notices kept; the bundled `jsonc-parser` licence added. |
| README, screenshots, guides | Updated; [installation guide](install.md) added. |
| Changelog and known limitations | [CHANGELOG.md](../CHANGELOG.md); README Known limitations. |
| Reproducible packaging | Verified across Git line-ending settings. |
| npm name availability | `opencode-extension-manager` is taken; `@pixelqubed/opencode-extension-manager` is free. |

Next: the owner approves or rejects publication. M5 completes once 0.2.0-rc.1 is published and verified, or the
owner records another decision.

