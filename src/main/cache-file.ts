/**
 * The catalogue cache as one JSON file.
 *
 * - Written atomically: a temporary file next to it, then a rename. Every write has its own temporary name.
 * - Writes run one at a time, and a write asked for while another runs is folded into one more write of the newest
 *   records, so a burst of cached answers (a scrolled list asks for many) costs at most two writes, never overlapping
 *   ones. Two writes through the same temporary file used to interleave and leave a damaged file.
 * - A damaged or missing file reads as empty.
 */
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises"
import { dirname } from "node:path"
import type { CacheRecord, CacheStore } from "../core/catalogue"

let sequence = 0
/** A temporary name no other write in this process uses. */
export const temporaryName = (path: string) => `${path}.${process.pid}.${Date.now()}.${++sequence}.tmp`

/** Windows refuses a rename onto a file that another rename, a reader or a virus scanner holds for a moment. */
const BUSY = new Set(["EPERM", "EACCES", "EBUSY"])

async function renameRetrying(from: string, to: string): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await rename(from, to)
    } catch (error) {
      if (attempt >= 8 || !BUSY.has((error as NodeJS.ErrnoException).code ?? "")) throw error
      await new Promise((resolve) => setTimeout(resolve, 10 * 2 ** Math.min(attempt, 5)))
    }
  }
}

/** Writes `text` to `path` through a temporary file of its own; the temporary file never outlives the call. */
export async function replaceFile(path: string, text: string | Uint8Array): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  const tmp = temporaryName(path)
  try {
    await writeFile(tmp, text)
    await renameRetrying(tmp, path)
  } finally {
    await rm(tmp, { force: true }).catch(() => undefined)
  }
}

export function fileStore(path: string): CacheStore {
  /** The writes so far, one after another; never rejects. */
  let chain: Promise<void> = Promise.resolve()
  /** The write that has not started yet, if any: later saves fold into it. */
  let next: Promise<void> | undefined
  let newest: Record<string, CacheRecord> = {}

  return {
    async load() {
      try {
        const parsed = JSON.parse(await readFile(path, "utf8")) as { v?: number; records?: Record<string, CacheRecord> }
        return parsed.v === 1 && parsed.records ? parsed.records : {}
      } catch {
        return {}
      }
    },
    save(records) {
      newest = records
      if (!next) {
        next = chain.then(() => {
          next = undefined
          return replaceFile(path, JSON.stringify({ v: 1, records: newest }))
        })
        chain = next.catch(() => undefined)
      }
      return next
    },
  }
}
