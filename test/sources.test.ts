import { describe, expect, test } from "bun:test"
import { Catalogue, memoryStore } from "../src/core/catalogue"
import { SourceError } from "../src/core/http"
import {
  BUILTIN_SOURCES,
  type SourceConfig,
  addSource,
  checkSource,
  gitSpec,
  mergeListings,
  parseGitLocation,
  parseManifest,
  pinGitSpec,
  rawUrl,
  readSource,
  removeSource,
  resolveCommit,
  sameRepository,
  updateSource,
  withBuiltins,
} from "../src/core/sources"

const SHA = "0123456789abcdef0123456789abcdef01234567"

const json = (value: unknown, init: ResponseInit = {}) => new Response(JSON.stringify(value), { status: 200, headers: { "content-type": "application/json" }, ...init })

function fetchOf(routes: Record<string, () => Response>) {
  const calls: string[] = []
  const impl = async (url: string) => {
    calls.push(url)
    const route = routes[url]
    return route ? route() : new Response("not found", { status: 404 })
  }
  return { impl, calls }
}

const manifestSource: SourceConfig = { id: "src-1", kind: "manifest", label: "Team", url: "https://example.com/c.json", enabled: true, builtin: false, addedAt: 1 }
const gitSource: SourceConfig = { id: "src-2", kind: "git", label: "owner/repo", url: "https://github.com/owner/repo", enabled: true, builtin: false, addedAt: 2 }

describe("addresses", () => {
  test("reads GitHub and GitLab forms", () => {
    expect(parseGitLocation("https://github.com/owner/repo.git")).toEqual({ host: "github", owner: "owner", repo: "repo", ref: "" })
    expect(parseGitLocation("github:owner/repo#v1.0.0")).toEqual({ host: "github", owner: "owner", repo: "repo", ref: "v1.0.0" })
    expect(parseGitLocation("https://gitlab.com/group/sub/repo#main")).toEqual({ host: "gitlab", owner: "group/sub", repo: "repo", ref: "main" })
    expect(parseGitLocation("https://github.com/a/b/c")).toBeUndefined()
    expect(parseGitLocation("https://example.com/a/b")).toBeUndefined()
    expect(parseGitLocation("http://github.com/a/b")).toBeUndefined()
  })

  test("raw files and specs", () => {
    const location = parseGitLocation("github:o/r#dev")!
    expect(rawUrl(location, "package.json")).toBe("https://raw.githubusercontent.com/o/r/dev/package.json")
    expect(rawUrl({ ...location, ref: "" }, "package.json")).toBe("https://raw.githubusercontent.com/o/r/HEAD/package.json")
    expect(gitSpec(location, SHA)).toBe(`github:o/r#${SHA}`)
    expect(pinGitSpec("https://github.com/o/r", SHA.toUpperCase())).toBe(`github:o/r#${SHA}`)
    expect(pinGitSpec("https://github.com/o/r", "main")).toBe("")
    expect(sameRepository("github:o/r#a", "https://github.com/O/R.git")).toBe(true)
    expect(sameRepository("github:o/r", "github:o/other")).toBe(false)
  })

  test("refuses unsafe or unusable addresses", () => {
    expect(checkSource("manifest", "https://example.com/c.json")).toBe("")
    expect(checkSource("manifest", "http://127.0.0.1:8080/c.json")).toMatch(/local catalogue/)
    expect(checkSource("manifest", "http://127.0.0.1:8080/c.json", true)).toBe("")
    expect(checkSource("manifest", "https://example.com/c.json", true)).toMatch(/localhost/)
    expect(checkSource("manifest", "http://example.com/c.json")).toMatch(/https/)
    expect(checkSource("manifest", "https://user:secret@example.com/c.json")).toMatch(/password/)
    expect(checkSource("manifest", "file:///c.json")).toMatch(/https/)
    expect(checkSource("manifest", "not a url")).toMatch(/https/)
    expect(checkSource("git", "https://example.com/o/r")).toMatch(/GitHub or GitLab/)
    expect(checkSource("npm", "")).toMatch(/built in/)
  })
})

describe("manifests", () => {
  test("keeps valid entries, counts the rest and never guesses", () => {
    const result = parseManifest(
      {
        opencodeCatalogue: 1,
        name: "Team",
        plugins: [
          { npm: "opencode-a", version: "1.2.0", title: "A", homepage: "javascript:alert(1)", repository: "https://github.com/o/a" },
          { git: "github:o/b#v1", title: "B" },
          { npm: "Not Valid" },
          { npm: "opencode-c", git: "github:o/c" },
          {},
          "text",
        ],
      },
      manifestSource,
    )
    expect(result.name).toBe("Team")
    expect(result.skipped).toBe(4)
    expect(result.plugins.map((plugin) => plugin.install)).toEqual([
      { kind: "npm", name: "opencode-a", version: "1.2.0" },
      { kind: "git", spec: "github:o/b#v1" },
    ])
    expect(result.plugins[0]!.item.page).toBe("https://github.com/o/a")
    expect(result.plugins[0]!.item.sources).toEqual([{ id: "src-1", label: "Team", version: "1.2.0" }])
    expect(result.plugins[1]!.item.git).toBe("github:o/b#v1")
  })

  test("refuses a document that is not a version 1 catalogue", () => {
    expect(() => parseManifest({ plugins: [] }, manifestSource)).toThrow(SourceError)
    expect(() => parseManifest({ opencodeCatalogue: 2, plugins: [] }, manifestSource)).toThrow(/version 1/)
  })

  test("merging keeps every source and its version", () => {
    const one = parseManifest({ opencodeCatalogue: 1, plugins: [{ npm: "opencode-a", version: "1.0.0" }] }, manifestSource).plugins.map((plugin) => plugin.item)
    const two = parseManifest({ opencodeCatalogue: 1, plugins: [{ npm: "opencode-a", version: "1.1.0", description: "filled" }] }, { ...manifestSource, id: "src-9", label: "Other" }).plugins.map(
      (plugin) => plugin.item,
    )
    const merged = mergeListings([one, two])
    expect(merged).toHaveLength(1)
    expect(merged[0]!.description).toBe("filled")
    expect(merged[0]!.sources).toEqual([
      { id: "src-1", label: "Team", version: "1.0.0" },
      { id: "src-9", label: "Other", version: "1.1.0" },
    ])
  })
})

describe("reading sources", () => {
  test("a manifest URL", async () => {
    const fake = fetchOf({ "https://example.com/c.json": () => json({ opencodeCatalogue: 1, plugins: [{ npm: "opencode-a" }] }) })
    const result = await readSource(manifestSource, fake.impl)
    expect(result.plugins).toHaveLength(1)
  })

  test("a repository: its catalogue file first, then package.json", async () => {
    const withCatalogue = fetchOf({
      "https://raw.githubusercontent.com/owner/repo/HEAD/opencode-catalogue.json": () => json({ opencodeCatalogue: 1, plugins: [{ npm: "opencode-x" }] }),
    })
    expect((await readSource(gitSource, withCatalogue.impl)).plugins[0]!.item.name).toBe("opencode-x")
    const plain = fetchOf({
      "https://raw.githubusercontent.com/owner/repo/HEAD/package.json": () => json({ name: "opencode-repo", description: "One plugin", version: "0.3.0" }),
    })
    const result = await readSource(gitSource, plain.impl)
    expect(plain.calls).toHaveLength(2)
    expect(result.plugins[0]!.install).toEqual({ kind: "git", spec: "github:owner/repo" })
    expect(result.plugins[0]!.item).toMatchObject({ title: "opencode-repo", description: "One plugin", version: "0.3.0", page: "https://github.com/owner/repo" })
  })

  test("a repository with neither file says so", async () => {
    await expect(readSource(gitSource, fetchOf({}).impl)).rejects.toThrow(/neither opencode-catalogue.json nor package.json/)
  })

  test("refuses an oversized reply, declared or streamed", async () => {
    const big = "x".repeat(1024 * 1024 + 10)
    const declared = fetchOf({ "https://example.com/c.json": () => new Response(big, { headers: { "content-length": String(big.length) } }) })
    await expect(readSource(manifestSource, declared.impl)).rejects.toThrow(/KiB/)
    const streamed = fetchOf({ "https://example.com/c.json": () => new Response(new Blob([big]).stream()) })
    await expect(readSource(manifestSource, streamed.impl)).rejects.toThrow(/KiB/)
  })

  test("refuses a redirect to plain HTTP", async () => {
    const response = json({ opencodeCatalogue: 1, plugins: [] })
    Object.defineProperty(response, "url", { value: "http://evil.example/c.json" })
    await expect(readSource(manifestSource, fetchOf({ "https://example.com/c.json": () => response }).impl)).rejects.toThrow(/redirected/)
  })

  test("never follows a catalogue redirect to a second loopback endpoint", async () => {
    let reached = 0
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch(req) {
        if (new URL(req.url).pathname === "/redirect") return new Response(null, { status: 302, headers: { location: "/target" } })
        reached++
        return json({ opencodeCatalogue: 1, plugins: [] })
      },
    })
    try {
      const source = { ...manifestSource, url: `http://127.0.0.1:${server.port}/redirect` }
      await expect(readSource(source)).rejects.toThrow()
      expect(reached).toBe(0)
    } finally {
      server.stop(true)
    }
  })

  test("resolves a commit, or says nothing when the host does not", async () => {
    const github = fetchOf({ "https://api.github.com/repos/o/r/commits/main": () => new Response(SHA) })
    expect(await resolveCommit("github:o/r#main", github.impl)).toBe(SHA)
    expect(await resolveCommit("github:o/r#main", fetchOf({}).impl)).toBe("")
    const gitlab = fetchOf({ "https://gitlab.com/api/v4/projects/g%2Fr/repository/commits?per_page=1": () => json([{ id: SHA }]) })
    expect(await resolveCommit("https://gitlab.com/g/r", gitlab.impl)).toBe(SHA)
    expect(await resolveCommit(`github:o/r#${SHA}`, fetchOf({}).impl)).toBe(SHA)
  })
})

describe("editing the list", () => {
  test("adds, refuses duplicates, edits, disables and removes", () => {
    const added = addSource([], { kind: "git", url: "https://github.com/o/r", label: "" }, 1000)
    expect(added.ok).toBe(true)
    if (!added.ok) return
    expect(added.source).toMatchObject({ label: "o/r", enabled: true, builtin: false })
    expect(addSource(added.sources, { kind: "git", url: "github:O/R", label: "" }, 2000)).toMatchObject({ ok: false })
    expect(addSource(added.sources, { kind: "manifest", url: "http://example.com", label: "" }, 2000)).toMatchObject({ ok: false })

    const renamed = updateSource(added.sources, added.source.id, { label: "Mine", enabled: false })
    expect(renamed).toMatchObject({ ok: true, source: { label: "Mine", enabled: false } })
    if (!renamed.ok) return
    expect(updateSource(renamed.sources, added.source.id, { url: "https://example.com/x" })).toMatchObject({ ok: false })

    const builtin = updateSource(renamed.sources, "npm", { enabled: false })
    expect(builtin.ok).toBe(true)
    if (!builtin.ok) return
    expect(withBuiltins(builtin.sources).find((source) => source.id === "npm")!.enabled).toBe(false)
    expect(updateSource(builtin.sources, "npm", { label: "x" })).toMatchObject({ ok: false })
    expect(removeSource(builtin.sources, "opendock")).toMatchObject({ ok: false })

    const removed = removeSource(builtin.sources, added.source.id)
    expect(removed.ok && withBuiltins(removed.sources).map((source) => source.id)).toEqual(["opendock", "npm"])
  })
})

describe("searching sources", () => {
  const opendock = { catalogue: async () => ({ categories: [], plugins: [{ keywords: [], item: { name: "opencode-a", title: "A", description: "", category: "", categoryLabel: "", health: "ok", generation: "v2", page: "", source: "opendock" } }] }) }
  const npm = { search: async () => ({ total: 0, items: [] }), latestManifest: async () => ({ name: "x", version: "1.0.0", peerDependencies: { "@opencode-ai/plugin": "^2" } }) }

  test("all sources merge, and one failing source is named without hiding the others", async () => {
    const fake = fetchOf({ "https://example.com/c.json": () => json({ opencodeCatalogue: 1, plugins: [{ npm: "opencode-a", version: "1.1.0" }, { git: "github:o/b" }] }) })
    const catalogue = new Catalogue(opendock as never, npm as never, memoryStore(), { fetch: fake.impl })
    const sources = [...BUILTIN_SOURCES, manifestSource, gitSource]
    const result = await catalogue.search({ query: "", source: "all" }, "2.4.4", sources)
    const a = result.items.find((item) => item.name === "opencode-a")!
    expect(a.sources?.map((source) => source.id)).toEqual(["opendock", "src-1"])
    expect(result.items.some((item) => item.git === "github:o/b")).toBe(true)
    expect(result.provenance.error).toMatch(/owner\/repo/)
    expect(result.bySource?.find((status) => status.id === "src-2")?.error).toMatch(/neither/)
    expect(result.bySource?.find((status) => status.id === "src-1")).toMatchObject({ count: 2, error: "" })
  })

  test("cached listings use the renamed source in result provenance", async () => {
    const fake = fetchOf({ "https://example.com/c.json": () => json({ opencodeCatalogue: 1, plugins: [{ git: "github:o/b" }] }) })
    const catalogue = new Catalogue(opendock as never, npm as never, memoryStore(), { fetch: fake.impl })
    await catalogue.search({ query: "", source: manifestSource.id }, "2.4.4", [manifestSource])
    const renamed = { ...manifestSource, label: "Renamed" }
    const result = await catalogue.search({ query: "", source: renamed.id }, "2.4.4", [renamed])
    expect(result.items[0]!.sources?.[0]?.label).toBe("Renamed")
    expect(fake.calls).toHaveLength(1)
  })

  test("a disabled or removed source is refused by name", async () => {
    const catalogue = new Catalogue(opendock as never, npm as never, memoryStore(), { fetch: fetchOf({}).impl })
    await expect(catalogue.search({ query: "", source: "src-1" }, "2.4.4", [...BUILTIN_SOURCES, { ...manifestSource, enabled: false }])).rejects.toThrow(/disabled/)
    await expect(catalogue.search({ query: "", source: "gone" }, "2.4.4", BUILTIN_SOURCES)).rejects.toThrow(/no source/)
  })

  test("a cached listing is served stale when the source fails, and a new address never reuses it", async () => {
    let up = true
    const impl = async (url: string) => (up && url === "https://example.com/c.json" ? json({ opencodeCatalogue: 1, plugins: [{ npm: "opencode-a" }] }) : new Response("", { status: 503 }))
    const catalogue = new Catalogue(opendock as never, npm as never, memoryStore(), { fetch: impl })
    await catalogue.listing(manifestSource, false)
    up = false
    const stale = await catalogue.listing(manifestSource, true)
    expect(stale).toMatchObject({ stale: true })
    expect(stale.error).toMatch(/503/)
    await expect(catalogue.listing({ ...manifestSource, url: "https://example.com/other.json" }, false)).rejects.toThrow(/503/)
  })
})

test("a repository's package.json says which OpenCode it is for", async () => {
  const fake = fetchOf({
    "https://raw.githubusercontent.com/owner/repo/HEAD/package.json": () =>
      json({ name: "opencode-repo", peerDependencies: { "@opencode/plugin": "^2" }, exports: { "./gui-experimental": "./dist/gui.js" } }),
  })
  expect((await readSource(gitSource, fake.impl)).plugins[0]!.item).toMatchObject({ generation: "v2", desktop: true })
})
