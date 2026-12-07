import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { ConcurrentEditError, atomicWrite, editConfig, readConfig, readFileState, specPath, targetFile } from "../src/main/config"

let dir = ""
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "extension-manager-config-"))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

const JSONC = `{
  // the owner's comment
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    "opencode-a@1.0.0", // pinned
    { "package": "opencode-b", "options": { "x": 1 } },
    "-acme",
  ],
}
`

describe("config", () => {
  test("reads both files in evaluation order and keeps option objects", async () => {
    await writeFile(join(dir, "opencode.json"), JSON.stringify({ plugins: ["first"] }))
    await writeFile(join(dir, "opencode.jsonc"), JSONC)
    const set = await readConfig(dir)
    expect(set.sequence.length).toBe(4)
    expect(set.entries.map((entry) => entry.spec)).toEqual(["first", "opencode-a@1.0.0", "opencode-b", "-acme"])
    expect(set.entries[2]).toMatchObject({ hasOptions: true, index: 1, order: 2 })
    expect(targetFile(set)).toBe(join(dir, "opencode.jsonc"))
  })

  test("edits one node and keeps comments, options and other settings", async () => {
    await writeFile(join(dir, "opencode.jsonc"), JSONC)
    const outcome = await editConfig((set) => {
      const entry = set.entries.find((candidate) => candidate.spec === "opencode-b")!
      return [{ file: entry.file, path: specPath(set, entry), value: "opencode-b@2.0.0" }]
    }, dir)
    expect(outcome.ok).toBe(true)
    const text = await readFile(join(dir, "opencode.jsonc"), "utf8")
    expect(text).toContain("// the owner's comment")
    expect(text).toContain("// pinned")
    expect(text).toContain('"package": "opencode-b@2.0.0"')
    expect(text).toContain('"options": { "x": 1 }')
  })

  test("removes from the end first so indices stay valid", async () => {
    await writeFile(join(dir, "opencode.json"), JSON.stringify({ plugins: ["a", "b", "c", "d"] }, null, 2))
    const outcome = await editConfig(
      (set) => [
        { file: set.files[0]!.path, path: ["plugins", 1], value: undefined },
        { file: set.files[0]!.path, path: ["plugins", 3], value: undefined },
        { file: set.files[0]!.path, path: ["plugins", 2], value: "-x" },
      ],
      dir,
    )
    expect(outcome.ok).toBe(true)
    expect(JSON.parse(await readFile(join(dir, "opencode.json"), "utf8")).plugins).toEqual(["a", "c", "-x"])
  })

  test("refuses to touch any file when one does not parse", async () => {
    await writeFile(join(dir, "opencode.json"), "{ broken")
    await writeFile(join(dir, "opencode.jsonc"), JSONC)
    const outcome = await editConfig(() => [{ file: join(dir, "opencode.jsonc"), path: ["plugins", 0], value: "x" }], dir)
    expect(outcome.ok).toBe(false)
    expect(outcome.error).toContain("cannot be parsed")
    expect(await readFile(join(dir, "opencode.jsonc"), "utf8")).toBe(JSONC)
  })

  test("a plan can refuse", async () => {
    await writeFile(join(dir, "opencode.json"), "{}")
    const outcome = await editConfig(() => ({ refuse: "no" }), dir)
    expect(outcome).toMatchObject({ ok: false, error: "no", changed: false })
  })

  test("creates the file with a plugins array when none exists", async () => {
    const outcome = await editConfig((set) => [{ file: targetFile(set), path: ["plugins"], value: ["-acme"] }], dir)
    expect(outcome.ok).toBe(true)
    expect(JSON.parse(await readFile(join(dir, "opencode.json"), "utf8"))).toEqual({ plugins: ["-acme"] })
  })

  test("a write is refused when the file changed after it was read", async () => {
    const path = join(dir, "opencode.json")
    await writeFile(path, '{ "plugins": [] }')
    const state = await readFileState(path)
    await writeFile(path, '{ "plugins": ["someone-else"] }')
    await expect(atomicWrite(state, '{ "plugins": ["mine"] }')).rejects.toBeInstanceOf(ConcurrentEditError)
    expect(await readFile(path, "utf8")).toBe('{ "plugins": ["someone-else"] }')
  })
  test("a change spanning both files is undone in the first when the second cannot be written", async () => {
    const json = join(dir, "opencode.json")
    const original = `{ "plugins": ["-acme"] }\n`
    await writeFile(json, original)
    // opencode.jsonc is a directory, so writing it fails after opencode.json was written.
    await mkdir(join(dir, "opencode.jsonc"))
    const outcome = await editConfig(() => [
      { file: json, path: ["plugins", 0], value: undefined },
      { file: join(dir, "opencode.jsonc"), path: ["plugins"], value: ["acme"] },
    ], dir)
    expect(outcome.ok).toBe(false)
    expect(outcome.changed).toBe(false)
    expect(outcome.error).toContain("was undone")
    expect(await readFile(json, "utf8")).toBe(original)
  })

  test("a file the failed change created is removed again", async () => {
    await mkdir(join(dir, "opencode.jsonc"))
    const outcome = await editConfig(() => [
      { file: join(dir, "opencode.json"), path: ["plugins"], value: ["-acme"] },
      { file: join(dir, "opencode.jsonc"), path: ["plugins"], value: ["acme"] },
    ], dir)
    expect(outcome.ok).toBe(false)
    await expect(stat(join(dir, "opencode.json"))).rejects.toThrow()
  })
})
