/** OpenDock's public read-only API. https://www.opendock.net/market#public-api */
import type { CatalogueItem, Category, Health } from "../types"
import { generationOf } from "./compat"
import { type Fetch, SourceError, readLimitedJson, request } from "./http"
import { isPackageName } from "./spec"

export const OPENDOCK_SITE = "https://www.opendock.net"
const SOURCE = "OpenDock"

export interface OpenDockListing {
  readonly item: CatalogueItem
  readonly avatar: string
  readonly archived: boolean
  readonly deprecated: boolean
  readonly keywords: string[]
}

export interface OpenDockCatalogue {
  readonly plugins: OpenDockListing[]
  readonly categories: Category[]
}

export interface OpenDockPlugin extends OpenDockListing {
  readonly license: string
  readonly repository: string
  readonly homepage: string
  readonly healthReasons: readonly string[]
  readonly recentVersions: readonly { readonly version: string; readonly published: string }[]
}

const AVATAR_HOST = "avatars.githubusercontent.com"

/** Only forward GitHub user avatars and their recognised version parameters. */
export function avatarOf(address: string): string {
  if (!address) return ""
  try {
    const url = new URL(address)
    if (url.protocol !== "https:" || url.hostname !== AVATAR_HOST || url.username || url.password || url.port || !/^\/u\/\d+$/.test(url.pathname)) return ""
    const clean = new URL(`https://${AVATAR_HOST}${url.pathname}`)
    for (const key of ["u", "v"]) {
      const value = url.searchParams.get(key)
      if (value && /^[0-9a-f]{1,64}$/i.test(value)) clean.searchParams.set(key, value)
    }
    clean.searchParams.set("s", "96")
    return clean.toString()
  } catch {
    return ""
  }
}

/** OpenDock's page slug: `@scope/name` becomes `scope--name`. */
export const slugOf = (name: string) => name.replace(/^@/, "").replace("/", "--")
export const pageOf = (name: string) => `${OPENDOCK_SITE}/plugins/${slugOf(name)}/`

const str = (value: unknown) => (typeof value === "string" ? value : "")
const num = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : undefined)

function health(value: unknown): Health {
  return value === "ok" || value === "warn" || value === "danger" ? value : "unknown"
}

export function toItem(raw: unknown): CatalogueItem | undefined {
  if (!raw || typeof raw !== "object") return undefined
  const row = raw as Record<string, unknown>
  const name = str(row.name)
  if (!isPackageName(name)) return undefined
  const category = (row.category && typeof row.category === "object" ? row.category : {}) as Record<string, unknown>
  return {
    name,
    title: str(row.title) || name,
    description: str(row.description),
    category: str(category.id) || str(row.category),
    categoryLabel: str(category.name) || str(category.id) || str(row.category),
    stars: num(row.stars),
    downloadsMonth: num(row.downloadsMonth),
    score: num(row.score),
    health: health(row.health),
    generation: generationOf(row.opencode),
    desktop: typeof row.desktop === "boolean" ? row.desktop : undefined,
    published: str(row.updatedAt) || undefined,
    version: str(row.version) || undefined,
    page: pageOf(name),
    source: "opendock",
  }
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value)
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.map(str).filter(Boolean) : []
}

function listing(row: Record<string, unknown>, item: CatalogueItem): OpenDockListing {
  return {
    item,
    avatar: avatarOf(str(row.avatar)),
    archived: row.archived === true,
    deprecated: row.deprecated === true,
    keywords: strings(row.keywords),
  }
}

export class OpenDockClient {
  constructor(private readonly fetchImpl: Fetch = fetch) {}

  private async get(path: string, maxBytes: number) {
    const response = await request(SOURCE, `${OPENDOCK_SITE}/api/v1/${path}`, {
      method: "GET", headers: { accept: "application/json" }, redirect: "error", credentials: "omit", timeoutMs: 15_000,
    }, this.fetchImpl)
    const body = await readLimitedJson(SOURCE, response, maxBytes)
    if (!record(body) || body.api !== 1) throw new SourceError(SOURCE, "invalid", "OpenDock returned an unsupported response.")
    return body
  }

  async catalogue(): Promise<OpenDockCatalogue> {
    const body = await this.get("catalog?locale=en", 8 * 1024 * 1024)
    if (!Array.isArray(body.plugins) || !Array.isArray(body.categories))
      throw new SourceError(SOURCE, "invalid", "OpenDock returned an incomplete catalogue.")
    const categories = body.categories.filter(record)
      .map((row) => ({ id: str(row.id), label: str(row.name) || str(row.id), count: num(row.count) ?? 0 }))
      .filter((category) => category.id && category.count > 0)
    const labels = new Map(categories.map(({ id, label }) => [id, label]))
    const plugins: OpenDockListing[] = []
    const seen = new Set<string>()
    for (const row of body.plugins) {
      if (!record(row)) continue
      const item = toItem(row)
      if (!item || seen.has(item.name.toLowerCase())) continue
      seen.add(item.name.toLowerCase())
      plugins.push(listing(row, { ...item, categoryLabel: labels.get(item.category) ?? item.categoryLabel }))
    }
    if (!plugins.length) throw new SourceError(SOURCE, "invalid", "OpenDock returned no usable plugins.")
    return { plugins, categories }
  }

  /** Momentum is absent from the compact list. Only the Trending sort needs this ordering. */
  async trending(): Promise<string[]> {
    const body = await this.get("search?sort=trending&limit=100", 1024 * 1024)
    if (!Array.isArray(body.plugins)) throw new SourceError(SOURCE, "invalid", "OpenDock returned no trending list.")
    return body.plugins.filter(record).map((row) => str(row.name)).filter(isPackageName)
  }

  async plugin(name: string): Promise<OpenDockPlugin> {
    if (!isPackageName(name)) throw new SourceError(SOURCE, "invalid", "Invalid npm package name.")
    const body = await this.get(`plugin?name=${encodeURIComponent(name)}`, 1024 * 1024)
    const item = toItem(body)
    if (!item || item.name.toLowerCase() !== name.toLowerCase())
      throw new SourceError(SOURCE, "invalid", `OpenDock returned no matching plugin for ${name}.`)
    return {
      ...listing(body, item),
      license: str(body.license),
      repository: str(body.repository),
      homepage: str(body.homepage),
      healthReasons: strings(body.healthReasons),
      recentVersions: (Array.isArray(body.recentVersions) ? body.recentVersions : [])
        .filter(record)
        .map((row) => ({ version: str(row.version), published: str(row.published) }))
        .filter((row) => row.version),
    }
  }
}
