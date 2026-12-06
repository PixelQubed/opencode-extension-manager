import { describe, expect, test } from "bun:test"
import { MAX_SET_BYTES, MAX_SET_PLUGINS, PLUGIN_SET_FORMAT, buildPluginSet, parsePluginSet, planImport, serialisePluginSet } from "../src/core/plugin-set"

const NOW = new Date("2026-12-06T12:00:00Z")
const entry = (spec: string, kind: "npm" | "git" | "local", extra: Record<string, unknown> = {}) => ({ spec, kind, self: false, status: "active" as const, rule: "", ...extra })
const file = (plugins: unknown, extra: Record<string, unknown> = {}) => JSON.stringify({ format: PLUGIN_SET_FORMAT, version: 1, plugins, ...extra })

describe("building a set", () => {
  test("keeps npm and Git plugins, leaves out local ones and the manager itself, and records disabled ones", () => {
    const { set, left } = buildPluginSet(
      [
        entry("@acme/opencode-a@1.2.3", "npm"),
        entry("opencode-b", "npm", { status: "disabled" }),
        entry("github:acme/tool#" + "a".repeat(40), "git"),
        entry("./my-plugin", "local"),
        entry("@pixelqubed/opencode-extension-manager@0.9.0", "npm", { self: true }),
        entry("opencode-c", "npm", { rule: "-opencode-c" }),
        entry("OPENCODE-B", "npm"),
      ],
      NOW,
    )
    expect(set.plugins).toEqual([
      { spec: "@acme/opencode-a@1.2.3", enabled: true },
      { spec: "opencode-b", enabled: false },
      { spec: "github:acme/tool#" + "a".repeat(40), enabled: true },
      { spec: "opencode-c", enabled: false },
    ])
    expect(left).toEqual({ local: 1, self: 1 })
    expect(set.exportedAt).toBe("2026-12-06T12:00:00.000Z")
  })

  test("what is written is read back unchanged", () => {
    const { set } = buildPluginSet([entry("@acme/opencode-a@1.2.3", "npm"), entry("opencode-b", "npm", { status: "disabled" })], NOW)
    const read = parsePluginSet(serialisePluginSet(set))
    expect(read.ok && read.problems).toEqual([])
    expect(read.ok && read.plugins.map((plugin) => [plugin.name, plugin.version, plugin.enabled])).toEqual([
      ["@acme/opencode-a", "1.2.3", true],
      ["opencode-b", "", false],
    ])
  })
})

describe("reading a set", () => {
  test("refuses what is not a plugin set, with the reason", () => {
    expect(parsePluginSet("not json")).toEqual({ ok: false, error: "The file is not valid JSON." })
    expect(parsePluginSet("[]")).toMatchObject({ ok: false })
    expect(parsePluginSet(JSON.stringify({ format: "other", version: 1, plugins: [] }))).toMatchObject({ ok: false })
    expect(parsePluginSet(file([], { version: 2 }))).toMatchObject({ ok: false, error: expect.stringContaining("version 2") })
    expect(parsePluginSet(JSON.stringify({ format: PLUGIN_SET_FORMAT, version: 1 }))).toMatchObject({ ok: false })
    expect(parsePluginSet("x".repeat(MAX_SET_BYTES + 1))).toMatchObject({ ok: false, error: expect.stringContaining("larger") })
    expect(parsePluginSet(file(Array.from({ length: MAX_SET_PLUGINS + 1 }, (_, index) => ({ spec: `opencode-p${index}` }))))).toMatchObject({ ok: false })
  })

  test("a bad entry is reported and skipped, never trusted", () => {
    const read = parsePluginSet(
      file([
        { spec: "opencode-good@2.0.0" },
        { spec: "./local-plugin" },
        { spec: "C:\\plugins\\mine" },
        { spec: "../../etc/passwd" },
        { spec: "not a package name" },
        { spec: "opencode-good@3.0.0" },
        { spec: "github:acme/tool; rm -rf /" },
        { spec: "https://example.com/not-a-repo" },
        { spec: 42 },
        null,
        { name: "no-spec" },
        { spec: "x\u0000y" },
        { spec: "a".repeat(500) },
      ]),
    )
    expect(read.ok).toBe(true)
    if (!read.ok) return
    expect(read.plugins.map((plugin) => plugin.spec)).toEqual(["opencode-good@2.0.0"])
    expect(read.problems).toHaveLength(12)
    expect(read.problems.some((problem) => problem.includes("repeats"))).toBe(true)
    expect(read.problems.some((problem) => problem.includes("local plugin"))).toBe(true)
  })

  test("versions: exact is kept, a tag or range means the newest, Git keeps its spec", () => {
    const read = parsePluginSet(file([{ spec: "a@1.2.3" }, { spec: "b@latest" }, { spec: "c@^2.0.0" }, { spec: "d" }, { spec: "github:acme/tool#" + "b".repeat(40), enabled: false }]))
    expect(read.ok && read.plugins.map((plugin) => [plugin.name, plugin.version, plugin.kind, plugin.enabled])).toEqual([
      ["a", "1.2.3", "npm", true],
      ["b", "", "npm", true],
      ["c", "", "npm", true],
      ["d", "", "npm", true],
      ["github:acme/tool#" + "b".repeat(40), "", "git", false],
    ])
  })
})

describe("planning an import", () => {
  test("installs what is missing and leaves what is configured, noting a different spec", () => {
    const read = parsePluginSet(file([{ spec: "@acme/a@1.0.0" }, { spec: "b@2.0.0" }, { spec: "c" }, { spec: "github:acme/tool#" + "c".repeat(40) }, { spec: "github:acme/other" }]))
    if (!read.ok) throw new Error(read.error)
    const plan = planImport(read.plugins, [
      { kind: "npm", name: "@ACME/a", spec: "@ACME/a@1.0.0" },
      { kind: "npm", name: "b", spec: "b@2.5.0" },
      { kind: "git", name: "x", spec: "github:acme/tool#" + "d".repeat(40) },
      { kind: "local", name: "c", spec: "./c" },
    ])
    expect(plan.map((item) => [item.kind === "git" ? "git" : item.name, item.action, item.note])).toEqual([
      ["@acme/a", "configured", ""],
      ["b", "configured", "b@2.5.0"],
      ["c", "install", ""],
      ["git", "configured", "github:acme/tool#" + "d".repeat(40)],
      ["git", "install", ""],
    ])
  })
})
