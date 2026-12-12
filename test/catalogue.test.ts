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

const snapshot = (plugins: unknown[]) => ({
  api: 1, locale: "en", plugins,
  categories: [{ id: "tools", name: "Tools & Commands", count: plugins.length }, { id: "other", name: "Other", count: 0 }],
})

describe("OpenDock public API", () => {
  test("compact records use category labels and server order, dropping invalid and duplicate names", async () => {
    const server = fakeFetch((url, body, init) => {
      expect(url).toBe("https://www.opendock.net/api/v1/catalog?locale=en")
      expect(init).toMatchObject({ method: "GET", redirect: "error", credentials: "omit" })
      expect(body).toBeUndefined()
      return json(snapshot([null, row("../bad"), row("@acme/opencode-x", { category: "tools" }), row("@ACME/opencode-x")]))
    })
    const result = await new OpenDockClient(server.impl).catalogue()
    expect(result.categories).toEqual([{ id: "tools", label: "Tools & Commands", count: 4 }])
    expect(result.plugins).toHaveLength(1)
    expect(result.plugins[0]!.item).toMatchObject({ name: "@acme/opencode-x", generation: "v2", desktop: true, health: "ok",
      categoryLabel: "Tools & Commands", page: "https://www.opendock.net/plugins/acme--opencode-x/" })
  })

  test("scoped details require a matching name and read health reasons without trusting install commands", async () => {
    const server = fakeFetch(() => json({ api: 1, ...row("@acme/x"), healthReasons: ["Archived", null],
      install: { command: "ignored" }, recentVersions: [null, { version: "2.0.0", published: "2026-12-10" }] }))
    const client = new OpenDockClient(server.impl)
    const plugin = await client.plugin("@acme/x")
    expect(server.calls[0]!.url).toBe("https://www.opendock.net/api/v1/plugin?name=%40acme%2Fx")
    expect(plugin).toMatchObject({ healthReasons: ["Archived"], recentVersions: [{ version: "2.0.0", published: "2026-12-10" }] })
    expect(plugin).not.toHaveProperty("install")
    await expect(client.plugin("other")).rejects.toThrow("no matching plugin")
    await expect(client.plugin("../bad")).rejects.toThrow("Invalid npm")
    expect(server.calls).toHaveLength(2)
  })

  test("bad replies are errors so a usable snapshot can survive a failed refresh", async () => {
    for (const body of [null, { api: 2, plugins: [] }, { api: 1 }, snapshot([]), snapshot([{}, null])]) {
      await expect(new OpenDockClient(async () => json(body)).catalogue()).rejects.toThrow("OpenDock")
    }
    await expect(new OpenDockClient(async () => json({}, { "content-length": "9000000" })).catalogue()).rejects.toThrow("KiB")
    await expect(new OpenDockClient(async () => new Response("", { status: 502 })).catalogue()).rejects.toThrow("HTTP 502")
  })

  test("toItem rejects rows without a name", () => {
    expect(toItem({ title: "x" })).toBeUndefined()
    expect(pageOf("plain")).toBe("https://www.opendock.net/plugins/plain/")
  })
})

class FakeDock {
  fail: Error | undefined
  searches = 0
  async catalogue() {
    this.searches++
    if (this.fail) throw this.fail
    return { plugins: [{ item: toItem(row("opencode-a"))!, keywords: [] }], categories: [] }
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

  test("missing README text comes from the exact public npm release and never a private registry name", async () => {
    const mirror = "https://cdn.jsdelivr.net/npm/@acme/x@1.2.3/README.md"
    const server = fakeFetch((url) => url === mirror ? new Response("# Published") : json({ versions: { "1.2.3": {} } }))
    const npm = new NpmClient(server.impl)
    const catalogue = new Catalogue(new FakeDock() as never, npm, memoryStore())
    expect((await catalogue.detail("@acme/x", "2.4.5")).readme).toBe("# Published")
    expect(server.calls.at(-1)?.url).toBe(mirror)
    await catalogue.detail("@acme/x", "2.4.5")
    expect(server.calls).toHaveLength(2)
    npm.setRegistry("https://private.test")
    expect((await catalogue.detail("@private/x", "2.4.5")).readme).toBe("")
    expect(server.calls).toHaveLength(3)
  })

  test("an unavailable README leaves full package details usable", async () => {
    const server = fakeFetch((url) => url.startsWith("https://cdn.jsdelivr.net/") ? new Response(null, { status: 404 }) : json({ versions: { "1.0.0": {} } }))
    const catalogue = new Catalogue(new FakeDock() as never, new NpmClient(server.impl), memoryStore())
    expect(await catalogue.detail("example", "2.4.5")).toMatchObject({ latest: "1.0.0", readme: "", error: "" })
  })

  test("details report an npm failure instead of an empty package", async () => {
    const catalogue = new Catalogue(new FakeDock() as never, new NpmClient(npmRegistry().impl as never, "https://npm.test"), memoryStore())
    const detail = await catalogue.detail("missing-package", "2.4.4")
    expect(detail.versions).toEqual([])
    expect(detail.error).toContain("HTTP 404")
  })
})

describe("catalogue paging", () => {
  function pagedDock(count: number) {
    const plugins = Array.from({ length: count }, (_, i) => row(`opencode-${i}`, {
      category: "tools", stars: i, downloadsMonth: count - i, desktop: i % 2 === 0, opencode: i % 3 ? "both" : "v1",
      updatedAt: i === 9 ? "2026-12-09" : "2025-01-01", keywords: i === 9 ? ["custom-tag"] : [],
      avatar: "https://avatars.githubusercontent.com/u/42", archived: true,
    }))
    const server = fakeFetch((url) => url.includes("/search?") ? json({ api: 1, plugins: [plugins[15]] }) : json(snapshot(plugins)))
    return { dock: new OpenDockClient(server.impl), calls: server.calls }
  }

  test("one snapshot serves the whole ranking, local filters, row signals and avatars", async () => {
    const { dock, calls } = pagedDock(160)
    const catalogue = new Catalogue(dock, new NpmClient(npmRegistry().impl, "https://npm.test"), memoryStore())
    const search = (extra = {}) => catalogue.search({ query: "", source: "opendock", ...extra }, "2.4.4")
    const names: string[] = []
    for (const offset of [0, 50, 100, 150]) {
      const page = await search({ offset })
      expect(page.total).toBe(160)
      expect(page.hasMore).toBe(offset < 150)
      names.push(...page.items.map((item) => item.name))
    }
    expect(names).toEqual(Array.from({ length: 160 }, (_, i) => `opencode-${i}`))
    expect((await search({ category: "tools", generation: "v2" })).total).toBe(106)
    expect((await search({ category: "other" })).total).toBe(0)
    expect((await search({ generation: "desktop" })).total).toBe(80)
    expect((await search({ query: "PLUGIN custom-TAG" })).total).toBe(1)
    expect((await search({ sort: "stars" })).items[0]!.name).toBe("opencode-159")
    expect((await search({ sort: "updated" })).items[0]!.name).toBe("opencode-9")
    expect((await search({ sort: "downloads" })).items[0]!.name).toBe("opencode-0")
    expect((await search()).items[0]!.name).toBe("opencode-0")
    expect(await catalogue.signals("opencode-9")).toMatchObject({ archived: true, published: "2026-12-09" })
    expect(await catalogue.avatar("opencode-9")).toBe("https://avatars.githubusercontent.com/u/42?s=96")
    expect(calls).toHaveLength(1)
    const trends = await search({ sort: "trending" })
    expect(trends.items[0]!.name).toBe("opencode-15")
    expect(trends.total).toBe(160)
    expect(calls).toHaveLength(2)
  })

  test("a malformed refresh preserves the full snapshot and a failed trend request keeps every match", async () => {
    let valid = true
    const dock = new OpenDockClient(async () => json(valid ? snapshot([row("one"), row("two")]) : { api: 1 }))
    const catalogue = new Catalogue(dock, new NpmClient(npmRegistry().impl), memoryStore())
    const input = { query: "", source: "opendock" }
    await catalogue.search(input, "")
    valid = false
    const stale = await catalogue.search({ ...input, refresh: true }, "")
    expect(stale.provenance).toMatchObject({ stale: true, fallback: false })
    expect(stale.total).toBe(2)
    const trends = await catalogue.search({ ...input, sort: "trending" }, "")
    expect(trends.provenance.error).toContain("Trending unavailable")
    expect(trends.items.map((item) => item.name)).toEqual(["one", "two"])
  })

  test("the snapshot survives detail cache eviction and restart, refreshes and clears independently", async () => {
    const { dock, calls } = pagedDock(7)
    const snapshotStore = memoryStore()
    const open = () => new Catalogue(dock, new NpmClient(npmRegistry().impl, "https://npm.test"), memoryStore(), { snapshotStore, maxEntries: 1 })
    const catalogue = open()
    const input = { query: "", source: "opendock" }
    await catalogue.search(input, "")
    await catalogue.signals("opencode-1")
    await catalogue.signals("opencode-2")
    const restarted = open()
    expect((await restarted.search(input, "")).total).toBe(7)
    expect(calls).toHaveLength(1)
    await restarted.search({ ...input, refresh: true }, "")
    expect(calls).toHaveLength(2)
    await restarted.clear()
    await open().search(input, "")
    expect(calls).toHaveLength(3)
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
})

describe("catalogue signals", () => {
  const registry = (body: Record<string, unknown> | undefined) =>
    fakeFetch((url) => (url.endsWith("/opencode-risky/latest") && body ? json(body) : new Response("not found", { status: 404 })))
  const dock = (plugin: Record<string, unknown> | undefined) => ({
    async plugin() {
      if (!plugin) throw new Error("not listed")
      return { item: toItem(row("opencode-risky"))!, license: "MIT", deprecated: false, archived: false, owner: "", npm: "", repository: "", homepage: "", healthReasons: [], surfaces: [], recentVersions: [], readme: "", ...plugin }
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
