/**
 * The global OpenCode configuration: `opencode.json` and `opencode.jsonc` in the config directory.
 *
 * Adapted from meiyx7/opencode-plugin-hub (src/gui/config.ts, MIT). The rules it enforces:
 *
 * 1. A file that does not parse is an error, never an empty config: every write is refused.
 * 2. Only one node changes. `jsonc-parser` edits keep comments, indentation and every other setting in place.
 * 3. A plan is computed inside the write queue from the file as it is now, and the write is refused when the file
 *    changed between that read and the rename (text, identity or permissions).
 * 4. A symlinked config is written through, so the link survives.
 *
 * OpenCode reads `opencode.json` before `opencode.jsonc` (as `opencode debug config` lists them), and appends their
 * `plugins` arrays in that order, so directives are evaluated over that combined sequence.
 */
import { chmod, lstat, mkdir, readFile, realpath, rename, rm, stat, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { applyEdits, modify, parse, type ParseError } from "jsonc-parser"

const DEFAULT_MODE = 0o600
const FORMAT = { formattingOptions: { insertSpaces: true, tabSize: 2, eol: "\n" } }

export const FILE_NAMES = ["opencode.json", "opencode.jsonc"] as const

/** OpenCode's default config folder: `$XDG_CONFIG_HOME/opencode`, else `~/.config/opencode`. */
export function defaultConfigDir(env: NodeJS.ProcessEnv = process.env): string {
  const xdg = env.XDG_CONFIG_HOME
  return xdg ? join(xdg, "opencode") : join(homedir(), ".config", "opencode")
}

/**
 * The folder OpenCode reads its global configuration from. `OPENCODE_CONFIG_DIR` replaces the default folder rather
 * than adding to it: with it set, the 2.4.5 server lists only that folder and loads only its `opencode.json`.
 */
export function configDir(env: NodeJS.ProcessEnv = process.env): string {
  const chosen = env.OPENCODE_CONFIG_DIR?.trim()
  return chosen ? resolve(chosen) : defaultConfigDir(env)
}

export interface Baseline {
  readonly text: string
  readonly dev: number
  readonly ino: number
  readonly mode: number
}

export interface Entry {
  readonly file: string
  /** Index in that file's array. */
  readonly index: number
  /** Index in the combined sequence of every file. */
  readonly order: number
  /** The string itself, or an object's `package`; empty for a shape this manager does not manage. */
  readonly spec: string
  readonly hasOptions: boolean
  /** The entry's `options` object, when it has one. */
  readonly options: Record<string, unknown> | undefined
  readonly raw: unknown
}

export interface ConfigFile {
  readonly path: string
  readonly exists: boolean
  readonly text: string
  readonly key: "plugins" | "plugin"
  readonly hasPlugins: boolean
  readonly raw: readonly unknown[]
  readonly parseError: string
  readonly baseline: Baseline | null
}

export interface ConfigSet {
  readonly dir: string
  readonly files: readonly ConfigFile[]
  readonly entries: readonly Entry[]
  /** Every raw value of every `plugins` array, in evaluation order. */
  readonly sequence: readonly unknown[]
}

export class ConcurrentEditError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "ConcurrentEditError"
  }
}

const describe = (error: unknown) => (error instanceof Error ? error.message : String(error))

function parseMessage(errors: readonly ParseError[], text: string): string {
  const first = errors[0]
  if (!first) return "the file cannot be parsed"
  const line = text.slice(0, Math.max(0, first.offset)).split(/\r?\n/).length
  return `syntax error near line ${line}`
}

export async function readFileState(path: string): Promise<ConfigFile> {
  let info: Awaited<ReturnType<typeof stat>>
  let text: string
  try {
    info = await stat(path)
    if (!info.isFile()) return { path, exists: false, text: "", key: "plugins", hasPlugins: false, raw: [], parseError: "", baseline: null }
    text = await readFile(path, "utf8")
  } catch {
    return { path, exists: false, text: "", key: "plugins", hasPlugins: false, raw: [], parseError: "", baseline: null }
  }
  const baseline: Baseline = { text, dev: info.dev, ino: info.ino, mode: info.mode & 0o777 }
  const errors: ParseError[] = []
  const doc = parse(text, errors, { allowTrailingComma: true, disallowComments: false }) as Record<string, unknown> | undefined
  if (errors.length > 0) {
    return { path, exists: true, text, key: "plugins", hasPlugins: false, raw: [], parseError: parseMessage(errors, text), baseline }
  }
  const record = doc && typeof doc === "object" ? doc : {}
  const key = Array.isArray(record.plugins) ? "plugins" : Array.isArray(record.plugin) ? "plugin" : "plugins"
  const raw = Array.isArray(record[key]) ? (record[key] as unknown[]) : []
  return { path, exists: true, text, key, hasPlugins: Array.isArray(record[key]), raw, parseError: "", baseline }
}

export async function readConfig(dir = configDir()): Promise<ConfigSet> {
  const files = await Promise.all(FILE_NAMES.map((name) => readFileState(join(dir, name))))
  const entries: Entry[] = []
  const sequence: unknown[] = []
  for (const file of files) {
    for (const [index, value] of file.raw.entries()) {
      const order = sequence.length
      sequence.push(value)
      if (typeof value === "string") entries.push({ file: file.path, index, order, spec: value, hasOptions: false, options: undefined, raw: value })
      else if (value && typeof value === "object" && typeof (value as { package?: unknown }).package === "string") {
        const options = (value as { options?: unknown }).options
        const record = options && typeof options === "object" && !Array.isArray(options) ? (options as Record<string, unknown>) : undefined
        entries.push({ file: file.path, index, order, spec: (value as { package: string }).package, hasOptions: true, options: record, raw: value })
      }
    }
  }
  return { dir, files, entries, sequence }
}

/**
 * Where a new directive goes: the last file that already has a `plugins` array, so the directive is evaluated after
 * every package entry; else the first file that exists; else a new `opencode.json`.
 */
export function targetFile(set: ConfigSet): string {
  const withPlugins = [...set.files].reverse().find((file) => file.hasPlugins && !file.parseError)
  if (withPlugins) return withPlugins.path
  const existing = set.files.find((file) => file.exists)
  return existing?.path ?? join(set.dir, FILE_NAMES[0])
}

async function resolveTarget(path: string): Promise<string> {
  let info: Awaited<ReturnType<typeof lstat>>
  try {
    info = await lstat(path)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return path
    throw error
  }
  if (info.isSymbolicLink()) return realpath(path)
  if (!info.isFile()) throw new Error(`${path} is not a regular file; nothing was written`)
  return path
}

async function observe(path: string): Promise<Baseline | null> {
  let info: Awaited<ReturnType<typeof stat>>
  try {
    info = await stat(path)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null
    throw new ConcurrentEditError(`the config could not be read again before writing: ${describe(error)}`)
  }
  return { text: await readFile(path, "utf8"), dev: info.dev, ino: info.ino, mode: info.mode & 0o777 }
}

function drift(expected: Baseline | null, now: Baseline | null): string {
  if (!expected) return now ? "the config was created by something else meanwhile" : ""
  if (!now) return "the config was deleted meanwhile"
  if (now.text !== expected.text) return "the config was changed by something else meanwhile"
  if (now.dev !== expected.dev || now.ino !== expected.ino) return "the config was replaced by another file meanwhile"
  if (now.mode !== expected.mode) return "the config's permissions changed meanwhile"
  return ""
}

/** Writes next to the target, then renames over it only when the target is still the file the plan was built on. */
export async function atomicWrite(file: ConfigFile, text: string): Promise<void> {
  const target = await resolveTarget(file.path)
  const mode = file.baseline?.mode ?? DEFAULT_MODE
  await mkdir(dirname(target), { recursive: true })
  const tmp = `${target}.extension-manager-${process.pid}-${Date.now()}.tmp`
  try {
    await writeFile(tmp, text, { encoding: "utf8", mode })
    // Windows has no POSIX modes; chmod is a no-op there, so the check below only applies where modes exist.
    await chmod(tmp, mode).catch(() => undefined)
    const reason = drift(file.baseline, await observe(target))
    if (reason) throw new ConcurrentEditError(reason)
    await rename(tmp, target)
  } finally {
    await rm(tmp, { force: true }).catch(() => undefined)
  }
}

export interface Edit {
  readonly file: string
  readonly path: readonly (string | number)[]
  /** Undefined removes the node. */
  readonly value: unknown
}

export type Plan = (set: ConfigSet) => readonly Edit[] | { readonly refuse: string }

export interface EditOutcome {
  readonly ok: boolean
  readonly error: string
  /** True when a file changed on disk. */
  readonly changed: boolean
  readonly set: ConfigSet
}

let queue: Promise<unknown> = Promise.resolve()

/** Serialises every config mutation in this process; the CLI's own writes go through the same queue. */
export function serialise<T>(task: () => Promise<T>): Promise<T> {
  const next = queue.then(task, task)
  queue = next.catch(() => undefined)
  return next
}

function applyEditsTo(text: string, edits: readonly Edit[]): string {
  // Removals run first, from the highest index down, so earlier indices stay valid; then the other edits in order.
  const last = (edit: Edit) => {
    const value = edit.path[edit.path.length - 1]
    return typeof value === "number" ? value : -1
  }
  const removals = edits.filter((edit) => edit.value === undefined).sort((a, b) => last(b) - last(a))
  const ordered = [...removals, ...edits.filter((edit) => edit.value !== undefined)]
  let next = text.trim().length > 0 ? text : "{}\n"
  for (const edit of ordered) {
    const changed = applyEdits(next, modify(next, [...edit.path], edit.value, FORMAT))
    if (changed === next) throw new Error(`the config node ${edit.path.join(".")} could not be located`)
    next = changed
  }
  return next
}

/**
 * Puts back files this edit wrote, newest first: the old text where a file existed, no file where it did not. A file
 * whose text is no longer what this edit wrote was changed by something else meanwhile and is left as it is. Returns
 * the paths that could not be put back.
 */
async function rollBack(written: readonly { file: ConfigFile; text: string }[]): Promise<string[]> {
  const kept: string[] = []
  for (const { file, text } of [...written].reverse()) {
    try {
      const now = await readFileState(file.path)
      if (!now.exists || now.text !== text) throw new Error("changed meanwhile")
      if (file.exists) await atomicWrite(now, file.text)
      else await rm(await resolveTarget(file.path))
    } catch {
      kept.push(file.path)
    }
  }
  return kept
}

/** Runs one plan against the newest files, writes each touched file atomically, then re-reads. */
export function editConfig(plan: Plan, dir = configDir()): Promise<EditOutcome> {
  return serialise(async () => {
    const set = await readConfig(dir)
    const broken = set.files.find((file) => file.parseError)
    if (broken) return { ok: false, error: `${broken.path} cannot be parsed (${broken.parseError}); nothing was changed`, changed: false, set }
    let planned: ReturnType<Plan>
    try {
      planned = plan(set)
    } catch (error) {
      return { ok: false, error: describe(error), changed: false, set }
    }
    if (!Array.isArray(planned)) return { ok: false, error: (planned as { refuse: string }).refuse, changed: false, set }
    const edits = planned as readonly Edit[]
    if (edits.length === 0) return { ok: true, error: "", changed: false, set }
    const byFile = new Map<string, Edit[]>()
    for (const edit of edits) byFile.set(edit.file, [...(byFile.get(edit.file) ?? []), edit])
    // Every file's new text is computed before anything is written, so an edit that cannot be placed writes nothing.
    const texts: { file: ConfigFile; text: string }[] = []
    try {
      for (const [path, fileEdits] of byFile) {
        const file = set.files.find((candidate) => candidate.path === path) ?? (await readFileState(path))
        const text = applyEditsTo(file.text, fileEdits)
        if (text !== file.text) texts.push({ file, text })
      }
    } catch (error) {
      return { ok: false, error: `writing the config failed: ${describe(error)}`, changed: false, set }
    }
    const written: { file: ConfigFile; text: string }[] = []
    try {
      for (const item of texts) {
        await atomicWrite(item.file, item.text)
        written.push(item)
      }
    } catch (error) {
      const reason = error instanceof ConcurrentEditError ? error.message : `writing the config failed: ${describe(error)}`
      // One change can span opencode.json and opencode.jsonc: a file already written is put back, so a change is never
      // left half made. A file changed by something else since this write is left alone and named.
      const kept = await rollBack(written)
      const after = await readConfig(dir)
      if (kept.length > 0) {
        return { ok: false, error: `${reason}. ${kept.join(" and ")} kept part of the change and could not be put back; check it before trying again`, changed: true, set: after }
      }
      const undone = written.length > 0 ? `; the part already written to ${written.map((item) => item.file.path).join(" and ")} was undone` : ""
      return { ok: false, error: `${reason}${undone}; nothing was changed. Refresh and try again`, changed: false, set: after }
    }
    const after = await readConfig(dir)
    const broken2 = after.files.find((file) => file.parseError)
    if (broken2) return { ok: false, error: `${broken2.path} no longer parses after the write (${broken2.parseError})`, changed: true, set: after }
    return { ok: true, error: "", changed: true, set: after }
  })
}

/** The JSON path of an entry's spec: the string itself, or an object's `package`. */
export function specPath(set: ConfigSet, entry: Entry): (string | number)[] {
  const file = set.files.find((candidate) => candidate.path === entry.file)!
  return entry.hasOptions ? [file.key, entry.index, "package"] : [file.key, entry.index]
}

/**
 * The edit that gives an entry these options, or removes them (undefined): a string entry becomes
 * `{ "package": spec, "options": … }` in place, and an entry left without options becomes its plain string again.
 * Any other field the object carries is kept.
 */
export function optionsEdit(set: ConfigSet, entry: Entry, options: Record<string, unknown> | undefined): Edit {
  const file = set.files.find((candidate) => candidate.path === entry.file)!
  const raw = entry.raw && typeof entry.raw === "object" ? (entry.raw as Record<string, unknown>) : undefined
  if (options === undefined) {
    const extra = raw ? Object.keys(raw).filter((key) => key !== "package" && key !== "options") : []
    if (raw && extra.length > 0) return { file: entry.file, path: [file.key, entry.index, "options"], value: undefined }
    return { file: entry.file, path: [file.key, entry.index], value: entry.spec }
  }
  if (raw) return { file: entry.file, path: [file.key, entry.index, "options"], value: options }
  return { file: entry.file, path: [file.key, entry.index], value: { package: entry.spec, options } }
}

export function arrayKey(set: ConfigSet, path: string): "plugins" | "plugin" {
  return set.files.find((file) => file.path === path)?.key ?? "plugins"
}

export function arrayLength(set: ConfigSet, path: string): number {
  return set.files.find((file) => file.path === path)?.raw.length ?? 0
}
