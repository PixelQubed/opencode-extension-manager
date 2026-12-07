/** The catalogue cache file: overlapping saves never interleave, and the newest records win. */
import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { CacheRecord } from "../src/core/catalogue"
import { fileStore, replaceFile } from "../src/main/cache-file"

let dir = ""
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "extension-manager-cache-"))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

const records = (count: number, fill: string): Record<string, CacheRecord> =>
  Object.fromEntries(Array.from({ length: count }, (_, index) => [`k${index}`, { at: index, value: fill.repeat(400) }]))

describe("cache file", () => {
  test("overlapping saves leave a readable file holding the newest records", async () => {
    const path = join(dir, "nested", "catalogue.json")
    const store = fileStore(path)
    for (let round = 0; round < 40; round++) {
      const big = records(300 + round, "x")
      const small = records(1, "y")
      const last = records(5 + round, "z")
      await Promise.all([store.save(big), store.save(small), store.save(big), store.save(last)])
      const parsed = JSON.parse(await readFile(path, "utf8")) as { v: number; records: Record<string, CacheRecord> }
      expect(parsed.v).toBe(1)
      expect(Object.keys(parsed.records)).toHaveLength(5 + round)
    }
    expect(await store.load()).toEqual(records(44, "z"))
    // No temporary file is left behind.
    expect((await readdir(join(dir, "nested"))).filter((name) => name.endsWith(".tmp"))).toEqual([])
  })

  test("a damaged or missing file reads as empty", async () => {
    const path = join(dir, "catalogue.json")
    expect(await fileStore(path).load()).toEqual({})
    await replaceFile(path, "{ not json")
    expect(await fileStore(path).load()).toEqual({})
  })

  test("concurrent replacements of one file each use their own temporary file", async () => {
    const path = join(dir, "schema.json")
    await Promise.all(Array.from({ length: 20 }, (_, index) => replaceFile(path, JSON.stringify({ index, pad: "p".repeat(10_000 * (index % 3)) }))))
    expect((JSON.parse(await readFile(path, "utf8")) as { index: number }).index).toBeNumber()
    expect((await readdir(dir)).filter((name) => name.endsWith(".tmp"))).toEqual([])
  })
})
