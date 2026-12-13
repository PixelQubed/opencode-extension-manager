# Changelog

All notable changes. Versions follow semantic versioning; 0.x releases may change behaviour between minor versions,
because the OpenCode Desktop GUI plugin API is experimental.

## 1.3.1 — 13 December 2026

**Native TUI support is now documented alongside Desktop.** The README now shows the terminal browser and explains the difference between server status and terminal activation. The installation and compatibility guides cover both interfaces.

This documentation patch keeps the runtime from 1.3.0 unchanged.

## 1.3.0 — 13 December 2026

### A full-screen plugin browser for the OpenCode terminal

Open `/extensions` to explore plugins without leaving the TUI. The new Installed and Discover tabs bring the catalogue and server status into the terminal alongside the existing Desktop manager.

- Switch tabs with Tab, type `/` to filter and press Enter to inspect a plugin.
- Check which plugins the connected server reports as active or failed. Press N or run `/plugins` to inspect the terminal’s own plugin state.
- Load the OpenDock catalogue on demand and filter the results locally. Offline mode disables catalogue requests.
- The terminal browser is read-only. Use Desktop to install, update, configure or remove packages.

## 1.2.0 — 12 December 2026

- Discover searches and filters the full ranked catalogue from OpenDock’s public API. Trending remains available separately.
- Look up plugin details through the public API and try the exact npm version on jsDelivr when npm omits a README.

## 1.1.2

Reliability fixes from a code audit, on top of 1.1.1.

### Fixed

- **The catalogue cache no longer damages itself.** Every cached answer rewrote the cache file through one shared
  temporary file, and answers arriving together (list rows ask four at a time) interleaved those writes; a damaged
  file read as an empty cache. Writes now run one at a time, fold a burst into one more write of the newest answers,
  and each uses a temporary file of its own. Published schemas and the icon index are written the same way, and a
  rename Windows briefly refuses is retried.
- **Refusing "Restart now" no longer cancels a restart that waits for idle.** The refusal is reported, and the waiting
  restart still happens once nothing runs.
- **Entry changes reach only the configs the manager shows.** A change names its entry by `<file>#<index>`; the file
  must now be `opencode.json` or `opencode.jsonc` in the global config folder or in a project the server reports.
  Before, any such path was read and edited, and "Show hidden values" returned its options.
- **A change spanning `opencode.json` and `opencode.jsonc` is never left half made.** Enabling a plugin can remove a
  rule from one file and add one to the other; when the second write fails, the first is put back (a file it created
  is removed), and a file changed by something else meanwhile is named instead of being said to be untouched.
- **A CLI timeout stops what the CLI started.** `opencode plugin add` runs a package manager of its own; a timeout now
  ends the whole process tree (`taskkill /T` on Windows, the process group elsewhere), so nothing keeps installing after
  the timeout is reported.
- **Settings saved after reordering keys in the JSON editor are no longer refused** as "could not be applied exactly".
  JSON values are compared whatever order their keys are in, also for `const`, `enum` and the editors' change checks.
- **Idle updates keep their schedule after a pass fails.** An unexpected error ended them until Desktop restarted; it is
  now logged and the pass is tried again 15 minutes later.

## 1.1.1

Wide-mode compatibility, on top of 1.1.0.

### Fixed

- **Discover's grid no longer leaves holes on wide pages.** Each chunk of 12 cards is a grid of its own, so with eight
  columns every chunk ended in a row of four and four empty cells (and five or seven columns did the same). A grid chunk
  is now a whole number of rows, from the column count read from the width of the results box.

### Added

- **The page says it copes with a wide layout.** The page root carries `data-wide-mode`, the opt-in a layout enhancer such
  as Wide Mode looks for. It does nothing on its own.
- **Cards can be asked to be larger.** The grid reads an optional `--wide-mode-card-min` property, set by a page layout
  enhancer such as Wide Mode, and uses it as the least card width (never so large that two columns stop fitting). Without
  the property the cards are 250px at the least, as before.

## 1.1.0 (unreleased)

The 1.0.x work, brought together, and the first stable release of the manager.

### Changed

- **The details dialog no longer says the package name twice.** An installed plugin shows only "Configured as
  <spec>"; the bare package name is shown when it is not installed.
- **The eye tilts to the right when clicked**, not the left.
- **README images from private or numeric hosts are refused.** The window requests README images itself, so an
  `https:` image could have named `localhost`, an IP address, a port, credentials or a local-network name. Those now
  stay placeholders.
- **A fresh install no longer brings the OpenCode SDK tree.** `@opencode/plugin` and `effect` are optional peers
  (OpenCode supplies both at run time), so installing the manager adds only itself and `jsonc-parser`. Socket's
  dependency report for 0.2.0-rc.2 listed a critical CVE, high and medium CVEs, shell and network access and a
  deprecated package, all from that tree. Verified by loading a peer-less install in an isolated Desktop.
- **The build's dependency tree is clean.** `overrides` raise `cross-spawn`, `glob`, `minimatch` and `tar` to patched
  releases; `npm audit` reports no advisories. The bundle is unchanged.
- **Security notes:** `SECURITY.md` added; the qualification record lists what was reviewed and what was not.
- **README rewritten** for the current interface, with new screenshots (Installed, Discover, details). The old
  light-theme screenshot is removed. `docs/architecture.md` and `docs/sources.md` now describe how README images load.

## 1.0.10 (unreleased)

### Changed

- **The text box that grows into the dialog has no solid fill**: it starts as an outline only and dissolves into the
  dialog's own surface. The icon's small box keeps its tint.
- **One divider style in the dialog.** The rules above the version row and the README, and the README's headings and
  horizontal rules, use the same soft-at-the-ends gradient rule as the card. That rule is a little fainter in the middle
  everywhere it appears.

## 1.0.9 (unreleased)

### Changed

- **The details dialog opens by merging boxes.** The icon and the text column start as small boxes at the card's size
  and position, grow together into the larger box, and the new rows (version, links, README) fade in line by line,
  faster than before. The text parts merge into one column rather than staying separate boxes.
- **The dialog closes the way it opened:** the box compacts back to the card it came from while its text fades.
- **Grid is the default layout**, and the list layouts on both tabs show the `@handle` or package name beside the
  figures. List rows are separate bordered boxes.
- **Installed cards no longer show the install location** under "Updated"; the tags already say it.
- **Smooth scrolling is apparent for wheel notches.** Only a wheel step of 20 px or more counts as a notch, so
  ordinary wheel input is smoothed and precision touchpad input is left alone.

### Maintenance

- Audit and refactor: `page.tsx` is split into `installed.tsx`, `discover.tsx` and a small shared `list.tsx`;
  unused imports, locals, translation keys (en and zh) and CSS rules are removed. Behaviour is unchanged.
- Self-update of the manager was exercised in the isolated profile (rc.1 to rc.2) and works.

## 1.0.8 (unreleased)

### Changed

- **The details dialog is the plugin's card, larger.** Its header has the same icon, resolved name, description, tag
  bubbles with the soft divider, category, figures and "Updated" row as the card, inside a box with the same inner
  glow in the category's colour. The version picker, links and README follow. The header is drawn from what the
  catalogue already said, so it is there at once while the package details load.
- **The dialog grows out of the card you clicked** instead of rising from the bottom: the box grows and moves from the
  card's place to its own, and the icon, name, description and tags travel from where they were on the card to where
  they sit in the dialog, fading in as they go. The description fades in line by line, and the README appears a block
  at a time, line by line. A dialog opened without a card still rises from the bottom. Reduced motion skips all of it.
- **README images now load.** Only from `https:` addresses, or from the package's own repository (relative paths are read
  from its raw files, and GitHub "blob" addresses become raw ones). They are fetched lazily, without a referrer, fade in
  once loaded, and keep their placeholder with the alternative text if they cannot be loaded. `http:`, `data:` and
  `file:` addresses are never loaded.
- **The "Updated" figure counts up more slowly** (1.7 seconds rather than 0.7).

## 1.0.7 (unreleased)

### Changed

- **Cards no longer grow while you scroll fast.** The "Updated" row, the tag row, the meta line and (on Installed) the
  description keep their place whether or not the catalogue data has arrived. When the publication date arrives, its
  number counts up to its value ("Updated 0 days ago" … "Updated 3 weeks ago") instead of the card resizing.
- **The eye tilts and blinks when clicked**: it tilts to one side and the open eye blinks shut and open again, with no
  squashing or pulsing.
- **The details dialog flows up from the bottom and grows as it settles.** It uses the `translate`, `scale` and
  `opacity` properties, so it stays centred by the host's own placement; reduced motion skips it.
- **More room between the description and the divider**, a subtler inner glow, and the update arrow is the same size
  as the eye.

## 1.0.6 (unreleased)

### Changed

- **Installed cards carry the same information as Discover cards**: the description, the generation, Desktop and health
  tags, the category with monthly downloads and stars, and "Updated …" (now capitalised) on a row of its own beneath
  them, on both tabs. The details come from the catalogue entry, which the signals lookup now returns with the
  repository address.
- **Scoped package names are resolved to plugin names**: `@plannotator/opencode` is shown as Plannotator,
  `@chenlongapps/opencode-token-usage` as Token Usage. A real catalogue title is kept; the package name stays in the
  tooltip.
- **The eye menu has shortcuts**: Install (or Uninstall, when it is installed) on Discover, Uninstall on Installed, and
  Go to source on both, which opens the repository and is disabled when none is known.
- **Clicking the eye leaves no box around it**; it pulses and winks instead. Keyboard focus still draws a ring.
- **The eye keeps its place beside the switch**: its box can no longer be squeezed by the flex row while it animates.
- **A faint divider** runs between the description and the tag bubbles, soft at the edges and strongest in the middle.
- **The inner shadow is larger and stronger**, and the amber glow on cards with an update is gone.
- **The update arrow is subtler**: smaller, less saturated, dimmer until pointed at.

## 1.0.5 (unreleased)

### Changed

- **The eye is the more-options menu.** The separate dots button is gone. The host's own menu button lies over the eye,
  invisible, so clicking the eye opens the menu, it takes the keyboard focus and is named for assistive technology, and
  the eye grows when pointed at. Installed cards keep their full menu; Discover cards get details (or the Git install),
  the plugin report and the package page.
- **The update arrow moved to the bottom right corner and was redrawn.** Fixed an asymmetry: the arrowhead was drawn
  with a dash pattern that cut its right arm short. The underscore beneath the arrow is gone, the shaft is longer, and
  its glow is removed.
- **A softer amber.** The colour is less intense and the ember at the bottom of a card with an update is about half as
  strong.

## 1.0.4 (unreleased)

### Changed

- **The eye and the update arrow are icons, not buttons.** The eye is only a picture and opens while the pointer is
  anywhere on the card (the card itself opens the details). The update arrow is a bare amber icon, no pill or box,
  that looks like it is downloading: a thickening runs down its shaft and into the arrowhead, faster while the card is
  hovered. Clicking it still starts the update; its tooltip names the version.
- **The update ember is more saturated and shorter**, and rises only a short way from the bottom of the card.
- **A parallax glow.** The inner glow has a darker inset shadow under it, and on hover both follow the pointer in
  opposite directions at different rates, so the card looks slightly layered.
- **The more-actions button grows.** While the pointer is on a card it swings between smaller and bigger; pointed at
  directly it grows to about one and a half times its size.
- **Installed and Discover share one look.** Installed cards now wear their plugin's category colour, show its category
  and last-updated date, show the same safety flags, and have the eye icon, as Discover cards do. A plugin the
  catalogue does not know keeps the neutral glow, and a failed plugin a red one.

## 1.0.3 (unreleased)

### Changed

- **The card controls moved to the corners.** View is an eye icon at the top right: shut until the pointer is on it,
  then the lid opens. On Installed, the on/off switch is at the top right, with an amber update arrow beside it that
  shows only the arrow until hovered, then says which version it installs. The more-actions menu is at the bottom right
  and swings gently between smaller and bigger like a pendulum, holding still under the pointer. A click anywhere on a
  card (not on a control, a text selection or a menu) opens its details.
- **An update waiting glows amber.** A soft ember grows from the bottom of the card and pulses slowly.
- **Smooth scrolling with a slight elastic end.** A mouse wheel eases to its target instead of jumping; a trackpad is
  left alone. Pushing past the top or bottom stretches the content a little against resistance, and it springs back
  when the wheel pauses or turns the other way. Keyboard, scrollbar and links still scroll the page itself.
- **More of the page eases:** banners slide in, tags, chips and messages fade or pop in, fields, tab buttons and icons
  ease on change, icons fade in when their image arrives. Everything stops under reduced motion.

## 1.0.2 (unreleased)

### Changed

- **Installed cards match Discover.** Same compact grid card, icon tile, tags and spacing. The category glow has no
  category to follow here, so Installed cards get a neutral glow, red for a plugin that failed.
- **Buttons are pinned to the bottom right of the card** on both tabs. A small action (View) shares the card's last
  line; the wider set on an installed card (update, switch, menu) gets a row of its own.
- **The update button no longer crowds the name.** It used to sit beside the name and squeeze it to a few letters; it
  now has room on its own row.
- **A uniform, fainter hover glow.** At rest the colour is a faint inset along the top edge; on hover or focus it
  becomes an even, soft glow all round.
- **Smooth transitions.** The glow, border and lift ease in and out, a tab fades in when shown, rows settle in as they
  are drawn, and icons and tags ease on hover. All of it is off under reduced motion.

## 1.0.1 (unreleased)

### Fixed

- **Black flash when opening the manager or switching tabs, and a list that snapped back to the top while scrolling.**
  Row icons and signals were read with `createResource`, and the host wraps plugin pages in a Suspense boundary: each
  pending read put the whole page back to its fallback, hiding the list and losing the scroll position. Reproduced in
  a harness (1,500 windowed rows under a Suspense boundary: the scroll position stayed at 0 and the content collapsed
  to the fallback), and gone with the fix (`createLookup`, a plain signal). A test now forbids `createResource` in the
  window. Both tabs also stay mounted once opened, so switching redraws nothing and Discover keeps its loaded list.

### Changed

- **Smaller cards.** The grid card is about half the height: a 36 px icon, the View button beside the name instead of a
  row of its own, two-line descriptions and a tighter meta line.
- **One Discover toolbar.** The heading row is gone. Search (which now says how many plugins it searches), a Filters
  menu (source, compatibility, installed filter, with a check on the current choice and a count of changed filters),
  Sort, Sources and Refresh share one row; where the source was fetched from is in the Refresh tooltip, and
  warnings still show as a banner. Export and Import sit in a menu on the Installed tab.
- **Category colour as an inset glow.** The coloured top line is replaced by a soft inset shadow in the category's
  colour, strongest along the top edge, that glows slightly when the card is hovered or focused.

## 1.0.0 (unreleased)

The 0.3.0–0.9.0 work below, built one version at a time, is the 1.0.0 feature set; this version adds no code beyond
them. It is **not published and not yet qualified in a real OpenCode Desktop**: the checks run are the unit and
integration tests, the typecheck and the build (`bun run check`), a Solid harness for the windowed list, a static
mock for the category line, and live calls for OpenDock avatars and row signals.

- Discover reaches past 50 plugins with infinite scroll and a windowed list (0.3.0–0.5.0).
- Plugin icons fall back to the owner's GitHub avatar read from the plugin's OpenDock page (0.6.0).
- Each card carries a faint category line instead of a coloured icon (0.7.0).
- Rows show deprecation, install scripts, archived state and upkeep (0.8.0), and the bridge forwards the search offset
  (0.8.1).
- Plugin sets can be exported and imported (0.9.0).

Known limits: OpenDock caps a request at 50 and has no offset, so its reach is wide but not guaranteed complete (the
list says so when it ends short); Installed rows have no category data, so no category line; browser find reaches only
drawn rows; the export and import dialogs, clipboard and file download have not been exercised inside Desktop.
Install instructions and `docs/release.md` still name 0.2.0-rc.2 until a release is approved.

## 0.9.0 (unreleased)

### Added

- **Export and import a plugin set.** **Export…** on the Installed tab shows the configured plugins as a small JSON
  file (format `opencode-extension-manager/plugin-set`, version 1) to copy or save: plugin specs and whether each is
  enabled, never options, settings or secrets. Local plugins and the manager itself are left out, and the dialog says
  how many. **Import…** reads a file or pasted text, lists what would be installed and what is already configured,
  and after one confirmation installs the missing plugins one at a time through the ordinary install paths, keeping a
  plugin disabled when the set says so. Reading is strict: 256 KiB and 500 plugin limits, a format marker, and every
  entry checked with the install path's own validators; a bad entry is listed and skipped, never run. Both buttons
  are shown for the global scope only.

## 0.8.1 (unreleased)

### Fixed

- **Infinite scroll reached the app only as far as the first page.** The bridge between the window and the main process
  dropped the `offset` field of a search request (its schema did not list it), so every page was asked for from the
  start and the list stopped at 50. Found by reading the contract before adding the next feature; unit tests that
  called the catalogue directly could not see it. A regression test now sends a request carrying every field through
  the contract's schema.

## 0.8.0

Builds on 0.7.0: what a row says about a plugin's safety and upkeep.

### Added

- **Safety signals on each row.** Rows now show, when known: **Deprecated** (npm deprecation message, or OpenDock's
  flag), **Archived**, **Install script** (the latest version runs `preinstall`, `install` or `postinstall`, with the
  script names in the tooltip) and **Not updated** (newest version older than a year). The meta line gains
  "updated 3 months ago". Signals are read per row, only once the row is drawn, four at a time, from the same caches
  as the details dialog. A source that does not answer leaves its fields blank; unknown is never shown as a problem.

## 0.7.0

Builds on 0.6.0's windowed list: browsing OpenDock by category.

### Added

- **Category chips.** The category menu is now a row of chips, each with its colour dot (the colour of the line on that
  category's boxes) and plugin count. Pick one to browse a category; "All categories" clears it.
- **Deeper reach inside a category.** When OpenDock caps a search at 50, the further pages now also split each
  category by OpenCode compatibility (V1, V2, Desktop) as well as by sort order, so a large category such as agents
  reaches far more of its plugins. With a compatibility filter chosen the list is already that part, and nothing
  more is added. A walk asks for at most 150 slices.
- **Honest end of list.** When OpenDock has returned everything it will for a search but holds more, the list ends
  with "That is all OpenDock returns for this search: N of M" and the advice to pick a category or narrow the search.

## 0.6.0

Builds on 0.5.0's icons: a long Discover list stays light.

### Added

- **Windowed Discover list.** Rows are drawn in chunks of 12; chunks far from the viewport are replaced by an empty
  box of the same height, so a list of thousands keeps a few dozen rows on the page and the scrollbar keeps its length.
  Icons are requested only for rows about to be seen. Checked with 3,000 rows in list and grid layouts, with a
  filter on, and while scrolling to both ends: 36–72 rows in the page, scroll length within 0.4%.
  Browser find and assistive technology reach only the rows drawn.

### Fixed

- Icon lookups run at most four at a time, so a fast scroll cannot flood OpenDock or GitHub.
- Concurrent icon lookups could overwrite each other's cache index and lose an icon; index writes are now serial,
  and a failed write no longer discards an image that was fetched and checked.

## 0.5.0

Builds on 0.4.0's filters. Adds real plugin icons and a cleaner look.

### Added

- **OpenDock icons.** A plugin without an icon of its own now shows the GitHub avatar OpenDock displays for it, read
  from its OpenDock page and refreshed daily, so a changed avatar follows. A package's own declared icon still wins.
  Requests go to opendock.net and GitHub's avatar host through the guarded fetch; the `icons` option turns them all off.
- **Category line.** Each box has a faint line along its top edge in its category's colour, firmer on hover or focus.

### Changed

- The icon tile is neutral: the category colour no longer tints the icon, so images and glyphs read the same everywhere.
- Quieter, roomier boxes: more padding, a soft hover wash on list rows, rounded first and last rows, no rule above
  the card actions, slightly larger icons and names.

## 0.4.0

Builds on 0.3.0's infinite scroll.

### Added

- **Installed filter in Discover.** A "Show" menu limits the list to plugins that are not installed yet, or to those
  that are, and remembers the choice. With a filter on, the list keeps loading pages until something matches, and the
  count reads "N+" while more may follow.
- **Spoken count.** Screen readers are told how many plugins are listed whenever the list grows or a filter changes.

## 0.3.0

### Added

- **Infinite scroll in Discover.** The list no longer stops at 50 plugins: the next page loads as you scroll, with a
  "Load more" button as the keyboard fallback. npm and added sources page through their full results.
  OpenDock's documented search returns at most 50 results per request and has no offset, so further pages are
  read as per-category and per-sort slices of the same search, without repeats. That reaches many times more of
  its 3,000+ plugins but not necessarily all of them; narrowing by search or category reaches the rest.

## 0.2.0-rc.2 (release candidate, unpublished)

Packaging and release-process changes only; the interface and behaviour are those of 0.2.0-rc.1.

### Changed

- Built and tested against `@opencode/plugin` 2.4.5 (was 2.4.4). The peer range stays `^2.4.4`, so 2.4.4 hosts
  remain supported. The type surface the manager uses is unchanged and the GUI bundle differs only in its version.
- Publishing runs in GitHub Actions with npm trusted publishing (OIDC). A qualify job installs with `npm ci`,
  checks, builds, packs and verifies the tarball on Linux without publishing rights; a separate, opt-in publish job
  publishes that exact tarball.

### Fixed

- The manifest no longer lists the package as a dependency of itself (added after 0.2.0-rc.1 and never published),
  and an obsolete install-script approval for it is gone.

## 0.2.0-rc.1 (release candidate, published 5 December 2026 under `next`)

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
