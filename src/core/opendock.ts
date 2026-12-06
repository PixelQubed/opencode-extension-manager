/**
 * OpenDock's documented catalogue interface: a read-only MCP server over Streamable HTTP at
 * https://www.opendock.net/api/mcp (see https://www.opendock.net/about#mcp). Tools, as `tools/list` reported them
 * on 2026-12-04 (server 0.4.4):
 *
 * - `search_plugins { query?, category?, opencode?: "v1"|"v2"|"desktop", sort?, limit?: 1..50, language? }`
 * - `get_plugin { name, language?, readme? }`
 * - `list_categories { language? }`
 *
 * The retired `plugins-index.json` files answer HTTP 404 and are not used.
 *
 * Plugin icons are the one thing read from the public site rather than the MCP interface: a plugin page preloads the
 * GitHub avatar of the plugin's owner (`<link rel="preload" as="image">`), and `avatarOf` takes it from there.
 *
 * Observed quirks handled here: results carry a `url` on `https://0.0.0.0:3000`, so page links are rebuilt from the
 * package name; `opencode` may be `unknown`; and search has no offset, so one request returns at most 50 rows.
 */
import type { CatalogueItem, Category, Health } from "../types"
import { generationOf } from "./compat"
import { type Fetch, SourceError, readJson, request } from "./http"

export const OPENDOCK_MCP = "https://www.opendock.net/api/mcp"
export const OPENDOCK_SITE = "https://www.opendock.net"
const SOURCE = "OpenDock"
const PROTOCOL = "2025-06-18"
const TIMEOUT = 10_000

export interface OpenDockSearch {
  readonly query?: string
  readonly category?: string
  readonly opencode?: "v1" | "v2" | "desktop"
  readonly sort?: "score" | "downloads" | "stars" | "trending" | "updated"
  readonly limit?: number
  readonly language?: "en" | "zh"
}

export interface OpenDockPlugin {
  readonly item: CatalogueItem
  readonly license: string
  readonly deprecated: boolean
  readonly archived: boolean
  readonly owner: string
  readonly npm: string
  readonly repository: string
  readonly homepage: string
  readonly healthReasons: readonly string[]
  readonly surfaces: readonly string[]
  readonly recentVersions: readonly { readonly version: string; readonly published: string }[]
  readonly readme: string
}

const AVATAR_HOST = "avatars.githubusercontent.com"
const PAGE_LIMIT = 2 * 1024 * 1024

/**
 * The GitHub avatar OpenDock's page shows for a plugin: the first image the page preloads from GitHub's avatar host,
 * with the size set to 96 px. Only `u` (the avatar's version hash, which changes when the owner changes it) and `v` are
 * kept, so nothing else the page says can reach the request. "" when the page names no such image.
 */
export function avatarOf(html: string): string {
  for (const tag of html.match(/<link\b[^>]*>/gi) ?? []) {
    if (!/\brel="preload"/i.test(tag) || !/\bas="image"/i.test(tag)) continue
    const href = /\bhref="([^"]+)"/i.exec(tag)?.[1]
    if (!href) continue
    try {
      const url = new URL(href.replace(/&amp;/g, "&"))
      if (url.protocol !== "https:" || url.hostname !== AVATAR_HOST || url.username || url.password || url.port || !/^\/u\/\d+$/.test(url.pathname)) continue
      const clean = new URL(`https://${AVATAR_HOST}${url.pathname}`)
      for (const key of ["u", "v"]) {
        const value = url.searchParams.get(key)
        if (value && /^[0-9a-f]{1,64}$/i.test(value)) clean.searchParams.set(key, value)
      }
      clean.searchParams.set("s", "96")
      return clean.toString()
    } catch {
      // Not a usable address; try the next image.
    }
  }
  return ""
}

/**
 * Reads a plugin's OpenDock page and returns its avatar address; "" when OpenDock does not list the plugin. The page
 * is asked for without the trailing slash of `pageOf`: the slashed address answers 308, and requests here never follow
 * redirects.
 */
export async function readAvatar(fetchImpl: Fetch, name: string): Promise<string> {
  const response = await fetchImpl(`${OPENDOCK_SITE}/plugins/${slugOf(name)}`, { headers: { accept: "text/html" }, signal: AbortSignal.timeout(10_000) })
  if (response.status === 404) return ""
  if (!response.ok) throw new SourceError(SOURCE, "http", `${SOURCE} answered HTTP ${response.status}.`)
  const html = await response.text()
  return html.length > PAGE_LIMIT ? "" : avatarOf(html)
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
  if (!name) return undefined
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
    health: health(row.health ?? (row.healthDetails as Record<string, unknown> | undefined)?.level),
    generation: generationOf(row.opencode),
    desktop: typeof row.desktop === "boolean" ? row.desktop : undefined,
    version: str(row.version) || undefined,
    page: pageOf(name),
    source: "opendock",
  }
}

export class OpenDockClient {
  private session = ""
  private ready: Promise<void> | undefined
  private id = 0

  constructor(
    private readonly fetchImpl: Fetch = fetch,
    private readonly endpoint = OPENDOCK_MCP,
  ) {}

  /** Reads one JSON-RPC reply from a JSON body or from the `data:` lines of an event stream. */
  private async reply(response: Response, id: number): Promise<Record<string, unknown>> {
    const type = response.headers.get("content-type") ?? ""
    if (type.includes("text/event-stream")) {
      const text = await response.text()
      for (const line of text.split(/\r?\n/)) {
        if (!line.startsWith("data:")) continue
        try {
          const message = JSON.parse(line.slice(5).trim()) as Record<string, unknown>
          if (message.id === id) return message
        } catch {
          // Not this message; keep reading.
        }
      }
      throw new SourceError(SOURCE, "invalid", `${SOURCE} closed the stream without an answer.`)
    }
    const body = await readJson(SOURCE, response)
    if (!body || typeof body !== "object") throw new SourceError(SOURCE, "invalid", `${SOURCE} sent an empty answer.`)
    return body as Record<string, unknown>
  }

  private headers(): Record<string, string> {
    const headers: Record<string, string> = {
      accept: "application/json, text/event-stream",
      "content-type": "application/json",
      "mcp-protocol-version": PROTOCOL,
    }
    if (this.session) headers["mcp-session-id"] = this.session
    return headers
  }

  private async post(body: unknown): Promise<Response> {
    return request(SOURCE, this.endpoint, { method: "POST", headers: this.headers(), body: JSON.stringify(body), timeoutMs: TIMEOUT }, this.fetchImpl)
  }

  private async initialize(): Promise<void> {
    const id = ++this.id
    const response = await this.post({
      jsonrpc: "2.0",
      id,
      method: "initialize",
      params: { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: "opencode-extension-manager", version: "1.0.10" } },
    })
    this.session = response.headers.get("mcp-session-id") ?? ""
    const message = await this.reply(response, id)
    if (message.error) throw new SourceError(SOURCE, "remote", `${SOURCE} refused the connection: ${str((message.error as Record<string, unknown>).message)}`)
    await this.post({ jsonrpc: "2.0", method: "notifications/initialized" }).catch(() => undefined)
  }

  /** Calls one tool and returns its structured result; a tool error is a `SourceError`, never an empty result. */
  async call(name: string, args: Record<string, unknown>): Promise<Record<string, unknown>> {
    this.ready ??= this.initialize().catch((error) => {
      this.ready = undefined
      throw error
    })
    await this.ready
    const id = ++this.id
    let response: Response
    try {
      response = await this.post({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } })
    } catch (error) {
      // A server that forgot the session answers 404 or 400; start a new one once.
      if (error instanceof SourceError && (error.kind === "not-found" || error.kind === "http") && this.session) {
        this.session = ""
        this.ready = undefined
        return this.call(name, args)
      }
      throw error
    }
    const message = await this.reply(response, id)
    if (message.error) throw new SourceError(SOURCE, "remote", `${SOURCE}: ${str((message.error as Record<string, unknown>).message)}`)
    const result = (message.result ?? {}) as Record<string, unknown>
    const content = Array.isArray(result.content) ? (result.content as Record<string, unknown>[]) : []
    const text = content.map((part) => str(part.text)).join("\n").trim()
    if (result.isError) throw new SourceError(SOURCE, "remote", `${SOURCE}: ${text || "the tool reported an error"}`)
    if (result.structuredContent && typeof result.structuredContent === "object") return result.structuredContent as Record<string, unknown>
    try {
      return JSON.parse(text) as Record<string, unknown>
    } catch {
      throw new SourceError(SOURCE, "invalid", `${SOURCE} answered ${name} without structured data.`)
    }
  }

  async search(input: OpenDockSearch): Promise<{ total: number; items: CatalogueItem[] }> {
    const args: Record<string, unknown> = { limit: Math.min(50, Math.max(1, input.limit ?? 50)) }
    if (input.query?.trim()) args.query = input.query.trim()
    if (input.category) args.category = input.category
    if (input.opencode) args.opencode = input.opencode
    if (input.sort) args.sort = input.sort
    if (input.language) args.language = input.language
    const body = await this.call("search_plugins", args)
    const items = (Array.isArray(body.plugins) ? body.plugins : []).map(toItem).filter((item): item is CatalogueItem => Boolean(item))
    return { total: num(body.total) ?? items.length, items }
  }

  async categories(language?: "en" | "zh"): Promise<Category[]> {
    const body = await this.call("list_categories", language ? { language } : {})
    return (Array.isArray(body.categories) ? body.categories : [])
      .map((raw) => raw as Record<string, unknown>)
      .map((row) => ({ id: str(row.id), label: str(row.name) || str(row.id), count: num(row.plugins) ?? 0 }))
      .filter((row) => row.id && row.count > 0)
  }

  async plugin(name: string, language?: "en" | "zh"): Promise<OpenDockPlugin> {
    const body = await this.call("get_plugin", { name, readme: true, ...(language ? { language } : {}) })
    const item = toItem(body)
    if (!item) throw new SourceError(SOURCE, "invalid", `${SOURCE} returned no plugin for ${name}.`)
    const details = (body.healthDetails ?? {}) as Record<string, unknown>
    return {
      item,
      license: str(body.license),
      deprecated: body.deprecated === true,
      archived: body.archived === true,
      owner: str(body.owner),
      npm: str(body.npm),
      repository: str(body.repository),
      homepage: str(body.homepage),
      healthReasons: Array.isArray(details.reasons) ? details.reasons.map(str).filter(Boolean) : [],
      surfaces: Array.isArray(body.surfaces) ? body.surfaces.map(str).filter(Boolean) : [],
      recentVersions: (Array.isArray(body.recentVersions) ? body.recentVersions : [])
        .map((raw) => raw as Record<string, unknown>)
        .map((row) => ({ version: str(row.version), published: str(row.published) }))
        .filter((row) => row.version),
      readme: str(body.readme),
    }
  }
}
