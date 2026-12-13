# Getting started

[Install the manager](install.md) and restart OpenCode. Run `/extensions` in the terminal or open
**Settings → Plugin manager** on Desktop.

## Terminal Menu

In the terminal, use `/extensions` or choose **Extension Manager** in the command palette.
Click **Installed** or **Discover**, or switch tabs with Tab or the Left and Right arrows.
Press **/** to filter the selected tab. Use Up and Down to move, Enter to see details and Esc to
go back. Press **R** to refresh.

**Installed** shows external plugins reported by the connected server. Active and Failed refer to
the server. Available parts describe what a package provides. Press **N** or run `/plugins` to
inspect the actual TUI state and use OpenCode's native controls.

**Discover** waits for Enter or Refresh before requesting the public OpenDock catalogue. The
search stays local. Offline mode disables catalogue requests. The menu is read-only. Use Desktop
for package changes.

## The Desktop page

- **Installed** lists what the config holds, with the configured version or pin and the observed runtime status. The
  switch on a card turns the plugin on or off; the arrow beside it appears when an update is waiting. The eye on any
  card opens its menu: install or uninstall, details, report, the package page and the source repository.
- **Discover** searches the selected catalogue. Click a card for its details, then **Plugin report** for compatibility,
  conflicts, maintenance and alternatives.
- **Restart OpenCode** at the top relaunches Desktop so that changes load. It refuses while a session is running.
- **Check for updates** only reports; **Update all** confirms the whole list once and applies the updates one at a time.

![Installed plugins in the grid view](screenshots/installed.jpg)

## What you can do

- **Discover** plugins through OpenDock's catalogue or npm search, with infinite scroll over a windowed list, category
  chips, and filters for compatibility, source and installed state. Each card shows the plugin's name, description,
  generation and health tags, category, monthly downloads, stars and when it was last updated.
- **Read a plugin's details** in a dialog that grows out of the card you clicked: per-version compatibility, links,
  maintainers, licence and the package's README, including its images.
- **Install, change version, update, remove, enable and disable** plugins, each with a confirmation that names the exact
  package and version, and each reporting what the command, the config and the runtime did.
- **See each plugin's real status** (active, failed, disabled, missing or unknown), the version configured, the version
  installed and the version loaded.
- **Open [reports](intelligence.md)** on compatibility, conflicts, maintenance and ranked alternatives, with the evidence
  and its limits.
- **Set version policies** (exact pin, unpinned, `@latest`, range) with a preview of what OpenCode is expected to run,
  and opt in to updates while no session is running, per plugin.
- **Edit a plugin's [settings](configuration.md)** through a generated form for its inline options, or its own settings
  file where a verified descriptor exists.
- **Export and import** the configured plugins as a plugin set (specs and enabled state only, never settings or
  secrets) and install a set on another machine after you confirm.
- **Install from Git** (GitHub or GitLab, pinned to a commit) and add [catalogue sources](sources.md) of your own.

Grid is the default layout; list is one click away. Desktop remembers the layout, filters, source and sort order in the
current profile. The interface is English with a partial Simplified Chinese catalogue, follows the light and dark
themes, supports keyboard operation, and stops its animations under reduced motion.

![Discover tab with OpenDock results](screenshots/discover.jpg)

![The details dialog](screenshots/details.jpg)

## Settings

**⋯ → Settings…** on the manager's own row edits [its options](configuration.md#the-managers-own-options). On any other
plugin it shows where that plugin keeps its settings.

![The manager's own settings, generated from its declared options schema](screenshots/settings.jpg)

## Turning it off

**⋯ → Turn off or remove…** on the manager's own row offers each choice with its way back. See
[Remove](install.md#remove).
