import { describe, expect, test } from "bun:test"
import { MASK, declaredSchema, defaults, hasPlaceholder, isSecret, mask, parseOptions, sameJson, unmask, validate, type JsonSchema } from "../src/core/options"
import { isRange, maxSatisfying, policyOf, specFor } from "../src/core/spec"

const schema: JsonSchema = {
  type: "object",
  additionalProperties: false,
  required: ["mode"],
  properties: {
    mode: { type: "string", enum: ["fast", "safe"], default: "safe" },
    limit: { type: "integer", minimum: 1, maximum: 10, default: 3 },
    apiKey: { type: "string", writeOnly: true },
    tags: { type: "array", items: { type: "string", minLength: 1 } },
  },
}

describe("validate", () => {
  test("accepts valid options and reports every rule it breaks otherwise", () => {
    expect(validate({ mode: "fast", limit: 2 }, schema).issues).toEqual([])
    const bad = validate({ limit: 0, extra: true, tags: [""] }, schema).issues.map((issue) => `${issue.path} ${issue.message}`)
    expect(bad).toContain("/mode is required")
    expect(bad).toContain("/limit must be at least 1")
    expect(bad).toContain("/extra is not an option this plugin declares")
    expect(bad).toContain("/tags/0 must have at least 1 characters")
  })
  test("integer is not satisfied by a fraction; number accepts integers", () => {
    expect(validate({ mode: "safe", limit: 1.5 }, schema).issues[0]?.message).toBe("must be integer, not number")
    expect(validate({ n: 2 }, { type: "object", properties: { n: { type: "number" } } }).issues).toEqual([])
  })
  test("reports keywords it does not check instead of calling the options valid", () => {
    const result = validate({ a: 1 }, { type: "object", properties: { a: { allOf: [{ type: "string" }] } } })
    expect(result.unchecked).toEqual(["allOf"])
  })
  test("without a schema only the shape is checked", () => {
    expect(validate({ anything: [1, { b: null }] }).issues).toEqual([])
    expect(validate([] as never).issues[0]?.message).toBe("options must be a JSON object")
  })
})

test("parseOptions explains failures and treats empty text as no options", () => {
  expect(parseOptions("").value).toEqual({})
  expect(parseOptions("[1]").error).toContain("JSON object")
  expect(parseOptions("{ bad").error).not.toBe("")
  expect(parseOptions('{"a":1}').value).toEqual({ a: 1 })
})

test("defaults come from the schema's top-level properties", () => {
  expect(defaults(schema)).toEqual({ mode: "safe", limit: 3 })
  expect(defaults()).toEqual({})
})

describe("secrets", () => {
  test("masked for display and restored on save, nested ones included", () => {
    const original = { apiKey: "sk-123", nested: { token: "t-9", label: "x" }, list: [{ password: "p" }], mode: "fast" }
    const { masked, secrets } = mask(original, schema)
    expect(JSON.stringify(masked)).not.toContain("sk-123")
    expect(JSON.stringify(masked)).not.toContain("t-9")
    expect((masked as Record<string, unknown>).mode).toBe("fast")
    const edited = { ...(masked as Record<string, unknown>), mode: "safe" }
    expect(unmask(edited as never, secrets)).toEqual({ ...original, mode: "safe" })
  })
  test("a list of secrets is masked item by item; an ordinary list and an empty secret stay as they are", () => {
    const original = { apiKeys: ["k-1", "k-2"], tags: ["a"], token: "", headers: { authorization: "Bearer z" } }
    const { masked, secrets } = mask(original, schema)
    const text = JSON.stringify(masked)
    for (const hidden of ["k-1", "k-2", "Bearer z"]) expect(text).not.toContain(hidden)
    expect((masked as Record<string, unknown>).tags).toEqual(["a"])
    expect((masked as Record<string, unknown>).token).toBe("")
    expect(unmask(masked, secrets)).toEqual(original)
    const writeOnlyItems = mask({ keys: ["x"] }, { type: "object", properties: { keys: { type: "array", items: { type: "string", writeOnly: true } } } })
    expect(writeOnlyItems.masked).toEqual({ keys: [MASK] })
  })
  test("a placeholder moved to another key is detected rather than written", () => {
    const { masked, secrets } = mask({ apiKey: "sk" }, schema)
    const moved = { other: (masked as Record<string, unknown>).apiKey }
    expect(hasPlaceholder(unmask(moved as never, secrets))).toBe(true)
    expect(MASK).toBe("«hidden»")
  })
  test("detection by key name or schema", () => {
    expect(isSecret("githubToken")).toBe(true)
    expect(isSecret("API_KEY")).toBe(true)
    expect(isSecret("limit")).toBe(false)
    expect(isSecret("value", { format: "password" })).toBe(true)
  })
})

describe("declaredSchema", () => {
  test("inline, by path, absent, and broken", async () => {
    const read = async (path: string) => {
      if (path === "schema.json") return JSON.stringify({ type: "object" })
      throw new Error("outside the package")
    }
    expect((await declaredSchema({ opencode: { options: { type: "object" } } }, read)).source).toBe("package.json")
    expect((await declaredSchema({ opencode: { options: "schema.json" } }, read)).schema).toEqual({ type: "object" })
    expect(await declaredSchema({ name: "x" }, read)).toEqual({ source: "", error: "" })
    expect((await declaredSchema({ opencode: { options: "../x.json" } }, read)).error).toContain("outside the package")
    expect((await declaredSchema({ opencode: { options: 5 } }, read)).error).toContain("JSON Schema")
  })
})

describe("version policies", () => {
  test("each policy writes the matching spec", () => {
    expect(specFor("a", { kind: "exact", version: "v1.2.3" }).spec).toBe("a@1.2.3")
    expect(specFor("@s/a", { kind: "installed" }).spec).toBe("@s/a")
    expect(specFor("a", { kind: "latest" }).spec).toBe("a@latest")
    expect(specFor("a", { kind: "range", range: " ^1.2.0 " }).spec).toBe("a@^1.2.0")
    expect(specFor("a", { kind: "range", range: "beta" }).error).not.toBe("")
    expect(specFor("a", { kind: "exact", version: "1.2" }).error).not.toBe("")
  })
  test("policyOf reads them back", () => {
    expect(policyOf("a@1.2.3")).toEqual({ kind: "exact", version: "1.2.3" })
    expect(policyOf("a")).toEqual({ kind: "installed" })
    expect(policyOf("a@latest")).toEqual({ kind: "latest" })
    expect(policyOf("a@~1.2.0")).toEqual({ kind: "range", range: "~1.2.0" })
    expect(policyOf("file:///x")).toBeUndefined()
  })
  test("ranges and resolution", () => {
    expect(isRange("^1.2.0")).toBe(true)
    expect(isRange(">=1 <2")).toBe(true)
    expect(isRange("1.2.3")).toBe(false)
    expect(isRange("next")).toBe(false)
    expect(maxSatisfying(["1.2.0", "1.3.0", "2.0.0", "1.4.0-beta.1"], "^1.2.0")).toBe("1.3.0")
    expect(maxSatisfying(["1.0.0"], "^2.0.0")).toBe("")
  })
})

describe("sameJson", () => {
  test("ignores object key order and absent keys, not array order or types", () => {
    expect(sameJson({ a: 1, b: { c: [1, { d: 2, e: 3 }] } }, { b: { c: [1, { e: 3, d: 2 }] }, a: 1 })).toBe(true)
    expect(sameJson({ a: 1, b: undefined }, { a: 1 })).toBe(true)
    expect(sameJson([1, 2], [2, 1])).toBe(false)
    expect(sameJson({ a: 1 }, { a: "1" })).toBe(false)
    expect(sameJson({ a: null }, {})).toBe(false)
    expect(sameJson([], {})).toBe(false)
    expect(validate({ mode: { b: 2, a: 1 } }, { properties: { mode: { const: { a: 1, b: 2 } } } }).issues).toEqual([])
  })
})
