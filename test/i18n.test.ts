import { expect, test } from "bun:test"
import { readdir, readFile } from "node:fs/promises"
import { join } from "node:path"
import { i18n } from "../src/i18n"

const root = join(import.meta.dir, "..", "src")

async function sources(): Promise<{ file: string; text: string }[]> {
  const files = [join(root, "gui.tsx"), ...(await readdir(join(root, "gui"))).map((name) => join(root, "gui", name))]
  return Promise.all(files.filter((file) => /\.tsx?$/.test(file)).map(async (file) => ({ file, text: await readFile(file, "utf8") })))
}

const keys = new Set(Object.keys(i18n.en))
/** `t("key")` or `t("key", …)`; a key built by concatenation is checked where its parts are written. */
const LITERAL = /\bt\(\s*"([a-zA-Z0-9_.]+)"\s*[,)]/g
const plurals = new Set([...keys].filter((key) => key.endsWith(".other")).map((key) => key.slice(0, -".other".length)))

test("every literal message key the window uses exists in English", async () => {
  const missing: string[] = []
  for (const { file, text } of await sources()) {
    for (const match of text.matchAll(LITERAL)) if (!keys.has(match[1]!) && !plurals.has(match[1]!)) missing.push(`${match[1]} (${file})`)
    for (const match of text.matchAll(/\.plural\(\s*"([a-zA-Z0-9_.]+)"/g)) if (!plurals.has(match[1]!)) missing.push(`${match[1]}.other (${file})`)
  }
  expect(missing).toEqual([])
})

test("count-sensitive messages are read with plural(), which picks the plural form", async () => {
  const misread: string[] = []
  for (const { file, text } of await sources()) for (const match of text.matchAll(LITERAL)) if (plurals.has(match[1]!)) misread.push(`${match[1]} (${file})`)
  expect(misread).toEqual([])
})
