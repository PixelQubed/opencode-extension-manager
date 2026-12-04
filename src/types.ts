/**
 * Values that cross the IPC bridge between the window and the main process. The bridge validates them as JSON
 * (see contract.ts); these interfaces give both sides one shared shape.
 */
import type { PinKind, SpecKind } from "./core/spec"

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
  readonly source: "opendock" | "npm"
}

export interface Category {
  readonly id: string
  readonly label: string
  readonly count: number
}

/** Where catalogue data came from, so the page never presents a fallback or a stale copy as live data. */
export interface Provenance {
  readonly source: "opendock" | "npm"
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
  readonly source: "opendock" | "npm"
  readonly category?: string
  readonly generation?: "v2" | "desktop"
  readonly sort?: "score" | "downloads" | "stars" | "trending" | "updated"
  readonly refresh?: boolean
}

export interface SearchResult {
  readonly items: readonly CatalogueItem[]
  readonly total: number
  readonly categories: readonly Category[]
  readonly provenance: Provenance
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
 * - `missing`: configured but the server does not report it (still installing, or not loaded).
 * - `unknown`: the server could not be asked.
 */
export type RuntimeStatus = "active" | "failed" | "disabled" | "missing" | "unknown"

export interface InstalledEntry {
  /** Stable key: `<file>#<index>`. */
  readonly key: string
  readonly file: string
  readonly spec: string
  readonly kind: SpecKind
  readonly name: string
  readonly pin: PinKind
  /** The version the spec names exactly, when it does. */
  readonly configured: string
  readonly hasOptions: boolean
  readonly id: string
  readonly status: RuntimeStatus
  readonly runtimeVersion: string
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

export interface ManagerState {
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
