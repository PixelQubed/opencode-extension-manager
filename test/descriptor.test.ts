import { describe, expect, test } from "bun:test"
import { applyOverrides, combineLayers, covers, deepDefaults, parseDescriptor, schemaUrlProblem, setPointers } from "../src/core/descriptor"
import { applyChanges, changes, parseJsonc } from "../src/core/jsonc-edit"
import { validate } from "../src/core/options"
import { BUNDLED } from "../src/descriptors"

const base = {
  format: 1,
  package: "opencode-x",
  versions: "1.2.3",
  verified: { version: "1.2.3", on: "2026-12-05", evidence: ["src/config.ts"] },
  targets: [{ kind: "file", id: "x", label: "X settings", names: ["x.jsonc"], project: "nearest", applies: "restart" }],
}

describe("descriptors", () => {
  test("every bundled descriptor parses", () => {
    for (const raw of BUNDLED) expect(parseDescriptor(raw).errors).toEqual([])
    expect(BUNDLED.length).toBe(3)
  })

  test("the bundled DCP descriptor pins the verified schema and covers only 3.2.2", () => {
    const dcp = BUNDLED.map((raw) => parseDescriptor(raw).descriptor!).find((item) => item.package === "@tarquinen/opencode-dcp")!
    const target = dcp.targets[0]!
    expect(target).toMatchObject({ kind: "file", names: ["dcp.jsonc", "dcp.json"], global: true, configDir: true, project: "nearest", applies: "restart" })
    // DCP 3.2.2 mergeLayer: these lists are added together across files, the model limit maps replaced whole.
    expect(target.kind === "file" && target.combine).toEqual({
      "/commands/protectedTools": "union", "/compress/protectedTools": "union", "/strategies/deduplication/protectedTools": "union",
      "/strategies/purgeErrors/protectedTools": "union", "/protectedFilePatterns": "union", "/compress/modelMaxLimits": "replace", "/compress/modelMinLimits": "replace",
    })
    expect(target.schema).toEqual({
      url: "https://raw.githubusercontent.com/Opencode-DCP/opencode-dynamic-context-pruning/v3.2.2/dcp.schema.json",
      sha256: "8f6c726198215704fd478fdc896246d39dd8486119d247b2804a57961753cf27",
    })
    expect(covers(dcp, "3.2.2")).toBe(true)
    expect(covers(dcp, "3.3.0")).toBe(false)
  })

  test("plugins without settings say why instead of listing targets", () => {
    const none = BUNDLED.map((raw) => parseDescriptor(raw).descriptor!).filter((item) => item.targets.length === 0)
    expect(none.map((item) => item.package).sort()).toEqual(["@chenlongapps/opencode-token-usage", "opencode-antigravity-acp"])
    for (const item of none) expect(item.none.length).toBeGreaterThan(20)
    const antigravity = none.find((item) => item.package === "opencode-antigravity-acp")!
    expect(antigravity.environment.map((item) => [item.name, item.secret])).toEqual([["AGY_BIN", false], ["ANTIGRAVITY_ACP_AUTH_METHOD", false], ["GEMINI_API_KEY", true]])
  })

  test("file names are bare names: no folders, no escapes", () => {
    for (const name of ["../x.json", "sub/x.json", "C:\\x.json", "/etc/x.json", "x.txt", ".x.json"]) {
      const result = parseDescriptor({ ...base, targets: [{ ...base.targets[0], names: [name] }] })
      expect(result.descriptor).toBeUndefined()
      expect(result.errors.join()).toContain("bare")
    }
  })

  test("remote schemas need https, an allow-listed host and a hash, and only bundled descriptors may name one", () => {
    expect(schemaUrlProblem("http://raw.githubusercontent.com/a/b.json")).toBe("must use https")
    expect(schemaUrlProblem("https://example.com/a.json")).toContain("must be on")
    expect(schemaUrlProblem("https://user:pw@raw.githubusercontent.com/a.json")).toContain("credentials")
    const url = "https://raw.githubusercontent.com/o/r/v1/s.json"
    const withUrl = (schema: unknown) => ({ ...base, targets: [{ ...base.targets[0], schema }] })
    expect(parseDescriptor(withUrl({ url })).errors.join()).toContain("sha256")
    expect(parseDescriptor(withUrl({ url, sha256: "a".repeat(64) })).errors).toEqual([])
    expect(parseDescriptor(withUrl({ url, sha256: "a".repeat(64) }), true).errors.join()).toContain("only allowed in descriptors bundled")
    expect(parseDescriptor(withUrl({ file: "../schema.json" }), true).errors.join()).toContain("inside the package")
    expect(parseDescriptor(withUrl({ file: "schema/x.json" }), true).errors).toEqual([])
  })

  test("overrides may only refine schema nodes", () => {
    const bad = parseDescriptor({ ...base, targets: [{ ...base.targets[0], overrides: { "/a": { $ref: "http://x" } } }] })
    expect(bad.errors.join()).toContain("may not set $ref")
    expect(parseDescriptor({ ...base, targets: [{ ...base.targets[0], overrides: { a: { minimum: 1 } } }] }).errors.join()).toContain("JSON pointer")
  })

  test("a bundled descriptor needs a verified range; a package's own does not", () => {
    const { versions: _v, verified: _w, ...bare } = base
    expect(parseDescriptor(bare).errors.join()).toContain("versions")
    expect(parseDescriptor(bare, true).errors).toEqual([])
    expect(parseDescriptor({ ...base, targets: [] }).errors.join()).toContain("none")
  })

  test("overrides merge into nested nodes and can declare a missing property", () => {
    const schema = { type: "object", properties: { t: { type: "object", properties: { turns: { type: "number", default: 4 } } } } }
    const out = applyOverrides(schema, { "/t/turns": { minimum: 1 }, "/legacy": { type: "boolean", deprecated: true } })
    expect(out.properties!.t!.properties!.turns).toEqual({ type: "number", default: 4, minimum: 1 })
    expect(out.properties!.legacy).toEqual({ type: "boolean", deprecated: true })
    expect(schema.properties.t.properties.turns).toEqual({ type: "number", default: 4 })
    expect(validate({ t: { turns: 0 } }, out).issues[0]?.message).toBe("must be at least 1")
  })

  test("defaults nest, and a project inherits the global file over them", () => {
    const schema = { properties: { a: { default: 1 }, g: { properties: { b: { default: true }, c: { default: "x" } } } } }
    const defaults = deepDefaults(schema)
    expect(defaults).toEqual({ a: 1, g: { b: true, c: "x" } })
    expect(combineLayers(defaults, { g: { c: "y" } }, { merge: "deep", combine: {} })).toEqual({ a: 1, g: { b: true, c: "y" } })
  })

  test("layers combine as the plugin merges them, and the settings a file sets are listed as it overrides them", () => {
    const rules = { merge: "deep" as const, combine: { "/tools": "union" as const, "/limits": "replace" as const } }
    const earlier = { debug: false, tools: ["a", "b"], limits: { x: 1, y: 2 }, nested: { k: 1, j: 2 } }
    const later = { $schema: "s", tools: ["b", "c"], limits: { x: 5 }, nested: { k: 3 } }
    expect(combineLayers(earlier, later, rules)).toEqual({ debug: false, tools: ["a", "b", "c"], limits: { x: 5 }, nested: { k: 3, j: 2 }, $schema: "s" })
    expect(setPointers(later, rules)).toEqual([
      { pointer: "/tools", adds: true },
      { pointer: "/limits", adds: false },
      { pointer: "/nested/k", adds: false },
    ])
    // A plugin that uses a later file alone: the whole file overrides.
    expect(combineLayers(earlier, { debug: true }, { merge: "replace", combine: {} })).toEqual({ debug: true })
    expect(setPointers({ debug: true }, { merge: "replace", combine: {} })).toEqual([{ pointer: "", adds: false }])
  })

  test("the layer flag and merge exceptions are validated", () => {
    const target = (extra: Record<string, unknown>) => parseDescriptor({ ...base, targets: [{ ...base.targets[0], ...extra }] })
    expect(target({ configDir: true, combine: { "/a/b": "union", "/c": "replace" } }).descriptor?.targets[0]).toMatchObject({ configDir: true, combine: { "/a/b": "union", "/c": "replace" } })
    expect(target({}).descriptor?.targets[0]).toMatchObject({ configDir: false, combine: {} })
    expect(target({ configDir: "yes" }).errors.join()).toContain("configDir must be true or false")
    expect(target({ combine: { "a": "union" } }).errors.join()).toContain("must be a JSON pointer")
    expect(target({ combine: { "/a": "append" } }).errors.join()).toContain("must be union or replace")
    expect(target({ global: false, project: undefined, configDir: true }).errors).toEqual([])
  })

  test("a number-or-percentage alternative validates either shape", () => {
    const schema = { type: "object", properties: { limit: { oneOf: [{ type: "number" }, { type: "string", pattern: "^\\d+(?:\\.\\d+)?%$" }] } } }
    expect(validate({ limit: 1000 }, schema).issues).toEqual([])
    expect(validate({ limit: "80%" }, schema).issues).toEqual([])
    expect(validate({ limit: "lots" }, schema).issues[0]?.message).toContain("must be number or string matching")
  })
})

describe("minimal JSONC edits", () => {
  const file = `{
    // keep me
    "$schema": "https://example.com/s.json",
    "debug": false,
    "secret": "s3cr3t", // trailing comment
    "unknown": { "x": 1 },
    "compress": {
        "mode": "range",
    },
}
`

  test("only the changed settings are written; comments, unknown keys and secrets stay", () => {
    const before = parseJsonc(file).value!
    const after = { ...before, debug: true, compress: { mode: "message", nudgeForce: "strong" } }
    const list = changes(before, after)
    expect(list.map((change) => change.path.join("."))).toEqual(["debug", "compress.mode", "compress.nudgeForce"])
    const out = applyChanges(file, list)
    expect(out).toContain("// keep me")
    expect(out).toContain('"secret": "s3cr3t", // trailing comment')
    expect(out).toContain('"unknown": { "x": 1 }')
    expect(parseJsonc(out).value).toEqual(after)
    // The file's four-space indentation is kept for inserted lines.
    expect(out).toMatch(/\n {8}"nudgeForce": "strong"/)
  })

  test("removing a setting removes only that node", () => {
    const before = parseJsonc(file).value!
    const { debug: _d, ...after } = before
    const out = applyChanges(file, changes(before, after))
    expect(out).not.toContain('"debug"')
    expect(out).toContain("// keep me")
    expect(parseJsonc(out).value).toEqual(after)
  })

  test("a new file starts from braces; CRLF files stay CRLF", () => {
    expect(parseJsonc(applyChanges("", [{ path: ["a"], value: 1 }])).value).toEqual({ a: 1 })
    const crlf = '{\r\n  "a": 1\r\n}\r\n'
    expect(applyChanges(crlf, [{ path: ["b"], value: 2 }])).toBe('{\r\n  "a": 1,\r\n  "b": 2\r\n}\r\n')
  })

  test("a key added after a commented line goes below the comment; strict JSON stays strict", () => {
    const commented = `{
  "a": 1, // about a
}
`
    expect(applyChanges(commented, [{ path: ["b"], value: [1, 2] }])).toBe(`{
  "a": 1, // about a
  "b": [
    1,
    2
  ],
}
`)
    const strict = `{
  "a": 1 // about a
}
`
    const out = applyChanges(strict, [{ path: ["b"], value: true }])
    expect(out).toBe(`{
  "a": 1, // about a
  "b": true
}
`)
    expect(parseJsonc(out).value).toEqual({ a: 1, b: true })
  })

  test("a broken file is reported, never read as empty", () => {
    expect(parseJsonc('{ "a": ').error).toContain("line 1")
    expect(parseJsonc("[1]").error).toContain("one JSON object")
    expect(parseJsonc("  ").value).toEqual({})
  })
})
