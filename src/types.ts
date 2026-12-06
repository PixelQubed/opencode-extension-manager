/**
 * Values that cross the IPC bridge between the window and the main process. The bridge validates them as JSON
 * (see contract.ts); these interfaces give both sides one shared shape.
 */
import type { Json, JsonSchema } from "./core/options"
import type { PinKind, SpecKind, VersionPolicy } from "./core/spec"

/** OpenCode compatibility as a catalogue or a manifest declares it. */
export type Generation = "v2" | "v1" | "both" | "unknown"

export interface Compatibility {
  readonly generation: Generation
  /** The package ships a `./gui-experimental` bundle for OpenCode Desktop. Undefined when not known. */
  readonly desktop?: boolean
  /** The `@opencode/plugin` range the package declares, when it declares one. */
  readonly sdkRange?: string
  /**
   * The verdict for the running OpenCode version.
   * - `compatible`: built for OpenCode V2 and, when it declares a range, the range admits this version.
   * - `range`: built for V2, but its declared SDK range excludes this version.
   * - `incompatible`: built for OpenCode V1 only.
   * - `unknown`: nothing says which generation it targets.
   */
  readonly verdict: "compatible" | "range" | "incompatible" | "unknown"
}

export type Health = "ok" | "warn" | "danger" | "unknown"

export interface CatalogueItem {
  readonly name: string
  readonly title: string
  readonly description: string
  readonly category: string
  readonly categoryLabel: string
  readonly stars?: number
  readonly downloadsMonth?: number
  readonly score?: number
  readonly health: Health
  readonly generation: Generation
  readonly desktop?: boolean
  readonly version?: string
  readonly published?: string
  readonly page: string
  /** The id of the source the item came from (`opendock`, `npm` or an added source). */
  readonly source: string
  /** Every source that lists it, with the version each names; set when sources were merged or for added sources. */
  readonly sources?: readonly { readonly id: string; readonly label: string; readonly version: string }[]
  /** The Git spec to install from, for a plugin a source lists from Git rather than npm. */
  readonly git?: string
}

export interface Category {
  readonly id: string
  readonly label: string
  readonly count: number
}

/** Where catalogue data came from, so the page never presents a fallback or a stale copy as live data. */
export interface Provenance {
  /** A source id, or `all` for the merged view. */
  readonly source: string
  /** Epoch milliseconds the data was fetched. */
  readonly fetchedAt: number
  /** True when served from cache after the live request failed. */
  readonly stale: boolean
  /** True when OpenDock failed and npm answered instead. */
  readonly fallback: boolean
  /** Why the preferred source failed; empty when it did not. */
  readonly error: string
}

export interface SearchInput {
  readonly query: string
  /** A source id, or `all` for every enabled source merged. */
  readonly source: string
  readonly category?: string
  readonly generation?: "v2" | "desktop"
  readonly sort?: "score" | "downloads" | "stars" | "trending" | "updated"
  readonly refresh?: boolean
  /** How many results the caller already has; the answer is the next page after them. */
  readonly offset?: number
}

export interface SearchResult {
  /** One page of results, starting at the request's `offset`. */
  readonly items: readonly CatalogueItem[]
  /** All matches when the source knows them; otherwise a lower bound (what has been found so far). */
  readonly total: number
  /** True when asking again with a larger `offset` can return more. */
  readonly hasMore: boolean
  readonly categories: readonly Category[]
  readonly provenance: Provenance
  /** Per source, for the merged view: what each contributed or why it failed. */
  readonly bySource?: readonly SourceStatus[]
}

/** What a list row can say about a plugin beyond the catalogue's own data; every field is empty when unknown. */
export interface PluginSignals {
  /** The npm deprecation message, or OpenDock's own flag worded plainly. */
  readonly deprecated: string
  /** Install-time scripts the latest version runs (`preinstall`, `install`, `postinstall`). */
  readonly installScripts: readonly string[]
  /** When the newest version was published (ISO), as OpenDock lists it. */
  readonly published: string
  readonly archived: boolean
  /** OpenDock's category of the plugin, so a configured plugin can wear its category's colour too; empty when unknown. */
  readonly category: string
  readonly categoryLabel: string
  /** What the plugin does: OpenDock's description, else the package's own; empty when unknown. */
  readonly description: string
  /** The source repository (an https address), from OpenDock or the package; empty when unknown. */
  readonly repository: string
  /** OpenDock's whole listing of the plugin, so a configured plugin can show what a catalogue row shows; null when not listed. */
  readonly listing: CatalogueItem | null
}

/** The answer to adding, editing or removing a source. */
export interface SourceEdited {
  readonly ok: boolean
  readonly error: string
  readonly sources: readonly SourceStatus[]
}

/** A Git spec and the commit its ref names now; `pinned` is empty when the host could not say. */
export interface GitPin {
  readonly spec: string
  readonly commit: string
  readonly pinned: string
}

/** A source as the page lists it, with the outcome of its last read. */
export interface SourceStatus {
  readonly id: string
  readonly kind: "opendock" | "npm" | "manifest" | "git"
  readonly label: string
  readonly url: string
  readonly enabled: boolean
  readonly builtin: boolean
  readonly local?: boolean
  /** Plugins it listed at the last read; undefined before one. */
  readonly count?: number
  /** Entries it listed that were not valid and were left out. */
  readonly skipped?: number
  readonly fetchedAt: number
  readonly stale: boolean
  readonly error: string
}

export interface VersionInfo {
  readonly version: string
  readonly published: string
  readonly deprecated: string
  readonly compatibility: Compatibility
}

export interface PackageDetail {
  readonly name: string
  readonly title: string
  readonly description: string
  readonly latest: string
  readonly versions: readonly VersionInfo[]
  readonly license: string
  readonly homepage: string
  readonly repository: string
  readonly npm: string
  readonly page: string
  readonly maintainers: readonly string[]
  readonly health: Health
  readonly healthReasons: readonly string[]
  readonly stars?: number
  readonly downloadsMonth?: number
  readonly deprecated: string
  readonly readme: string
  readonly readmeTruncated: boolean
  /** Catalogue data used, if any; the npm registry always supplies versions and the README. */
  readonly catalogue: boolean
  readonly error: string
}

/**
 * Runtime state, from the server's own `/api/plugin` report.
 * - `active`: loaded and running.
 * - `failed`: the server tried and reported an error.
 * - `disabled`: an enablement directive turns it off.
 * - `loading`: the server is installing or updating it, or a change made here has not been reported back yet.
 * - `missing`: configured but the server does not report it, and no change here is pending.
 * - `unknown`: the server could not be asked.
 */
export type RuntimeStatus = "active" | "failed" | "disabled" | "loading" | "missing" | "unknown"

export interface InstalledEntry {
  /** Stable key: `<file>#<index>`. */
  readonly key: string
  readonly file: string
  /** Empty for the global configuration; the project directory for an entry in a project's opencode.json(c). */
  readonly scope: string
  readonly spec: string
  readonly kind: SpecKind
  readonly name: string
  readonly pin: PinKind
  /** The version the spec names exactly, when it does. */
  readonly configured: string
  readonly hasOptions: boolean
  readonly id: string
  readonly status: RuntimeStatus
  /** The version the server reports loaded ("local" for a directory); empty when it does not report one. */
  readonly runtimeVersion: string
  /** The version OpenCode has on disk for this exact spec; empty when not found. */
  readonly installedVersion: string
  /**
   * Why a restart would help, empty when it would not:
   * - `stale`: a newer copy is installed than the server reports loaded, and nothing is updating it;
   * - `terminal`: changed here while terminal sessions may still run the code they started with (TUI plugins).
   */
  readonly restartReason: "" | "stale" | "terminal" | "settings"
  /**
   * - `opencode`: the spec is `latest` or a range, so OpenCode itself updates it about every 24 hours;
   * - `manager`: the owner asked this manager to update it when no session is running;
   * - `off`: it changes only when the owner asks.
   */
  readonly autoUpdate: "off" | "opencode" | "manager"
  readonly error: string
  /** The directive deciding the enabled state, as written; empty when none mentions the plugin. */
  readonly rule: string
  readonly features: readonly string[]
  /** OpenCode reports a newer version (official check). */
  readonly outdated: boolean
  /** Latest version on npm, when looked up. */
  readonly latest: string
  /** This manager itself; it cannot remove or disable itself. */
  readonly self: boolean
}

export interface ConfigFileState {
  readonly path: string
  readonly exists: boolean
  readonly hasPlugins: boolean
  readonly parseError: string
}

export interface RestartStatus {
  /** `waiting`: requested for when no session runs; `relaunching`: the app is quitting to start again. */
  readonly state: "idle" | "waiting" | "relaunching" | "failed"
  readonly requestedAt: number
  /** Sessions running when last checked. */
  readonly running: number
  /** Why it was requested: the owner, or after a change they confirmed. */
  readonly reason: string
  /** The background server is restarted too (`opencode service restart`), not only the app. */
  readonly server: boolean
  readonly error: string
}

export interface AutoUpdateStatus {
  readonly lastRun: number
  readonly lastResult: string
}

export interface ManagerState {
  /** Empty for the global view; a project directory when its entries are listed too. */
  readonly scope: string
  readonly restart: RestartStatus
  readonly autoUpdate: AutoUpdateStatus
  readonly files: readonly ConfigFileState[]
  readonly entries: readonly InstalledEntry[]
  /** Directives that are not packages, in order, with the file each sits in. */
  readonly rules: readonly { readonly file: string; readonly raw: string; readonly target: string; readonly negate: boolean }[]
  /** Where new directives and entries go. */
  readonly target: string
  readonly runtime: { readonly available: boolean; readonly error: string }
  readonly cli: { readonly available: boolean; readonly version: string }
  readonly opencodeVersion: string
}

export type Stage = "succeeded" | "failed" | "skipped" | "unchanged" | "unconfirmed"

/** Every mutation reports its command, config and runtime outcomes separately; `unconfirmed` is never success. */
export interface Mutation {
  readonly ok: boolean
  readonly message: string
  readonly stages: { readonly command: Stage; readonly config: Stage; readonly runtime: Stage }
  /** The CLI's or server's own words, trimmed, for the details disclosure. */
  readonly detail: string
  /** A spec the owner can return to, when the change can be reverted. */
  readonly revert: string
  readonly state: ManagerState
}

export interface UpdateCheck {
  readonly checkedAt: number
  readonly items: readonly { readonly key: string; readonly latest: string; readonly outdated: boolean; readonly error: string }[]
  readonly error: string
}

/** A configured plugin's options for the editor. Secrets arrive masked; `revealOptions` returns them on request. */
export interface OptionsInfo {
  readonly key: string
  readonly spec: string
  readonly file: string
  readonly scope: string
  readonly id: string
  readonly options: Json | undefined
  /** How many values are masked. */
  readonly secrets: number
  readonly schema?: JsonSchema
  /** Where the schema came from (`package.json` or a path in the package); empty when the package declares none. */
  readonly schemaSource: string
  readonly schemaError: string
  /** The installed copy the schema was read from; empty when it is not installed. */
  readonly installedVersion: string
  /** Earlier values, newest first, masked like `options`. */
  readonly history: readonly { readonly at: number; readonly options: Json | undefined }[]
  /** The plugin has a Desktop GUI, so the options it runs with can be confirmed from the server. */
  readonly gui: boolean
}

/** One scope of a plugin's own settings file: global, or one project. Values arrive masked like options. */
export interface SettingsScope {
  /** "" for global, `$OPENCODE_CONFIG_DIR` for the folder that variable names, else the project directory. */
  readonly scope: string
  readonly layer: "global" | "configDir" | "project"
  readonly file: string
  readonly exists: boolean
  /** The project's `.opencode` folder is above the project, so other projects share this file. */
  readonly shared: boolean
  readonly value: Json | undefined
  readonly secrets: number
  /** Why the file cannot be read as settings; a file that does not parse is never written. */
  readonly parseError: string
  /** What this scope inherits when it sets nothing: the schema's defaults, then the layers the plugin reads first. */
  readonly inherited: Json
  /**
   * Settings that files read after this one set again, so the value here may not be the one the plugin uses:
   * `adds` when the later file adds to a list rather than replacing it. `pointer` "" means the whole file.
   */
  readonly overriddenBy: readonly { readonly pointer: string; readonly scope: string; readonly adds: boolean }[]
  /** Scopes read after this one whose file does not parse, so what they override is unknown. */
  readonly unreadable: readonly string[]
  readonly history: readonly { readonly at: number; readonly value: Json | undefined }[]
}

export interface SettingsFile {
  readonly id: string
  readonly label: string
  readonly description: string
  readonly names: readonly string[]
  readonly merge: "deep" | "replace"
  readonly applies: "live" | "reload" | "restart"
  readonly appliesNote: string
  readonly schema?: JsonSchema
  readonly schemaSource: string
  readonly schemaError: string
  /**
   * How sure the `OPENCODE_CONFIG_DIR` layer is, for a plugin that reads it: "" confirmed by the server (or not
   * used); "window" taken from OpenCode Desktop's environment because the server could not be asked; "unknown" the
   * server could not be asked and Desktop has none; "server" the server reads a folder Desktop does not know.
   */
  readonly folderNote: "" | "window" | "unknown" | "server"
  /** That folder, when known. */
  readonly configDir: string
  readonly scopes: readonly SettingsScope[]
}

/** Everything the manager knows about configuring one plugin. */
export interface SettingsInfo {
  readonly key: string
  readonly spec: string
  readonly name: string
  readonly installedVersion: string
  readonly descriptor: {
    readonly source: "package" | "bundled" | ""
    readonly versions: string
    readonly verifiedVersion: string
    readonly verifiedOn: string
    readonly evidence: readonly string[]
    readonly documentation: string
    /** null when the installed version is unknown. */
    readonly covered: boolean | null
    readonly errors: readonly string[]
  }
  /** Why there is nothing to configure, when the descriptor says so. */
  readonly none: string
  readonly controls: string
  readonly environment: readonly { readonly name: string; readonly description: string; readonly values: readonly string[]; readonly secret: boolean; readonly read: string }[]
  /** The descriptor's inline-options target, when the plugin documents its options; null otherwise. */
  readonly optionsTarget: { readonly label: string; readonly description: string; readonly applies: string; readonly appliesNote: string } | null
  readonly files: readonly SettingsFile[]
}

/** What a version policy would write and run, before the owner confirms it. */
export interface PolicyPreview {
  readonly spec: string
  readonly policy: VersionPolicy
  /** The version OpenCode is expected to run after the change; empty when it cannot be predicted. */
  readonly predicted: string
  /** Where the prediction comes from: an installed copy, npm's latest, or the newest version in the range. */
  readonly basis: "installed" | "npm" | "range" | "exact" | ""
  readonly error: string
}
