import { describe, expect, test } from "bun:test"
import { Catalogue, memoryStore } from "../src/core/catalogue"
import { SourceError } from "../src/core/http"
import { NpmClient } from "../src/core/npm"
import { OpenDockClient, pageOf, toItem } from "../src/core/opendock"

type Handler = (url: string, body: Record<string, unknown> | undefined, init: RequestInit) => Response | Promise<Response>

function fakeFetch(handler: Handler) {
  const calls: { url: string; body: Record<string, unknown> | undefined }[] = []
  const impl = async (url: string, init: RequestInit = {}) => {
    const body = typeof init.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : undefined
    calls.push({ url, body })
    return handler(url, body, init)
  }
  return { impl, calls }
}

const json = (value: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(value), { status: 200, headers: { "content-type": "application/json", ...headers } })

const row = (name: string, extra: Record<string, unknown> = {}) => ({
  name,
  title: name,
  description: `${name} plugin`,
  category: { id: "tools", name: "Tools" },
  downloadsMonth: 10,
  stars: 1,
  opencode: "v2",
  desktop: true,
  health: "ok",
  score: 50,
  url: `https://0.0.0.0:3000/plugins/${name}/`,
  ...extra,
})

/** An OpenDock MCP server: answers initialize, then tools/call with the given structured results. */
function openDock(tools: Record<string, (args: Record<string, unknown>) => unknown>, options: { sse?: boolean } = {}) {
  return fakeFetch((_url, body) => {
    if (!body?.id) return new Response(null, { status: 202 })
    if (body.method === "initialize") return json({ jsonrpc: "2.0", id: body.id, result: { protocolVersion: "2025-06-18" } }, { "mcp-session-id": "s1" })
    const params = body.params as { name: string; arguments: Record<string, unknown> }
    const tool = tools[params.name]
    const result = tool
      ? (() => {
          try {
            const value = tool(params.arguments)
            return { content: [{ type: "text", text: JSON.stringify(value) }], structuredContent: value }
          } catch (error) {
            return { content: [{ type: "text", text: (error as Error).message }], isError: true }
          }
        })()
      : { content: [{ type: "text", text: "unknown tool" }], isError: true }
    const message = { jsonrpc: "2.0", id: body.id, result }
    if (options.sse) return new Response(`event: message\ndata: ${JSON.stringify(message)}\n\n`, { headers: { "content-type": "text/event-stream" } })
    return json(message)
  })
}

describe("OpenDock client", () => {
  test("initialises once, sends the session and rebuilds page links", async () => {
    const server = openDock({ search_plugins: () => ({ total: 1, plugins: [row("@acme/opencode-x")] }) })
    const client = new OpenDockClient(server.impl as never, "https://dock.test/mcp")
    const first = await client.search({ query: "x", opencode: "v2" })
    await client.search({ query: "y" })
    expect(first.items[0]).toMatchObject({ name: "@acme/opencode-x", generation: "v2", desktop: true, health: "ok", category: "tools" })
    expect(first.items[0]!.page).toBe("https://www.opendock.net/plugins/acme--opencode-x/")
    const methods = server.calls.map((call) => call.body?.method)
    expect(methods.filter((method) => method === "initialize")).toHaveLength(1)
    const toolCall = server.calls.find((call) => call.body?.method === "tools/call")!
    expect((toolCall.body!.params as { arguments: unknown }).arguments).toEqual({ limit: 50, query: "x", opencode: "v2" })
  })

  test("reads answers from an event stream", async () => {
    const server = openDock({ list_categories: () => ({ categories: [{ id: "tools", name: "Tools", plugins: 3 }, { id: "empty", name: "Empty", plugins: 0 }] }) }, { sse: true })
    const client = new OpenDockClient(server.impl as never, "https://dock.test/mcp")
    expect(await client.categories()).toEqual([{ id: "tools", label: "Tools", count: 3 }])
  })

  test("a tool error is an error, never an empty result", async () => {
    const server = openDock({
      get_plugin: () => {
        throw new Error("Plugin not found")
      },
    })
    const client = new OpenDockClient(server.impl as never, "https://dock.test/mcp")
    await expect(client.plugin("nope")).rejects.toThrow("Plugin not found")
  })

  test("HTTP failures name the source", async () => {
    const down = fakeFetch(() => new Response("bad gateway", { status: 502 }))
    const client = new OpenDockClient(down.impl as never, "https://dock.test/mcp")
    await expect(client.search({})).rejects.toThrow("OpenDock answered HTTP 502.")
  })

  test("toItem rejects rows without a name", () => {
    expect(toItem({ title: "x" })).toBeUndefined()
    expect(pageOf("plain")).toBe("https://www.opendock.net/plugins/plain/")
  })
})

class FakeDock {
  fail: Error | undefined
  searches = 0
  async search() {
    this.searches++
    if (this.fail) throw this.fail
    return { total: 1, items: [toItem(row("opencode-a"))!] }
  }
  async categories() {
    if (this.fail) throw this.fail
    return [{ id: "tools", label: "Tools", count: 1 }]
  }
  async plugin(name: string) {
    if (this.fail) throw this.fail
    return { item: toItem(row(name))!, license: "MIT", deprecated: false, archived: false, owner: "", npm: "", repository: "", homepage: "", healthReasons: [], surfaces: [], recentVersions: [], readme: "dock readme" }
  }
}

function npmRegistry() {
  return fakeFetch((url) => {
    if (url.includes("/-/v1/search")) {
      return json({
        objects: [
          { package: { name: "opencode-v2", version: "1.0.0", description: "", keywords: ["opencode"], date: "2026-01-02" }, downloads: { monthly: 5 } },
          { package: { name: "opencode-v1", version: "1.0.0", description: "", keywords: ["opencode"], date: "2026-01-01" }, downloads: { monthly: 50 } },
          { package: { name: "unrelated", version: "1.0.0", description: "nothing to see", keywords: [] } },
        ],
      })
    }
    if (url.endsWith("/opencode-v2/latest")) return json({ version: "1.0.0", peerDependencies: { "@opencode/plugin": "^2" }, exports: { "./gui-experimental": "./x.cjs" } })
    if (url.endsWith("/opencode-v1/latest")) return json({ version: "1.0.0", dependencies: { "@opencode-ai/plugin": "^1" } })
    if (url.endsWith("/opencode-a")) {
      return json({
        "dist-tags": { latest: "1.1.0" },
        versions: { "1.0.0": { peerDependencies: { "@opencode/plugin": "^2" } }, "1.1.0": { peerDependencies: { "@opencode/plugin": "^3" } }, "1.2.0-beta.1": {} },
        time: { "1.0.0": "2026-01-01", "1.1.0": "2026-02-01" },
        readme: "# A",
        license: "MIT",
      })
    }
    return new Response("not found", { status: 404 })
  })
}

describe("catalogue", () => {
  test("serves fresh answers from cache, then stale answers with the failure", async () => {
    let now = 1_000
    const dock = new FakeDock()
    const catalogue = new Catalogue(dock as never, new NpmClient(npmRegistry().impl as never, "https://npm.test"), memoryStore(), { freshMs: 100, keepMs: 1_000, now: () => now })
    const first = await catalogue.search({ query: "a", source: "opendock" }, "2.4.4")
    expect(first.provenance).toMatchObject({ source: "opendock", stale: false, fallback: false })
    await catalogue.search({ query: "a", source: "opendock" }, "2.4.4")
    expect(dock.searches).toBe(1)

    now += 200
    dock.fail = new SourceError("OpenDock", "offline", "OpenDock could not be reached.")
    const stale = await catalogue.search({ query: "a", source: "opendock" }, "2.4.4")
    expect(stale.items).toHaveLength(1)
    expect(stale.provenance).toMatchObject({ source: "opendock", stale: true, fallback: false, error: "OpenDock could not be reached." })
  })

  test("falls back to npm when OpenDock fails with nothing cached, and filters by compatibility", async () => {
    const dock = new FakeDock()
    dock.fail = new SourceError("OpenDock", "http", "OpenDock answered HTTP 500.")
    const catalogue = new Catalogue(dock as never, new NpmClient(npmRegistry().impl as never, "https://npm.test"), memoryStore())
    const all = await catalogue.search({ query: "", source: "opendock", sort: "downloads" }, "2.4.4")
    expect(all.provenance).toMatchObject({ source: "npm", fallback: true, error: "OpenDock answered HTTP 500." })
    expect(all.items.map((item) => item.name)).toEqual(["opencode-v1", "opencode-v2"])
    expect(all.items.find((item) => item.name === "opencode-v2")).toMatchObject({ generation: "v2", desktop: true })
    const v2 = await catalogue.search({ query: "", source: "npm", generation: "v2" }, "2.4.4")
    expect(v2.items.map((item) => item.name)).toEqual(["opencode-v2"])
  })

  test("coalesces identical requests", async () => {
    const dock = new FakeDock()
    const catalogue = new Catalogue(dock as never, new NpmClient(npmRegistry().impl as never, "https://npm.test"), memoryStore())
    await Promise.all([1, 2, 3].map(() => catalogue.search({ query: "a", source: "opendock" }, "2.4.4")))
    expect(dock.searches).toBe(1)
  })

  test("details merge npm versions with OpenDock data and give per-version verdicts", async () => {
    const catalogue = new Catalogue(new FakeDock() as never, new NpmClient(npmRegistry().impl as never, "https://npm.test"), memoryStore())
    const detail = await catalogue.detail("opencode-a", "2.4.4")
    expect(detail.latest).toBe("1.1.0")
    expect(detail.versions.map((version) => version.version)).toEqual(["1.2.0-beta.1", "1.1.0", "1.0.0"])
    expect(detail.versions.find((version) => version.version === "1.1.0")!.compatibility.verdict).toBe("range")
    expect(detail.versions.find((version) => version.version === "1.0.0")!.compatibility.verdict).toBe("compatible")
    // No declaration in the manifest: the catalogue's V2 report fills in.
    expect(detail.versions.find((version) => version.version === "1.2.0-beta.1")!.compatibility.generation).toBe("v2")
    expect(detail).toMatchObject({ readme: "# A", license: "MIT", health: "ok", catalogue: true, error: "" })
  })

  test("details report an npm failure instead of an empty package", async () => {
    const catalogue = new Catalogue(new FakeDock() as never, new NpmClient(npmRegistry().impl as never, "https://npm.test"), memoryStore())
    const detail = await catalogue.detail("missing-package", "2.4.4")
    expect(detail.versions).toEqual([])
    expect(detail.error).toContain("HTTP 404")
  })
})

describe("catalogue paging", () => {
  /** A dock with `perCategory` plugins in each of two categories; search returns the top 50 of the slice asked for. */
  function pagedDock(perCategory: number) {
    const requests: Record<string, unknown>[] = []
    const all = ["agents", "tools"].flatMap((id) => Array.from({ length: perCategory }, (_, index) => ({ id, name: `opencode-${id}-${String(index).padStart(3, "0")}` })))
    const dock = {
      async search(args: Record<string, unknown>) {
        requests.push(args)
        const rows = all.filter((plugin) => !args.category || plugin.id === args.category)
        const ordered = args.sort === "updated" ? [...rows].reverse() : rows
        return { total: rows.length, items: ordered.slice(0, Number(args.limit)).map((plugin) => toItem(row(plugin.name, { category: { id: plugin.id, name: plugin.id } }))!) }
      },
      async categories() {
        return [{ id: "tools", label: "tools", count: perCategory }, { id: "agents", label: "agents", count: perCategory + 1 }]
      },
      async plugin() {
        throw new Error("unused")
      },
    }
    return { dock, requests, total: all.length }
  }

  test("OpenDock: a short result is one page and ends there", async () => {
    const { dock } = pagedDock(10)
    const catalogue = new Catalogue(dock as never, new NpmClient(npmRegistry().impl as never, "https://npm.test"), memoryStore())
    const first = await catalogue.search({ query: "", source: "opendock", category: "tools" }, "2.4.4")
    expect(first.items).toHaveLength(10)
    expect(first.hasMore).toBe(false)
  })

  test("OpenDock: later pages come from per-category slices, in a stable order, without repeats", async () => {
    const { dock, requests } = pagedDock(80)
    const catalogue = new Catalogue(dock as never, new NpmClient(npmRegistry().impl as never, "https://npm.test"), memoryStore())
    const first = await catalogue.search({ query: "", source: "opendock" }, "2.4.4")
    expect(first.items).toHaveLength(50)
    expect(first.total).toBe(160)
    expect(first.hasMore).toBe(true)
    // One request answered the first page; nothing deeper was asked for.
    expect(requests).toHaveLength(1)

    const names = first.items.map((item) => item.name)
    let offset = names.length
    for (let guard = 0; guard < 10; guard++) {
      const next = await catalogue.search({ query: "", source: "opendock", offset }, "2.4.4")
      names.push(...next.items.map((item) => item.name))
      offset += next.items.length
      if (!next.hasMore) break
    }
    expect(new Set(names).size).toBe(names.length)
    // 160 plugins, 50 per slice and sort: the first pass over both categories plus the reversed `updated` sort reaches them all.
    expect(names.length).toBe(160)
    expect(names.slice(0, 50)).toEqual(first.items.map((item) => item.name))
  })

  test("OpenDock: a slice that fails after the first page is an error the caller can retry", async () => {
    const { dock } = pagedDock(80)
    let fail = false
    const original = dock.search.bind(dock)
    dock.search = async (args) => {
      if (fail && args.category) throw new Error("rate limited")
      return original(args)
    }
    const catalogue = new Catalogue(dock as never, new NpmClient(npmRegistry().impl as never, "https://npm.test"), memoryStore())
    await catalogue.search({ query: "", source: "opendock" }, "2.4.4")
    fail = true
    await expect(catalogue.search({ query: "", source: "opendock", offset: 50 }, "2.4.4")).rejects.toThrow("rate limited")
    fail = false
    const retried = await catalogue.search({ query: "", source: "opendock", offset: 50 }, "2.4.4")
    expect(retried.items.length).toBeGreaterThan(0)
  })

  test("npm: pages through npm's ranking with `from`, 250 raw results at a time", async () => {
    const total = 600
    const requested: number[] = []
    const registry = fakeFetch((url) => {
      if (url.includes("/-/v1/search")) {
        const params = new URL(url).searchParams
        const from = Number(params.get("from"))
        const size = Number(params.get("size"))
        requested.push(from)
        const objects = Array.from({ length: Math.max(0, Math.min(size, total - from)) }, (_, index) => ({
          package: { name: `opencode-p${from + index}`, version: "1.0.0", description: "", keywords: ["opencode"], date: "2026-01-01" },
          downloads: { monthly: from + index },
        }))
        return json({ objects, total })
      }
      return new Response("not found", { status: 404 })
    })
    const catalogue = new Catalogue(new FakeDock() as never, new NpmClient(registry.impl as never, "https://npm.test"), memoryStore())
    const names: string[] = []
    let offset = 0
    let more = true
    while (more) {
      const next = await catalogue.search({ query: "", source: "npm", offset }, "2.4.4")
      names.push(...next.items.map((item) => item.name))
      offset += next.items.length
      more = next.hasMore
      expect(next.items.length).toBeLessThanOrEqual(50)
    }
    expect(names).toHaveLength(total)
    expect(new Set(names).size).toBe(total)
    // Three chunks cover 600 results, each fetched once however many pages were read.
    expect(requested).toEqual([0, 250, 500])
  })

  test("all sources: the merged list pages and does not repeat", async () => {
    const { dock } = pagedDock(80)
    const catalogue = new Catalogue(dock as never, new NpmClient(npmRegistry().impl as never, "https://npm.test"), memoryStore())
    const first = await catalogue.search({ query: "", source: "all" }, "2.4.4")
    const second = await catalogue.search({ query: "", source: "all", offset: first.items.length }, "2.4.4")
    const names = [...first.items, ...second.items].map((item) => item.name.toLowerCase())
    expect(new Set(names).size).toBe(names.length)
    expect(second.items.length).toBeGreaterThan(0)
  })
  test("OpenDock: a large category is cut by compatibility filter to reach more of it", async () => {
    // 120 plugins in one category, 40 per generation; every sort order returns the same top 50, so only the
    // generation filter can reach the rest.
    const rows = Array.from({ length: 120 }, (_, index) => ({ id: "agents", name: `opencode-agent-${String(index).padStart(3, "0")}`, opencode: (["v1", "v2", "desktop"] as const)[index % 3] }))
    const dock = {
      async search(args: Record<string, unknown>) {
        const matching = rows.filter((plugin) => (!args.category || plugin.id === args.category) && (!args.opencode || plugin.opencode === args.opencode))
        return { total: matching.length, items: matching.slice(0, Number(args.limit)).map((plugin) => toItem(row(plugin.name, { category: { id: plugin.id, name: plugin.id }, opencode: plugin.opencode }))!) }
      },
      async categories() {
        return [{ id: "agents", label: "agents", count: rows.length }]
      },
      async plugin() {
        throw new Error("unused")
      },
    }
    const catalogue = new Catalogue(dock as never, new NpmClient(npmRegistry().impl as never, "https://npm.test"), memoryStore())
    const reach = async (generation?: "v2") => {
      const names: string[] = []
      let offset = 0
      for (let guard = 0; guard < 10; guard++) {
        const next = await catalogue.search({ query: "", source: "opendock", category: "agents", generation, offset }, "2.4.4")
        names.push(...next.items.map((item) => item.name))
        offset += next.items.length
        if (!next.hasMore) break
      }
      return names
    }
    const all = await reach()
    expect(new Set(all).size).toBe(all.length)
    expect(all).toHaveLength(120)
    // With a compatibility filter chosen the slices already are that part: nothing beyond it is added.
    expect(await reach("v2")).toHaveLength(40)
  })
})

describe("catalogue signals", () => {
  const registry = (body: Record<string, unknown> | undefined) =>
    fakeFetch((url) => (url.endsWith("/opencode-risky/latest") && body ? json(body) : new Response("not found", { status: 404 })))
  const dock = (plugin: Record<string, unknown> | undefined) => ({
    async plugin() {
      if (!plugin) throw new Error("not listed")
      return { item: toItem(row("opencode-risky"))!, license: "MIT", deprecated: false, archived: false, owner: "", npm: "", repository: "", homepage: "", healthReasons: [], surfaces: [], recentVersions: [], readme: "", ...plugin }
    },
    async search() {
      return { total: 0, items: [] }
    },
    async categories() {
      return []
    },
  })

  test("deprecation and install scripts come from npm; archived and the newest date from OpenDock", async () => {
    const npm = registry({ version: "2.0.0", deprecated: "use opencode-safe", scripts: { postinstall: "node setup.js", test: "bun test", install: "  " } })
    const catalogue = new Catalogue(dock({ archived: true, recentVersions: [{ version: "1.0.0", published: "2025-01-01T00:00:00Z" }, { version: "2.0.0", published: "2026-03-01T00:00:00Z" }] }) as never, new NpmClient(npm.impl as never, "https://npm.test"), memoryStore())
    const signals = await catalogue.signals("opencode-risky")
    expect(signals).toMatchObject({ deprecated: "use opencode-safe", installScripts: ["postinstall"], published: "2026-03-01T00:00:00Z", archived: true, category: "tools", categoryLabel: "Tools" })
    // The whole OpenDock listing comes along, so a configured plugin can show what a catalogue row shows.
    expect(signals.listing?.name).toBe("opencode-risky")
    // Answered from the cache the second time.
    await catalogue.signals("opencode-risky")
    expect(npm.calls).toHaveLength(1)
  })

  test("OpenDock's own deprecated flag is worded plainly when npm gives no message", async () => {
    const catalogue = new Catalogue(dock({ deprecated: true }) as never, new NpmClient(registry({ version: "1.0.0" }).impl as never, "https://npm.test"), memoryStore())
    expect((await catalogue.signals("opencode-risky")).deprecated).toContain("deprecated")
  })

  test("one source failing leaves its fields empty, and both failing is quiet", async () => {
    const onlyNpm = new Catalogue(dock(undefined) as never, new NpmClient(registry({ version: "1.0.0", scripts: { preinstall: "x" } }).impl as never, "https://npm.test"), memoryStore())
    expect(await onlyNpm.signals("opencode-risky")).toEqual({ deprecated: "", installScripts: ["preinstall"], published: "", archived: false, category: "", categoryLabel: "", description: "", repository: "", listing: null })
    const neither = new Catalogue(dock(undefined) as never, new NpmClient(registry(undefined).impl as never, "https://npm.test"), memoryStore())
    expect(await neither.signals("opencode-risky")).toEqual({ deprecated: "", installScripts: [], published: "", archived: false, category: "", categoryLabel: "", description: "", repository: "", listing: null })
  })
})
