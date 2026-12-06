import { expect, test } from "bun:test"
import { readdir, readFile } from "node:fs/promises"
import { join } from "node:path"

const root = join(import.meta.dir, "..", "src", "gui")

/**
 * The host wraps plugin pages in a Suspense boundary. A pending `createResource` read inside it puts the whole page
 * back to its fallback: a black flash, and the scroll position lost with the hidden content (reproduced in a harness
 * with 1,500 windowed rows: scrollTop stayed 0). Rows ask for their data with `createLookup` instead.
 */
test("the window never reads a createResource under the host's Suspense", async () => {
  const offenders: string[] = []
  for (const name of await readdir(root)) {
    if (!/\.tsx?$/.test(name)) continue
    const text = await readFile(join(root, name), "utf8")
    if (name !== "lookup.ts" && /\bcreateResource\b/.test(text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, ""))) offenders.push(name)
  }
  expect(offenders).toEqual([])
})
