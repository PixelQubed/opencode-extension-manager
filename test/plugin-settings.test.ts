import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { CONFIG_DIR_SCOPE, parseDescriptor } from "../src/core/descriptor"
import type { FileTarget } from "../src/core/descriptor"
import { SchemaStore, descriptorFor, locate, sha256 } from "../src/main/plugin-settings"

let dir = ""
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "plugin-settings-"))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

const target = (project: "" | "nearest" | "own", configDir = false): FileTarget => ({
  kind: "file", id: "x", label: "X", description: "", names: ["x.jsonc", "x.json"], global: true, configDir, project, merge: "deep", combine: {}, overrides: {}, applies: "restart", appliesNote: "", initial: {},
})
const folders = () => ({ global: dir, configDir: "" })

describe("locating a settings file", () => {
  test("global: the first existing name, else the first name to create", async () => {
    expect(await locate(target(""), folders())).toEqual({ scope: "", file: join(dir, "x.jsonc"), exists: false, shared: false })
    await writeFile(join(dir, "x.json"), "{}")
    expect(await locate(target(""), folders())).toMatchObject({ file: join(dir, "x.json"), exists: true })
    expect(await locate(target(""), folders(), join(dir, "p"))).toBeUndefined()
  })

  test("project, nearest: the closest .opencode folder at or above it, marked shared when above", async () => {
    const project = join(dir, "work", "app")
    await mkdir(project, { recursive: true })
    await mkdir(join(dir, "work", ".opencode"))
    expect(await locate(target("nearest"), folders(), project)).toEqual({ scope: project, file: join(dir, "work", ".opencode", "x.jsonc"), exists: false, shared: true })
    await mkdir(join(project, ".opencode"))
    expect(await locate(target("nearest"), folders(), project)).toMatchObject({ file: join(project, ".opencode", "x.jsonc"), shared: false })
  })

  test("project, own: only the project's own folder", async () => {
    const project = join(dir, "work", "app")
    await mkdir(join(dir, "work", ".opencode"), { recursive: true })
    await mkdir(project, { recursive: true })
    expect(await locate(target("own"), folders(), project)).toMatchObject({ file: join(project, ".opencode", "x.jsonc"), shared: false })
  })
  test("the OPENCODE_CONFIG_DIR layer: only for a target that reads it, and only when the folder is known", async () => {
    const extra = join(dir, "extra")
    await mkdir(extra)
    expect(await locate(target("", true), { global: dir, configDir: extra }, CONFIG_DIR_SCOPE)).toEqual({ scope: CONFIG_DIR_SCOPE, file: join(extra, "x.jsonc"), exists: false, shared: false })
    expect(await locate(target("", false), { global: dir, configDir: extra }, CONFIG_DIR_SCOPE)).toBeUndefined()
    expect(await locate(target("", true), { global: dir, configDir: "" }, CONFIG_DIR_SCOPE)).toBeUndefined()
  })
})

describe("choosing a descriptor", () => {
  const bundled = [parseDescriptor({ format: 1, package: "opencode-x", versions: "1.x", verified: { version: "1.0.0", on: "2026-12-05" }, targets: [], none: "Nothing to set here." }).descriptor!]

  test("a bundled one applies only inside its verified range", () => {
    expect(descriptorFor("opencode-x", { dir: "", version: "1.4.0", manifest: {} }, bundled)).toMatchObject({ source: "bundled", covered: true })
    expect(descriptorFor("opencode-x", { dir: "", version: "2.0.0", manifest: {} }, bundled)).toMatchObject({ source: "bundled", covered: false })
    expect(descriptorFor("opencode-x", { dir: "", version: "", manifest: undefined }, bundled)).toMatchObject({ covered: undefined })
    const none = descriptorFor("opencode-y", { dir: "", version: "1.0.0", manifest: {} }, bundled)
    expect(none.source).toBe("")
    expect(none.descriptor).toBeUndefined()
  })

  test("a package's own descriptor wins, and a broken one is reported rather than used", () => {
    const own = { format: 1, targets: [{ kind: "file", id: "x", label: "X", names: ["x.json"], applies: "live" }] }
    const found = descriptorFor("opencode-x", { dir: "", version: "3.0.0", manifest: { opencode: { configuration: own } } }, bundled)
    expect(found).toMatchObject({ source: "package", covered: true, descriptor: { package: "opencode-x", versions: "3.0.0" } })
    const broken = descriptorFor("opencode-x", { dir: "", version: "3.0.0", manifest: { opencode: { configuration: { format: 1, targets: [{ kind: "file", names: ["../x.json"] }] } } } }, bundled)
    expect(broken.descriptor).toBeUndefined()
    expect(broken.errors.length).toBeGreaterThan(0)
  })
})

describe("published schemas", () => {
  const body = JSON.stringify({ type: "object", properties: { a: { type: "boolean" } } })
  const hash = sha256(body)
  const url = "https://raw.githubusercontent.com/o/r/v1/s.json"

  test("are used only when the bytes match the pinned hash, then cached by it", async () => {
    let calls = 0
    const fetch = async () => (calls++, new Response(body))
    const store = new SchemaStore({ dir, fetch })
    expect((await store.get(url, hash)).properties?.a).toEqual({ type: "boolean" })
    expect(await readFile(join(dir, `${hash}.json`), "utf8")).toBe(body)
    // A fresh store reads the cache, not the network.
    expect((await new SchemaStore({ dir }).get(url, hash)).type).toBe("object")
    expect(calls).toBe(1)
  })

  test("a changed or oversized schema is refused", async () => {
    const changed = new SchemaStore({ dir, fetch: async () => new Response(body.replace("boolean", "string")) })
    await expect(changed.get(url, hash)).rejects.toThrow("changed since it was verified")
    const big = new SchemaStore({ dir, fetch: async () => new Response("x".repeat(600 * 1024)) })
    await expect(big.get(url, "b".repeat(64))).rejects.toThrow("larger than 512 KiB")
  })

  test("a damaged cache entry is fetched again", async () => {
    await writeFile(join(dir, `${hash}.json`), "tampered")
    const store = new SchemaStore({ dir, fetch: async () => new Response(body) })
    expect((await store.get(url, hash)).type).toBe("object")
  })
})
