# Plugin sources

Discover searches **sources**. Open **Sources…** under Discover to see them, add your own, or switch them off.

| Kind | What it is | Added by |
| --- | --- | --- |
| OpenDock | The full ranked catalogue from the public OpenDock API | Built in; can be disabled |
| npm | npm registry search for OpenCode plugins | Built in; can be disabled |
| Manifest | A JSON catalogue file at an `https://` address | You |
| Git | A GitHub or GitLab repository | You |

**All sources** searches every enabled source and merges the results (see [Merging](#merging)).

## Built-in sources

| Source | Used for | Notes |
| --- | --- | --- |
| [OpenDock public API](https://www.opendock.net/market#public-api) | Ranked list, categories, compatibility and health | Discover reads `GET /api/v1/catalog?locale=en`. Details use `GET /api/v1/plugin?name=<encoded-package-name>`. Neither needs an API key. |
| npm registry | npm search, versions, manifests, READMEs | Compatibility comes from each package's manifest: a dependency on `@opencode/plugin` means V2, `@opencode-ai/plugin` means V1, and a `./gui-experimental` export means it has a Desktop GUI. |

### Searching OpenDock

Discover downloads the compact list once and searches names, titles, descriptions and keywords locally. Each word
must match. **Best match** keeps OpenDock’s ranking. You can filter by category or compatibility and sort the whole
result by stars, monthly downloads or last update. Discover shows 50 entries at a time as you scroll.

**Trending** also requests `GET /api/v1/search?sort=trending&limit=100`. Matching entries in that ranking come first.
The remaining matches keep their catalogue order. If the ranking is unavailable the catalogue still works.

Opening a plugin sends its package name to OpenDock and npm. A row can also request details when it has no fresh
catalogue entry. The manager checks versions and reads the README from npm. If public npm metadata
omits the README for an OpenDock plugin, the manager requests `README.md` from jsDelivr using the package name and
exact latest npm version. Custom registries skip that fallback. The manager ignores installation commands supplied
by the catalogue. npm search, including the fallback when OpenDock is unavailable, sends your query to the registry.

## What adding a source does, and does not do

Adding a source **only reads a list**:

- Remote sources use HTTPS and public network addresses. A manifest on `localhost`, `127.0.0.1` or `[::1]` can use HTTP or HTTPS only after explicitly enabling **Allow this loopback catalogue on this computer** for that source. Existing local sources need this opt-in when edited.
- A reply is limited to 1 MiB and 1000 plugins. Catalogue redirects are refused before following them; use the final address directly.
- It never clones a repository, runs a script or installs anything. Nothing it lists is installed until you choose a plugin and confirm.
- Remote catalogue, npm, Git metadata and repository-status requests resolve their hostname once, reject private, loopback, link-local, reserved and mixed DNS answers, and connect to the validated address. Redirects and proxy use are not supported. An explicit local exception is restricted to the exact loopback host and address; it does not extend to remote catalogues. The policy classifies standard IP ranges; unusual routing or tunnels that make public addresses reach internal services require separate network isolation.
- Package READMEs are rendered from a parsed tree, never as HTML: raw HTML is reduced to text, images load only from `https:` addresses (or from the package's own GitHub or GitLab repository, for relative paths), lazily and without a referrer, and fall back to a placeholder when they fail. Links open only when clicked, in the system browser, and only to web addresses. Untrusted Markdown can therefore cause image requests to the hosts it names, and nothing else in the background. Catalogue text and version claims remain untrusted; listing a package does not verify its identity or safety. Review links and installation targets before opening or confirming them.
- Addresses containing a user name or password are refused. The address is stored and requested as entered, including its query string: do not put tokens or other secrets in it. The manager provides no separate authentication for private repositories or catalogues.
- The stored list holds only each source's address, name, on/off state and explicit loopback permission, in the manager's plugin storage. Listings are cached with the catalogue cache (`<XDG_CACHE_HOME or ~/.cache>/opencode/extension-manager/catalogue.json`).

Removing a source stops Discover listing its plugins. Plugins already installed from it stay installed: a source only lists plugins, it does not own them.

## Installing from a source

Every install asks first and names the sources that list the plugin.

**npm packages** open the usual details dialog, with versions and compatibility read from npm.

- The confirmation names the listing sources.
- When the current result is listed only by sources you added, the confirmation shows a warning. Other catalogues may not have been searched, so absence from this view does not establish that they do not list the package.

**Git plugins** open a dialog that shows the exact spec OpenCode will be given.

- The manager asks the host (GitHub's or GitLab's public API) which commit the ref names now, and offers to pin the install to that commit.
- A pinned spec (`github:owner/repo#<40-hex commit>`) never updates by itself.
- An unpinned spec can resolve to a different commit later. Branch references may update automatically; a bare Git spec follows its installed copy until an update. The dialog warns about the moving reference.
- When the host cannot say which commit it is (because of a rate limit, a private repository or another host), the install follows the ref as written, and the dialog says so.
- Installing runs `opencode plugin add <spec>`. Only GitHub and GitLab specs are accepted.

## Manifest format, version 1

```json
{
  "opencodeCatalogue": 1,
  "name": "Team plugins",
  "plugins": [
    { "npm": "opencode-example", "version": "1.2.0", "title": "Example", "description": "What it does", "homepage": "https://example.com", "category": "Tools" },
    { "git": "github:owner/repo#v1.0.0", "title": "From Git", "description": "Installed from the repository" }
  ]
}
```

- `opencodeCatalogue` must be `1`, and `plugins` must be a list. A document without these is refused as a whole.
- Each plugin has exactly one of the following:
  - `npm`: a valid package name. `version` is the version the source recommends; it is shown, and the details dialog still offers every published version.
  - `git`: a Git spec OpenCode accepts. GitHub and GitLab specs can be installed from the manager.
- `title`, `description` and `category` are optional text and are trimmed to a sensible length. `homepage` and `repository` are used only when they are `https://` links.
- Invalid entries are skipped and counted. The Sources dialog shows how many were left out.
- Unknown fields are ignored, so the format can grow without breaking older readers.

### Git sources

For a repository, the manager reads `opencode-catalogue.json` at the repository root.

- If that file exists, it is read as a manifest.
- Otherwise, `package.json` at the root makes the repository itself a single plugin, installed from Git.
- Add `#branch` or `#tag` to the address to read another ref.

The files are read from `raw.githubusercontent.com` or `gitlab.com/<project>/-/raw/<ref>/`.

## Merging

**All sources** merges entries for the same plugin into one row:

- npm packages are matched by package name.
- Git plugins are matched by spec.

The merged row keeps every source that lists the plugin, with the version each names ("Listed by OpenDock (1.2.0), Team plugins (1.1.0)"). When the versions differ, the details dialog says so.

Text comes from the first source that has it: OpenDock, then npm, then added sources in the order they were added.

If one source fails, the others still answer. The footer names the source that failed and gives the reason.

## Caching and errors

- Answers are cached in memory and under `<XDG_CACHE_HOME or ~/.cache>/opencode/extension-manager/`. The full OpenDock list is in `opendock-v1.json` and other answers are in `catalogue.json`.
- A listing is served from cache for 6 hours (the manager's `catalogueHours` option, 1–72).
- **Refresh** (or the refresh button on a source) reads it again.
- When a read fails, a cached listing up to a week old is served and marked stale, with the reason.
- If OpenDock cannot be reached and nothing is cached, npm search answers instead, marked as a fallback.
- The provenance line under the results shows whether an answer is fresh, stale or a fallback.
- Each source keeps its own error. Errors name the cause:
  - offline or no answer;
  - timeout;
  - HTTP status;
  - not found;
  - not a catalogue;
  - too large.
- A source's cache is keyed by its address, so editing the address never serves the old listing.

## Provider interface (for contributors)

A provider turns a source into catalogue items. The OpenDock client is in `src/core/opendock.ts`. Source handling and caching live in `src/core/sources.ts` and `src/core/catalogue.ts`.

```ts
// src/core/sources.ts
interface SourceConfig { id; kind: "opendock" | "npm" | "manifest" | "git"; label; url; enabled; builtin; addedAt }
readSource(source: SourceConfig, fetch): Promise<{ plugins: { item: CatalogueItem; install: InstallTarget }[]; skipped: number; name: string }>
checkSource(kind, url): string                 // "" when the address can be added
resolveCommit(spec, fetch): Promise<string>    // "" when the host cannot say

// src/core/catalogue.ts
Catalogue.search(input /* source: id | "all" */, opencodeVersion, sources)
Catalogue.listing(source, refresh)             // cached read with a stale fallback
Catalogue.status(sources)                      // last outcome per source, reads nothing
```

To add a kind of source:

1. Add the kind to `SourceKind` and to `checkSource`.
2. Read it in `readSource`. Return items with `source` set to the source id and `sources: [{ id, label, version }]`. Return `git` for plugins installed from Git.
3. Add its label to the `sources.kind.*` strings.

The rules every provider must keep:

- Read only.
- Size-limited.
- No credentials.
- Never install or run anything.
