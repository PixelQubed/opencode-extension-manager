import { describe, expect, test } from "bun:test"
import { compareVersions, isLocalSpec, newer, parseSpec, samePackage, satisfies, splitNpm } from "../src/core/spec"

describe("parseSpec", () => {
  test.each([
    ["opencode-foo", "npm", "opencode-foo", "bare", ""],
    ["opencode-foo@1.2.3", "npm", "opencode-foo", "exact", "1.2.3"],
    ["opencode-foo@v1.2.3", "npm", "opencode-foo", "exact", "1.2.3"],
    ["@scope/foo@2.0.0-beta.1", "npm", "@scope/foo", "exact", "2.0.0-beta.1"],
    ["@scope/foo", "npm", "@scope/foo", "bare", ""],
    ["opencode-foo@latest", "npm", "opencode-foo", "auto", ""],
    ["opencode-foo@^1.0.0", "npm", "opencode-foo", "auto", ""],
    ["opencode-foo@next", "npm", "opencode-foo", "tag", ""],
    ["file:///P:/Git/tools/plugin", "local", "file:///P:/Git/tools/plugin", "local", ""],
    ["P:\\Git\\tools\\plugin", "local", "P:\\Git\\tools\\plugin", "local", ""],
    ["./plugins/x", "local", "./plugins/x", "local", ""],
    ["~/plugins/x", "local", "~/plugins/x", "local", ""],
    ["github:acme/plugin#main", "git", "github:acme/plugin#main", "auto", ""],
    ["github:acme/plugin#semver:^1.0.0", "git", "github:acme/plugin#semver:^1.0.0", "auto", ""],
    ["github:acme/plugin#0123456789abcdef0123456789abcdef01234567", "git", "github:acme/plugin#0123456789abcdef0123456789abcdef01234567", "exact", "0123456789abcdef0123456789abcdef01234567"],
    ["github:acme/plugin", "git", "github:acme/plugin", "git", ""],
  ])("%s", (raw, kind, name, pin, version) => {
    const spec = parseSpec(raw)
    expect(spec.kind).toBe(kind as never)
    expect(spec.name).toBe(name)
    expect(spec.pin).toBe(pin as never)
    expect(spec.version).toBe(version)
  })

  test("UNC paths are local", () => {
    expect(isLocalSpec("\\\\server\\share\\plugin")).toBe(true)
  })

  test("splitNpm ignores the scope's @", () => {
    expect(splitNpm("@scope/name@1.0.0")).toEqual({ name: "@scope/name", range: "1.0.0" })
    expect(splitNpm("@scope/name")).toEqual({ name: "@scope/name", range: "" })
  })
})

describe("versions", () => {
  test("orders releases and pre-releases", () => {
    const sorted = ["1.0.0", "1.0.0-beta.2", "1.0.0-alpha", "0.9.9", "1.0.0-beta.10", "1.1.0"].sort(compareVersions)
    expect(sorted).toEqual(["0.9.9", "1.0.0-alpha", "1.0.0-beta.2", "1.0.0-beta.10", "1.0.0", "1.1.0"])
  })

  test("newer needs two parsable versions", () => {
    expect(newer("1.2.4", "1.2.3")).toBe(true)
    expect(newer("1.2.3", "1.2.3")).toBe(false)
    expect(newer("latest", "1.2.3")).toBe(false)
  })

  test.each([
    ["2.4.4", "^2.4.0", true],
    ["2.4.4", "^2.5.0", false],
    ["2.4.4", ">=2.0.0 <3", true],
    ["2.4.4", "~2.4.1", true],
    ["2.4.4", "~2.3.0", false],
    ["2.4.4", "2.x", true],
    ["2.4.4", "1.x || 2.x", true],
    ["2.4.4", "2.0.0 - 2.4.3", false],
    ["2.4.4", "*", true],
    ["0.2.5", "^0.2.0", true],
    ["0.3.0", "^0.2.0", false],
    ["2.4.4", ">= 2.4.4", true],
  ])("%s satisfies %s: %s", (version, range, expected) => {
    expect(satisfies(version, range)).toBe(expected)
  })

  test("unreadable ranges are unknown, not false", () => {
    expect(satisfies("2.4.4", "workspace:*")).toBeUndefined()
    expect(satisfies("not-a-version", "^1.0.0")).toBeUndefined()
  })
})

test("samePackage keeps scopes apart", () => {
  expect(samePackage("opencode-foo", "foo")).toBe(true)
  expect(samePackage("@a/foo", "@b/foo")).toBe(false)
  expect(samePackage("@a/opencode-foo", "@a/foo")).toBe(true)
})
