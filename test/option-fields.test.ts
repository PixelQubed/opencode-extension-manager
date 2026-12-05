import { describe, expect, test } from "bun:test"
import { fieldKind, hiddenProperty, parseMixed, pointer, valueAt, withValue } from "../src/gui/option-fields"
import manifest from "../package.json"
import { readSelfSettings, SELF_DEFAULTS } from "../src/main/self-settings"
import { validate, type JsonSchema } from "../src/core/options"

describe("number-or-text fields, maps and hidden settings", () => {
  const limit = { oneOf: [{ type: "number" }, { type: "string", pattern: "^\\d+%$" }] }
  test("a number-or-percentage alternative is one text field that stores numbers as numbers", () => {
    expect(fieldKind(limit)).toBe("mixed")
    expect(parseMixed("120000")).toBe(120000)
    expect(parseMixed(" 80% ")).toBe("80%")
    expect(parseMixed("")).toBeUndefined()
    expect(fieldKind({ oneOf: [{ type: "number" }, { type: "object" }] })).toBe("json")
  })
  test("an object of owner-chosen names to simple values is a map; with declared properties it is a group", () => {
    expect(fieldKind({ type: "object", additionalProperties: limit })).toBe("map")
    expect(fieldKind({ type: "object", additionalProperties: { type: "object" } })).toBe("json")
    expect(fieldKind({ type: "array", items: limit })).toBe("list")
  })
  test("the $schema pointer and unset deprecated settings are left out of the form", () => {
    expect(hiddenProperty("$schema", { type: "string" }, "x")).toBe(true)
    expect(hiddenProperty("old", { type: "boolean", deprecated: true }, undefined)).toBe(true)
    expect(hiddenProperty("old", { type: "boolean", deprecated: true }, true)).toBe(false)
  })
})

describe("options form", () => {
  test("each schema gets the control it can edit faithfully", () => {
    expect(fieldKind({ type: "boolean" })).toBe("boolean")
    expect(fieldKind({ type: "string", enum: ["a", "b"] })).toBe("enum")
    expect(fieldKind({ type: ["integer", "null"] })).toBe("integer")
    expect(fieldKind({ type: "array", items: { type: "string" } })).toBe("list")
    expect(fieldKind({ type: "array", items: { type: "object" } })).toBe("json")
    expect(fieldKind({ type: "object", properties: { a: { type: "string" } } })).toBe("object")
    expect(fieldKind({ type: "object" })).toBe("json")
    expect(fieldKind({ type: ["string", "number"] })).toBe("json")
    expect(fieldKind({ anyOf: [] })).toBe("json")
  })

  test("values are read and written by path, and empty groups disappear", () => {
    const value = { a: { b: 1, c: 2 }, d: true }
    expect(valueAt(value, ["a", "b"])).toBe(1)
    expect(valueAt(value, ["d", "x"])).toBeUndefined()
    expect(withValue(value, ["a", "b"], 5)).toEqual({ a: { b: 5, c: 2 }, d: true })
    expect(withValue(value, ["e", "f"], "x")).toEqual({ a: { b: 1, c: 2 }, d: true, e: { f: "x" } })
    expect(withValue({ a: { b: 1 } }, ["a", "b"], undefined)).toEqual({})
    expect(value).toEqual({ a: { b: 1, c: 2 }, d: true })
    expect(pointer(["a/b", "c~d"])).toBe("/a~1b/c~0d")
    expect(pointer([])).toBe("/")
  })
})

describe("the manager's own settings", () => {
  const schema = (manifest as unknown as { opencode: { options: JsonSchema } }).opencode.options

  test("the declared schema describes every setting the manager reads, with its default", () => {
    expect(Object.keys(schema.properties ?? {}).sort()).toEqual(Object.keys(SELF_DEFAULTS).sort())
    for (const [key, value] of Object.entries(SELF_DEFAULTS)) {
      expect(schema.properties![key]!.default).toEqual(value)
      expect(schema.properties![key]!.description).toBeTruthy()
    }
    expect(validate({ ...SELF_DEFAULTS }, schema).issues).toEqual([])
    expect(validate({ registry: "http://x", catalogueHours: 0, extra: 1 }, schema).issues.map((issue) => issue.path).sort()).toEqual(["/catalogueHours", "/extra", "/registry"])
  })

  test("values outside the schema fall back to the defaults", () => {
    expect(readSelfSettings(undefined)).toEqual(SELF_DEFAULTS)
    expect(readSelfSettings({ registry: "http://registry.example", catalogueHours: 500, icons: "no", idleUpdates: false })).toEqual({ ...SELF_DEFAULTS, idleUpdates: false })
    expect(readSelfSettings({ registry: "https://npm.example/", catalogueHours: 12 })).toMatchObject({ registry: "https://npm.example", catalogueHours: 12 })
  })
})
