/**
 * Catalogue access with caching and fallback.
 *
 * - Every answer is cached by request (memory and disk). A fresh entry is served without a request.
 * - When a refresh fails, a cached answer up to a week old is served and marked stale, with the failure reason.
 * - When OpenDock fails and nothing is cached, npm search answers instead, marked as a fallback.
 * - npm results get their compatibility from each package's latest manifest, so the compatibility filter works on
 *   both sources.
 * - Concurrent identical requests share one network call.
 * - Added sources (manifests and repositories) are read whole, cached per source and address, and searched here.
 *   One source failing never hides the others: the merged view says which source failed and why.
 */
import type { CatalogueItem, Category, PackageDetail, PluginSignals, Provenance, SearchInput, SearchResult, SourceStatus } from "../types"
import { fromCatalogue, fromManifest, merge } from "./compat"
import { type Fetch, SourceError, describe } from "./http"
import { limiter } from "./limit"
import { NPM_CHUNK, type NpmClient, type Packument } from "./npm"
import type { OpenDockCatalogue, OpenDockClient, OpenDockPlugin } from "./opendock"
import { BUILTIN_SOURCES, type SourceConfig, type SourceListing, matches, mergeListings, readSource, checkSource } from "./sources"

export interface CacheRecord {
  readonly at: number
  readonly value: unknown
}

/** Persistence for the cache; the main process backs it with a JSON file. */
export interface CacheStore {
  load(): Promise<Record<string, CacheRecord>>
  save(records: Record<string, CacheRecord>): Promise<void>
}

export const memoryStore = (): CacheStore => {
  let saved: Record<string, CacheRecord> = {}
  return { load: async () => saved, save: async (records) => void (saved = records) }
}

export interface CatalogueOptions {
  /** Serve without asking the network for this long. OpenDock refreshes its data daily. */
  readonly freshMs?: number
  /** Serve a stale answer after a failure for at most this long. */
  readonly keepMs?: number
  readonly maxEntries?: number
  readonly now?: () => number
  /** Used to read added sources. */
  readonly fetch?: Fetch
  /** Keep the multi-megabyte snapshot out of frequent per-package cache writes. */
  readonly snapshotStore?: CacheStore
  readonly localFetch?: Fetch
}

/** What the last read of a source found; kept in memory, so a restart shows cached counts without errors. */
interface LastRead {
  readonly count?: number
  readonly skipped?: number
  readonly fetchedAt: number
  readonly stale: boolean
  readonly error: string
}

interface Cached<T> {
  readonly value: T
  readonly at: number
  readonly stale: boolean
  readonly error: string
}

const HOUR = 60 * 60 * 1000

/** Results per page sent to the window. */
export const PAGE = 50
/** npm's ranking is read in chunks of this many raw results, and no deeper than this many chunks. */
const NPM_DEPTH = 20
const SNAPSHOT = "opendock:v1:catalog:en"

/** What one source found for a request, from its first result up to at least the wanted count. */
interface Collected {
  readonly items: CatalogueItem[]
  readonly total: number
  /** The source may hold results beyond `items`. */
  readonly more: boolean
  readonly categories: Category[]
  readonly provenance: Provenance
}

const keyOf = (item: CatalogueItem) => (item.git ?? item.name).toLowerCase()

class RequestCache {
  private records: Record<string, CacheRecord> | undefined
  private loading?: Promise<Record<string, CacheRecord>>
  private readonly inflight = new Map<string, Promise<Cached<unknown>>>()
  private readonly keep: number
  private readonly max: number
  private readonly now: () => number

  constructor(private readonly store: CacheStore, options: CatalogueOptions) {
    this.keep = options.keepMs ?? 7 * 24 * HOUR
    this.max = options.maxEntries ?? 400
    this.now = options.now ?? Date.now
  }

  peek<T>(key: string, ttl: number): T | undefined {
    const entry = this.records?.[key]
    return entry && this.now() - entry.at < ttl ? entry.value as T : undefined
  }

  private async table(): Promise<Record<string, CacheRecord>> {
    if (this.records) return this.records
    this.loading ??= this.store.load().catch(() => ({}))
    const table = await this.loading
    return this.records ??= table
  }

  private async persist(): Promise<void> {
    const table = await this.table()
    const keys = Object.keys(table)
    if (keys.length > this.max) {
      for (const key of keys.sort((a, b) => table[a]!.at - table[b]!.at).slice(0, keys.length - this.max)) delete table[key]
    }
    await this.store.save(table).catch(() => undefined)
  }

  async forget(key: string): Promise<void> {
    delete (await this.table())[key]
    await this.persist()
  }

  /** Clears cached answers so the next request asks the network. */
  async clear(): Promise<void> {
    this.records = {}
    this.loading = undefined
    await this.persist()
  }

  async cached<T>(key: string, ttl: number, refresh: boolean, load: () => Promise<T>): Promise<Cached<T>> {
    const table = await this.table()
    const hit = table[key]
    if (hit && !refresh && this.now() - hit.at < ttl) return { value: hit.value as T, at: hit.at, stale: false, error: "" }
    const pending = this.inflight.get(key)
    if (pending) return pending as Promise<Cached<T>>
    const run = (async (): Promise<Cached<T>> => {
      try {
        const value = await load()
        const at = this.now()
        table[key] = { at, value }
        await this.persist()
        return { value, at, stale: false, error: "" }
      } catch (error) {
        if (hit && this.now() - hit.at < this.keep) return { value: hit.value as T, at: hit.at, stale: true, error: describe(error) }
        throw error
      }
    })().finally(() => this.inflight.delete(key))
    this.inflight.set(key, run)
    return run
  }
}

export class Catalogue {
  private fresh: number
  private readonly cache: RequestCache
  private readonly snapshots: RequestCache
  private readonly fetchImpl: Fetch
  private readonly localFetch: Fetch
  private readonly reads = new Map<string, LastRead>()
  private readonly signalSlot = limiter(4)

  /** How long an answer is served without asking again; changed live from the manager's own options. */
  setFreshHours(hours: number): void {
    if (Number.isFinite(hours) && hours >= 1 && hours <= 72) this.fresh = hours * HOUR
  }

  constructor(
    private readonly opendock: OpenDockClient,
    private readonly npm: NpmClient,
    store: CacheStore,
    options: CatalogueOptions = {},
  ) {
    this.fresh = options.freshMs ?? 6 * HOUR
    this.cache = new RequestCache(store, options)
    this.snapshots = options.snapshotStore ? new RequestCache(options.snapshotStore, options) : this.cache
    this.fetchImpl = options.fetch ?? fetch
    this.localFetch = options.localFetch ?? this.fetchImpl
  }

  async clear(): Promise<void> {
    await this.cache.clear()
    if (this.snapshots !== this.cache) await this.snapshots.clear()
  }

  private compact(name: string) {
    return this.snapshots.peek<OpenDockCatalogue>(SNAPSHOT, this.fresh)?.plugins.find((row) => row.item.name === name)
  }

  private plugin(name: string, refresh: boolean) {
    return this.cache.cached(`opendock:v1:plugin:${name}`, this.fresh, refresh, () => this.opendock.plugin(name))
  }

  async avatar(name: string): Promise<string> {
    const row = this.compact(name)
    if (row) return row.avatar
    try {
      return (await this.plugin(name, false)).value.avatar
    } catch (error) {
      if (error instanceof SourceError && error.kind === "not-found") return ""
      throw error
    }
  }

  private async enrich(items: readonly CatalogueItem[], opencodeVersion: string): Promise<CatalogueItem[]> {
    const out = [...items]
    let cursor = 0
    const worker = async () => {
      while (cursor < out.length) {
        const index = cursor++
        const item = out[index]!
        try {
          const manifest = await this.cache.cached(`npm:manifest:${item.name}`, 24 * HOUR, false, () => this.npmManifest(item.name))
          const compat = fromManifest(manifest.value as never, opencodeVersion)
          out[index] = { ...item, generation: compat.generation, desktop: compat.desktop }
        } catch {
          // Unknown stays unknown; the details dialog asks again.
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(8, out.length) }, worker))
    return out
  }

  private async npmManifest(name: string): Promise<unknown> {
    return this.npm.latestManifest(name)
  }

  /**
   * Searches one source by id, or every enabled source with `all`. `sources` is the owner's list; without it only
   * the built-in sources are known.
   */
  async search(input: SearchInput, opencodeVersion: string, sources: readonly SourceConfig[] = BUILTIN_SOURCES): Promise<SearchResult> {
    const offset = Number.isFinite(input.offset) ? Math.max(0, Math.floor(input.offset!)) : 0
    // Sources are read from their first result up to the end of the requested page; each read is cached, so asking
    // for the next page repeats no network call for the pages before it.
    const want = offset + PAGE
    if (input.source === "all") return this.searchAll(input, opencodeVersion, sources, offset, want)
    const source = sources.find((candidate) => candidate.id === input.source)
    if (!source) throw new SourceError(input.source, "not-found", `There is no source "${input.source}". It may have been removed.`)
    if (!source.enabled) throw new SourceError(source.label, "invalid", `${source.label} is disabled. Enable it under Sources to search it.`)
    const found = await this.searchOne(source, input, opencodeVersion, want)
    this.note(source.id, found)
    return page(found, offset)
  }

  private note(id: string, result: Pick<Collected, "total" | "provenance">): void {
    const previous = this.reads.get(id)
    this.reads.set(id, {
      count: id === "opendock" || id === "npm" ? previous?.count : result.total,
      skipped: previous?.skipped,
      fetchedAt: result.provenance.fetchedAt,
      stale: result.provenance.stale,
      error: result.provenance.error,
    })
  }

  private async searchOne(source: SourceConfig, input: SearchInput, opencodeVersion: string, want: number): Promise<Collected> {
    if (source.kind === "opendock") return this.searchOpenDock(input, opencodeVersion, want)
    if (source.kind === "npm") return this.npmSearch(input, opencodeVersion, Boolean(input.refresh), want)
    return this.searchListing(source, input, opencodeVersion)
  }

  /** Every enabled source, merged; a failing source is reported in `bySource` and the rest still answer. */
  private async searchAll(input: SearchInput, opencodeVersion: string, sources: readonly SourceConfig[], offset: number, want: number): Promise<SearchResult> {
    const enabled = sources.filter((source) => source.enabled)
    const settled = await Promise.allSettled(enabled.map((source) => this.searchOne(source, { ...input, source: source.id }, opencodeVersion, want)))
    const lists: CatalogueItem[][] = []
    let more = false
    let known = 0
    const bySource: SourceStatus[] = []
    let categories: readonly Category[] = []
    let fetchedAt = 0
    let stale = false
    settled.forEach((outcome, index) => {
      const source = enabled[index]!
      if (outcome.status === "fulfilled") {
        this.note(source.id, outcome.value)
        // OpenDock answered with its npm fallback: npm is searched in its own right when enabled.
        const duplicate = outcome.value.provenance.fallback && enabled.some((other) => other.kind === "npm")
        if (!duplicate) lists.push(outcome.value.items.map((item) => ({ ...item, sources: item.sources ?? [{ id: source.id, label: source.label, version: item.version ?? "" }] })))
        if (source.kind === "opendock") categories = outcome.value.categories
        more ||= outcome.value.more
        known = Math.max(known, outcome.value.total)
        fetchedAt = Math.max(fetchedAt, outcome.value.provenance.fetchedAt)
        stale ||= outcome.value.provenance.stale
        bySource.push(this.statusOf(source))
      } else {
        const error = describe(outcome.reason)
        const previous = this.reads.get(source.id)
        this.reads.set(source.id, { ...previous, fetchedAt: previous?.fetchedAt ?? 0, stale: true, error })
        bySource.push(this.statusOf(source))
      }
    })
    const items = mergeListings(lists)
    const failed = bySource.filter((status) => status.error)
    const error = failed.length > 0 ? failed.map((status) => `${status.label}: ${status.error}`).join(" ") : ""
    if (lists.length === 0 && enabled.length > 0) throw new SourceError("Sources", "offline", `No source answered. ${error}`)
    // The union is at least as large as its largest source and as what has been merged so far.
    const found: Collected = {
      items,
      total: Math.max(items.length, known),
      more,
      categories: [...categories],
      provenance: { source: "all", fetchedAt, stale, fallback: false, error },
    }
    return { ...page(found, offset), bySource }
  }

  /** The status of each source as last read; reads nothing. */
  status(sources: readonly SourceConfig[]): SourceStatus[] {
    return sources.map((source) => this.statusOf(source))
  }

  private statusOf(source: SourceConfig): SourceStatus {
    const read = this.reads.get(source.id)
    return {
      id: source.id,
      kind: source.kind,
      label: source.label,
      url: source.url,
      enabled: source.enabled,
      builtin: source.builtin,
      local: source.local === true,
      count: read?.count,
      skipped: read?.skipped,
      fetchedAt: read?.fetchedAt ?? 0,
      stale: read?.stale ?? false,
      error: read?.error ?? "",
    }
  }

  /** The cache key of an added source: by id and address, so editing the address never serves the old listing. */
  private listingKey(source: SourceConfig): string {
    return `source:${source.id}:${source.url}:${source.local === true ? "local" : "public"}`
  }

  /** Reads an added source (cached); records its count, skipped entries and any failure. */
  async listing(source: SourceConfig, refresh: boolean): Promise<{ listing: SourceListing; at: number; stale: boolean; error: string }> {
    try {
      const problem = checkSource(source.kind, source.url, source.local)
      if (problem) throw new SourceError(source.label, "invalid", problem)
      const result = await this.cache.cached(this.listingKey(source), this.fresh, refresh, () => readSource(source, source.local ? this.localFetch : this.fetchImpl))
      this.reads.set(source.id, { count: result.value.plugins.length, skipped: result.value.skipped, fetchedAt: result.at, stale: result.stale, error: result.error })
      return { listing: result.value, at: result.at, stale: result.stale, error: result.error }
    } catch (error) {
      const previous = this.reads.get(source.id)
      this.reads.set(source.id, { ...previous, fetchedAt: previous?.fetchedAt ?? 0, stale: true, error: describe(error) })
      throw error
    }
  }

  /** Reads a source again now and returns its status; a failure is in the status, not thrown. */
  async refreshSource(source: SourceConfig): Promise<SourceStatus> {
    if (source.builtin) {
      await this.search({ query: "", source: source.id, refresh: true }, "", [{ ...source, enabled: true }]).catch(() => undefined)
    } else {
      await this.listing(source, true).catch(() => undefined)
    }
    return this.statusOf(source)
  }

  /** Forgets a removed or re-addressed source's cached listing and status. */
  async forget(source: SourceConfig): Promise<void> {
    this.reads.delete(source.id)
    await this.cache.forget(this.listingKey(source))
  }

  private async searchListing(source: SourceConfig, input: SearchInput, opencodeVersion: string): Promise<Collected> {
    const read = await this.listing(source, Boolean(input.refresh))
    // Source labels can change while the listing remains cached. The current owner-controlled label is
    // authoritative for provenance, including install confirmations.
    let items: CatalogueItem[] = read.listing.plugins.map(({ item }) => ({
      ...item,
      sources: item.sources?.map((listed) => listed.id === source.id ? { ...listed, label: source.label } : listed),
    })).filter((item) => matches(item, input.query))
    if (input.category) items = items.filter((item) => item.categoryLabel.toLowerCase() === input.category!.toLowerCase())
    // npm entries learn their compatibility from npm, as npm search results do; Git entries stay unknown.
    const npmItems = await this.enrich(items.filter((item) => !item.git), opencodeVersion)
    const byName = new Map(npmItems.map((item) => [item.name, item]))
    items = items.map((item) => byName.get(item.name) ?? item)
    if (input.generation === "v2") items = items.filter((item) => item.generation === "v2" || item.generation === "both")
    if (input.generation === "desktop") items = items.filter((item) => item.desktop)
    // An added source is read whole, so every page is a slice of the same list.
    return {
      items,
      total: items.length,
      more: false,
      categories: [],
      provenance: { source: source.id, fetchedAt: read.at, stale: read.stale, fallback: false, error: read.error },
    }
  }

  /** Keep the server ranking for best match and as a stable tie-breaker for the other sorts. */
  private async searchOpenDock(input: SearchInput, opencodeVersion: string, want: number): Promise<Collected> {
    const refresh = Boolean(input.refresh)
    let snapshot: Cached<OpenDockCatalogue>
    try {
      snapshot = await this.snapshots.cached(SNAPSHOT, this.fresh, refresh, () => this.opendock.catalogue())
    } catch (error) {
      const fallback = await this.npmSearch(input, opencodeVersion, refresh, want)
      return { ...fallback, provenance: { ...fallback.provenance, fallback: true, error: describe(error) } }
    }
    const { plugins, categories } = snapshot.value
    const items = plugins.filter(({ item, keywords }) => {
      if (input.category && item.category !== input.category) return false
      if (input.generation === "v2" && item.generation !== "v2" && item.generation !== "both") return false
      if (input.generation === "desktop" && !item.desktop) return false
      return matches(item, input.query, keywords)
    }).map(({ item }) => item)
    let { stale, error } = snapshot
    if (input.sort === "downloads") items.sort((a, b) => (b.downloadsMonth ?? -1) - (a.downloadsMonth ?? -1))
    if (input.sort === "stars") items.sort((a, b) => (b.stars ?? -1) - (a.stars ?? -1))
    if (input.sort === "updated") items.sort((a, b) => (b.published ?? "").localeCompare(a.published ?? ""))
    if (input.sort === "trending") {
      try {
        const trends = await this.cache.cached("opendock:v1:trending", this.fresh, refresh, () => this.opendock.trending())
        const rank = new Map(trends.value.map((name, index) => [name, index]))
        items.sort((a, b) => (rank.get(a.name) ?? rank.size) - (rank.get(b.name) ?? rank.size))
        stale ||= trends.stale
        error ||= trends.error
      } catch (cause) {
        error ||= `Trending unavailable, showing OpenDock ranking. ${describe(cause)}`
      }
    }
    const provenance: Provenance = { source: "opendock", fetchedAt: snapshot.at, stale, fallback: false, error }
    return { items, total: items.length, more: false, categories, provenance }
  }

  /**
   * npm's ranking is read in chunks of 250 raw results. Each chunk is checked for compatibility, filtered and sorted
   * on its own, so results already shown never move when the next chunk arrives.
   */
  private async npmSearch(input: SearchInput, opencodeVersion: string, refresh: boolean, want: number): Promise<Collected> {
    const query = input.query.trim().toLowerCase()
    const items: CatalogueItem[] = []
    const seen = new Set<string>()
    let exhausted = false
    let fetchedAt = 0
    let stale = false
    let error = ""
    for (let chunk = 0; chunk < NPM_DEPTH && items.length < want; chunk++) {
      const from = chunk * NPM_CHUNK
      let result: Cached<Awaited<ReturnType<NpmClient["search"]>>>
      try {
        // The first chunk keeps its earlier cache key, so saved answers still serve.
        result = await this.cache.cached(from === 0 ? `npm:search:${query}` : `npm:search:${query}:${from}`, this.fresh, refresh && chunk === 0, () => this.npm.search(input.query, NPM_CHUNK, from))
      } catch (failure) {
        if (items.length <= want - PAGE) throw failure
        break
      }
      fetchedAt = chunk === 0 ? result.at : fetchedAt
      stale ||= result.stale
      error ||= result.error
      let found = await this.enrich(result.value.items, opencodeVersion)
      if (input.generation === "v2") found = found.filter((item) => item.generation === "v2" || item.generation === "both")
      if (input.generation === "desktop") found = found.filter((item) => item.desktop)
      if (input.sort === "downloads") found = [...found].sort((a, b) => (b.downloadsMonth ?? -1) - (a.downloadsMonth ?? -1))
      if (input.sort === "updated") found = [...found].sort((a, b) => (b.published ?? "").localeCompare(a.published ?? ""))
      for (const item of found) if (!seen.has(keyOf(item))) (seen.add(keyOf(item)), items.push(item))
      // A short chunk, or one that reaches the number npm matched, is the end of the ranking.
      if (result.value.raw < NPM_CHUNK || (result.value.available > 0 && from + NPM_CHUNK >= result.value.available)) {
        exhausted = true
        break
      }
    }
    return {
      items,
      total: items.length,
      more: !exhausted || items.length > want,
      categories: [],
      provenance: { source: "npm", fetchedAt, stale, fallback: false, error },
    }
  }

  /**
   * Package details. npm is required (versions, manifests, README); OpenDock adds health, stars and categories when it answers.
   */
  async detail(name: string, opencodeVersion: string, refresh = false): Promise<PackageDetail> {
    const [npm, dock] = await Promise.allSettled([
      this.cache.cached(`npm:packument:${name}`, 30 * 60 * 1000, refresh, () => this.npm.packument(name, opencodeVersion).then(serialise)),
      this.plugin(name, refresh),
    ])
    const catalogue = dock.status === "fulfilled" ? dock.value.value : undefined
    if (npm.status === "rejected") {
      const reason = npm.reason instanceof SourceError ? npm.reason.message : describe(npm.reason)
      return emptyDetail(name, catalogue, reason)
    }
    const pack = npm.value.value as SerialPackument
    // A missing README must never hide versions or block the install dialogue.
    const fallback = !pack.readme.trim() && catalogue
      ? await this.cache.cached(`npm:readme:${name}@${pack.latest}`, 24 * HOUR, refresh,
        () => this.npm.publishedReadme(name, pack.latest)).catch(() => undefined)
      : undefined
    const catalogueCompat = catalogue ? fromCatalogue(catalogue.item.generation, catalogue.item.desktop, opencodeVersion) : undefined
    return {
      name,
      title: catalogue?.item.title || name,
      description: pack.description || catalogue?.item.description || "",
      latest: pack.latest,
      versions: pack.versions.map((version) => ({ ...version, compatibility: merge(version.compatibility, catalogueCompat) })),
      license: pack.license || catalogue?.license || "",
      homepage: pack.homepage || catalogue?.homepage || "",
      repository: pack.repository || catalogue?.repository || "",
      npm: `https://www.npmjs.com/package/${name}`,
      page: catalogue?.item.page ?? "",
      maintainers: pack.maintainers,
      health: catalogue?.item.health ?? "unknown",
      healthReasons: catalogue?.healthReasons ?? [],
      stars: catalogue?.item.stars,
      downloadsMonth: catalogue?.item.downloadsMonth,
      deprecated: pack.deprecated,
      readme: fallback?.value.text || pack.readme,
      readmeTruncated: fallback?.value.truncated ?? pack.readmeTruncated,
      catalogue: Boolean(catalogue),
      error: "",
    }
  }

  /**
   * What a list row can say about a plugin: deprecation and install scripts from npm's latest manifest, archived and
   * the latest update from OpenDock. Each part is optional: one source failing leaves its fields empty, and
   * the answers share the caches the details dialog uses. At most four lookups run at once.
   */
  async signals(name: string, refresh = false): Promise<PluginSignals> {
    return this.signalSlot(async () => {
      const compact = !refresh ? this.compact(name) : undefined
      const [npm, dock] = await Promise.allSettled([
        this.cache.cached(`npm:safety:${name}`, 24 * HOUR, refresh, () => this.npm.safety(name)),
        compact ? undefined : this.plugin(name, refresh),
      ])
      const safety = npm.status === "fulfilled" ? npm.value.value : undefined
      const detail = dock.status === "fulfilled" ? dock.value?.value : undefined
      const plugin = detail ?? compact
      const newest = (detail?.recentVersions ?? []).map((version) => version.published).filter((date) => !Number.isNaN(Date.parse(date))).sort().at(-1)
      return {
        deprecated: safety?.deprecated || (plugin?.deprecated ? "OpenDock marks this plugin as deprecated." : ""),
        installScripts: safety?.installScripts ?? [],
        published: newest ?? plugin?.item.published ?? "",
        archived: plugin?.archived === true,
        category: plugin?.item.category ?? "",
        categoryLabel: plugin?.item.categoryLabel ?? "",
        description: plugin?.item.description || safety?.description || "",
        repository: detail?.repository || safety?.repository || "",
        listing: plugin?.item ?? null,
      }
    })
  }

  /** Latest npm version for an update check; cached briefly so a page refresh does not ask again. */
  async latest(name: string, refresh = false): Promise<string> {
    return (await this.cache.cached(`npm:latest:${name}`, 30 * 60 * 1000, refresh, () => this.npm.latest(name))).value
  }
}

type SerialPackument = Omit<Packument, "manifests">

/** The cache stores JSON: manifests are only needed while building the versions list. */
function serialise(packument: Packument): SerialPackument {
  const { manifests: _manifests, ...rest } = packument
  return rest
}

function emptyDetail(name: string, catalogue: OpenDockPlugin | undefined, error: string): PackageDetail {
  return {
    name,
    title: catalogue?.item.title || name,
    description: catalogue?.item.description ?? "",
    latest: catalogue?.item.version ?? "",
    versions: [],
    license: catalogue?.license ?? "",
    homepage: catalogue?.homepage ?? "",
    repository: catalogue?.repository ?? "",
    npm: `https://www.npmjs.com/package/${name}`,
    page: catalogue?.item.page ?? "",
    maintainers: [],
    health: catalogue?.item.health ?? "unknown",
    healthReasons: catalogue?.healthReasons ?? [],
    stars: catalogue?.item.stars,
    downloadsMonth: catalogue?.item.downloadsMonth,
    deprecated: "",
    readme: "",
    readmeTruncated: false,
    catalogue: Boolean(catalogue),
    error,
  }
}

/** The page of a collected result that starts at `offset`. */
function page(found: Collected, offset: number): SearchResult {
  const end = offset + PAGE
  return {
    items: found.items.slice(offset, end),
    total: found.total,
    hasMore: found.items.length > end || found.more,
    categories: found.categories,
    provenance: found.provenance,
  }
}
