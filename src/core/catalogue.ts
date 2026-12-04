/**
 * Catalogue access with caching and fallback.
 *
 * - Every answer is cached by request (memory and disk). A fresh entry is served without a request.
 * - When a refresh fails, a cached answer up to a week old is served and marked stale, with the failure reason.
 * - When OpenDock fails and nothing is cached, npm search answers instead, marked as a fallback.
 * - npm results get their compatibility from each package's latest manifest, so the compatibility filter works on
 *   both sources.
 * - Concurrent identical requests share one network call.
 */
import type { CatalogueItem, Category, PackageDetail, Provenance, SearchInput, SearchResult } from "../types"
import { fromCatalogue, fromManifest, merge } from "./compat"
import { SourceError, describe } from "./http"
import type { NpmClient, Packument } from "./npm"
import type { OpenDockClient, OpenDockPlugin } from "./opendock"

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
}

interface Cached<T> {
  readonly value: T
  readonly at: number
  readonly stale: boolean
  readonly error: string
}

const HOUR = 60 * 60 * 1000

export class Catalogue {
  private records: Record<string, CacheRecord> | undefined
  private readonly inflight = new Map<string, Promise<Cached<unknown>>>()
  private readonly fresh: number
  private readonly keep: number
  private readonly max: number
  private readonly now: () => number

  constructor(
    private readonly opendock: OpenDockClient,
    private readonly npm: NpmClient,
    private readonly store: CacheStore,
    options: CatalogueOptions = {},
  ) {
    this.fresh = options.freshMs ?? 6 * HOUR
    this.keep = options.keepMs ?? 7 * 24 * HOUR
    this.max = options.maxEntries ?? 400
    this.now = options.now ?? Date.now
  }

  private async table(): Promise<Record<string, CacheRecord>> {
    if (!this.records) {
      try {
        this.records = await this.store.load()
      } catch {
        this.records = {}
      }
    }
    return this.records
  }

  private async persist(): Promise<void> {
    const table = await this.table()
    const keys = Object.keys(table)
    if (keys.length > this.max) {
      for (const key of keys.sort((a, b) => table[a]!.at - table[b]!.at).slice(0, keys.length - this.max)) delete table[key]
    }
    await this.store.save(table).catch(() => undefined)
  }

  /** Clears cached answers so the next request asks the network. */
  async clear(): Promise<void> {
    this.records = {}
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

  async categories(refresh = false): Promise<Category[]> {
    return (await this.cached("opendock:categories", 24 * HOUR, refresh, () => this.opendock.categories())).value
  }

  private async enrich(items: readonly CatalogueItem[], opencodeVersion: string): Promise<CatalogueItem[]> {
    const out = [...items]
    let cursor = 0
    const worker = async () => {
      while (cursor < out.length) {
        const index = cursor++
        const item = out[index]!
        try {
          const manifest = await this.cached(`npm:manifest:${item.name}`, 24 * HOUR, false, () => this.npmManifest(item.name))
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

  async search(input: SearchInput, opencodeVersion: string): Promise<SearchResult> {
    const refresh = Boolean(input.refresh)
    if (input.source === "opendock") {
      try {
        const args = {
          query: input.query.trim() || undefined,
          category: input.category || undefined,
          opencode: input.generation,
          sort: input.sort ?? "score",
          limit: 50,
        }
        const result = await this.cached(`opendock:search:${JSON.stringify(args)}`, this.fresh, refresh, () => this.opendock.search(args))
        let categories: Category[] = []
        try {
          categories = await this.categories(refresh)
        } catch {
          // The list still works without category counts.
        }
        const provenance: Provenance = { source: "opendock", fetchedAt: result.at, stale: result.stale, fallback: false, error: result.error }
        return { items: result.value.items, total: result.value.total, categories, provenance }
      } catch (error) {
        const fallback = await this.npmSearch(input, opencodeVersion, refresh)
        return { ...fallback, provenance: { ...fallback.provenance, fallback: true, error: describe(error) } }
      }
    }
    return this.npmSearch(input, opencodeVersion, refresh)
  }

  private async npmSearch(input: SearchInput, opencodeVersion: string, refresh: boolean): Promise<SearchResult> {
    const result = await this.cached(`npm:search:${input.query.trim().toLowerCase()}`, this.fresh, refresh, () => this.npm.search(input.query, 50))
    let items = await this.enrich(result.value.items, opencodeVersion)
    if (input.generation === "v2") items = items.filter((item) => item.generation === "v2" || item.generation === "both")
    if (input.generation === "desktop") items = items.filter((item) => item.desktop)
    if (input.sort === "downloads") items = [...items].sort((a, b) => (b.downloadsMonth ?? -1) - (a.downloadsMonth ?? -1))
    if (input.sort === "updated") items = [...items].sort((a, b) => (b.published ?? "").localeCompare(a.published ?? ""))
    return {
      items,
      total: items.length,
      categories: [],
      provenance: { source: "npm", fetchedAt: result.at, stale: result.stale, fallback: false, error: result.error },
    }
  }

  /**
   * Package details. npm is required (versions, manifests, README); OpenDock adds health, stars and categories when
   * it answers, and its README head stands in when npm has none.
   */
  async detail(name: string, opencodeVersion: string, refresh = false): Promise<PackageDetail> {
    const [npm, dock] = await Promise.allSettled([
      this.cached(`npm:packument:${name}`, 30 * 60 * 1000, refresh, () => this.npm.packument(name, opencodeVersion).then(serialise)),
      this.cached(`opendock:plugin:${name}`, this.fresh, refresh, () => this.opendock.plugin(name)),
    ])
    const catalogue = dock.status === "fulfilled" ? (dock.value.value as OpenDockPlugin) : undefined
    if (npm.status === "rejected") {
      const reason = npm.reason instanceof SourceError ? npm.reason.message : describe(npm.reason)
      return emptyDetail(name, catalogue, reason)
    }
    const pack = npm.value.value as SerialPackument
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
      readme: pack.readme || catalogue?.readme || "",
      readmeTruncated: pack.readme ? pack.readmeTruncated : Boolean(catalogue?.readme),
      catalogue: Boolean(catalogue),
      error: "",
    }
  }

  /** Latest npm version for an update check; cached briefly so a page refresh does not ask again. */
  async latest(name: string, refresh = false): Promise<string> {
    return (await this.cached(`npm:latest:${name}`, 30 * 60 * 1000, refresh, () => this.npm.latest(name))).value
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
    readme: catalogue?.readme ?? "",
    readmeTruncated: Boolean(catalogue?.readme),
    catalogue: Boolean(catalogue),
    error,
  }
}
