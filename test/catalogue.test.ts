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
