import { expect, test } from "bun:test"
import { clean, discover, filterEntries, fit, installed } from "../src/tui/entries"

test("server state is separate from available TUI parts and does not expose targets or errors", () => {
  const rows = installed([
    { source: { type: "builtin" }, features: { server: true }, state: { status: "active" } },
    { id: "a", source: { type: "local", path: "PRIVATE" }, features: { tui: true }, state: { status: "active" } },
    { source: { type: "package", target: "https://PRIVATE@example.org/code.git" }, features: {}, state: { status: "failed", error: "PRIVATE" } },
    { id: "b", source: { type: "package", target: "@example/demo@1.0.0", version: "1.0.0", outdated: true },
      features: { server: true, gui: true }, state: { status: "active" } },
  ])
  expect(rows.map(r => r.status)).toEqual(["Listed", "Active", "Failed"])
  expect(filterEntries(rows, "Desktop EXAMPLE")[0]?.subtitle).toBe("@example/demo  1.0.0  ·  Update Available")
  expect(JSON.stringify(rows)).not.toContain("PRIVATE")
  expect(clean("\x1b[31mred\x1b[m\n\u202etext")).toBe("red  text")
  expect(fit("猫猫a", 4)).toBe("猫…")
})

test("Discover reads one public snapshot and searches locally", async () => {
  const urls: string[] = []
  const rows = await discover("2.5.1", new AbortController().signal, async (url, init) => {
    urls.push(url)
    expect(init?.credentials).toBe("omit")
    return Response.json({ api: 1, categories: [], plugins: [
      { name: "demo", description: "Colour scheme", opencode: "v2" },
      { name: "legacy", archived: true, opencode: "v1" },
    ] })
  })
  expect(filterEntries(rows, "scheme demo")[0]?.status).toBe("V2")
  expect(rows[1]?.status).toBe("Archived")
  expect(urls).toEqual(["https://www.opendock.net/api/v1/catalog?locale=en"])
})

test("closing the page aborts discovery", async () => {
  const scope = new AbortController()
  const result = discover("2.5.1", scope.signal, (_, init) => new Promise((_resolve, reject) => {
    init!.signal!.addEventListener("abort", () => reject(new Error("closed")))
  }))
  scope.abort()
  await expect(result).rejects.toThrow("closed")
})
