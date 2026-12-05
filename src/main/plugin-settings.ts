/**
 * Where a plugin keeps its settings, read through configuration descriptors (see core/descriptor.ts).
 *
 * - Folders come only from here: OpenCode's global config folder, and the `.opencode` folder of a project the server
 *   reports. A descriptor contributes file names, never paths.
 * - A published schema is fetched once through the catalogue's network guard, checked against the descriptor's
 *   SHA-256, and cached under that hash; a mismatch is never used.
 * - A package's own schema file is read inside the package directory only.
 */
import { createHash } from "node:crypto"
import { mkdir, readFile, rename, stat, writeFile } from "node:fs/promises"
import { dirname, join, parse as parsePath } from "node:path"
import { CONFIG_DIR_SCOPE, type Descriptor, type FileTarget, type SchemaRef, applyOverrides, covers, parseDescriptor } from "../core/descriptor"
import type { Fetch } from "../core/http"
import type { JsonSchema } from "../core/options"
import { BUNDLED } from "../descriptors"
import { type PackageOnDisk, readInside } from "./packages"

export const MAX_SCHEMA_BYTES = 512 * 1024

export interface FoundDescriptor {
  readonly descriptor?: Descriptor
  /** `package`: the package's own `opencode.configuration`; `bundled`: shipped with the manager. */
  readonly source: "package" | "bundled" | ""
  /** Whether a bundled descriptor covers the installed version; undefined when the version is unknown. */
  readonly covered: boolean | undefined
  readonly errors: readonly string[]
}

let bundled: Descriptor[] | undefined
/** The bundled descriptors, read once. One that does not parse is a build error, caught by the tests. */
export function bundledDescriptors(): readonly Descriptor[] {
  bundled ??= BUNDLED.map((raw) => parseDescriptor(raw).descriptor).filter((item): item is Descriptor => Boolean(item))
  return bundled
}

/** The descriptor for an installed package: its own first, else a bundled one for its name. */
export function descriptorFor(name: string, found: PackageOnDisk, list: readonly Descriptor[] = bundledDescriptors()): FoundDescriptor {
  const own = (found.manifest as { opencode?: { configuration?: unknown } } | undefined)?.opencode?.configuration
  if (own !== undefined) {
    const parsed = parseDescriptor(own, true)
    if (parsed.descriptor) return { descriptor: { ...parsed.descriptor, package: name, versions: found.version }, source: "package", covered: true, errors: [] }
    return { source: "package", covered: undefined, errors: parsed.errors }
  }
  const matches = list.filter((item) => item.package.toLowerCase() === name.toLowerCase())
  if (matches.length === 0) return { source: "", covered: undefined, errors: [] }
  const covering = matches.find((item) => covers(item, found.version) === true)
  const chosen = covering ?? matches[0]!
  return { descriptor: chosen, source: "bundled", covered: covering ? true : covers(chosen, found.version), errors: [] }
}

export const sha256 = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex")

/** Published schemas, fetched once and kept by their hash. */
export class SchemaStore {
  private readonly memory = new Map<string, JsonSchema>()
  constructor(private readonly deps: { dir: string; fetch?: Fetch }) {}

  async get(url: string, expected: string): Promise<JsonSchema> {
    const known = this.memory.get(expected)
    if (known) return known
    const file = join(this.deps.dir, `${expected}.json`)
    try {
      const cached = await readFile(file)
      if (sha256(cached) === expected) return this.keep(expected, cached)
    } catch {
      // Not cached yet.
    }
    if (!this.deps.fetch) throw new Error("the schema is not cached and this window cannot fetch it")
    const response = await this.deps.fetch(url, { redirect: "error", signal: AbortSignal.timeout(15_000) })
    if (!response.ok) throw new Error(`the schema could not be fetched (HTTP ${response.status})`)
    const declared = Number(response.headers.get("content-length") ?? "0")
    if (declared > MAX_SCHEMA_BYTES) throw new Error("the schema is larger than 512 KiB")
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (bytes.byteLength > MAX_SCHEMA_BYTES) throw new Error("the schema is larger than 512 KiB")
    const actual = sha256(bytes)
    if (actual !== expected) throw new Error(`the published schema changed since it was verified (SHA-256 ${actual.slice(0, 12)}…), so it is not used`)
    const schema = this.keep(expected, bytes)
    await mkdir(this.deps.dir, { recursive: true })
    const tmp = `${file}.${process.pid}.tmp`
    await writeFile(tmp, bytes)
    await rename(tmp, file)
    return schema
  }

  private keep(hash: string, bytes: Uint8Array): JsonSchema {
    const parsed = JSON.parse(new TextDecoder().decode(bytes)) as unknown
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("the schema is not a JSON object")
    this.memory.set(hash, parsed as JsonSchema)
    return parsed as JsonSchema
  }
}

/** A target's schema with its overrides applied, and where it came from. */
export async function resolveSchema(
  ref: SchemaRef | undefined,
  overrides: Readonly<Record<string, JsonSchema>>,
  found: PackageOnDisk,
  store: SchemaStore,
): Promise<{ schema?: JsonSchema; source: string; error: string }> {
  if (!ref) return Object.keys(overrides).length ? { schema: applyOverrides({ type: "object" }, overrides), source: "descriptor", error: "" } : { source: "", error: "" }
  try {
    let schema: JsonSchema
    let source: string
    if ("inline" in ref) {
      schema = ref.inline
      source = "descriptor"
    } else if ("file" in ref) {
      if (!found.dir) throw new Error("the package is not installed, so its schema file cannot be read")
      schema = JSON.parse(await readInside(found.dir, ref.file)) as JsonSchema
      source = ref.file
    } else {
      schema = await store.get(ref.url, ref.sha256)
      source = ref.url
    }
    return { schema: applyOverrides(schema, overrides), source, error: "" }
  } catch (error) {
    return { source: "url" in ref ? ref.url : "file" in ref ? ref.file : "descriptor", error: error instanceof Error ? error.message : String(error) }
  }
}

async function isDirectory(path: string): Promise<boolean> {
  return stat(path).then((info) => info.isDirectory(), () => false)
}

async function isFile(path: string): Promise<boolean> {
  return stat(path).then((info) => info.isFile(), () => false)
}

/** The closest `.opencode` folder at or above `start`, as a plugin walking upwards finds it. */
export async function nearestFolder(start: string, name = ".opencode"): Promise<string | undefined> {
  let current = start
  const root = parsePath(current).root
  for (;;) {
    const candidate = join(current, name)
    if (await isDirectory(candidate)) return candidate
    const parent = dirname(current)
    if (parent === current || current === root) return undefined
    current = parent
  }
}

export interface Location {
  /** "" for global, `CONFIG_DIR_SCOPE` for the `OPENCODE_CONFIG_DIR` folder, else the project directory. */
  readonly scope: string
  /** The file read, or the one a save creates. */
  readonly file: string
  readonly exists: boolean
  /** For a project: the `.opencode` folder is above the project, so other projects below it share the file. */
  readonly shared: boolean
}

/** The folders a plugin's settings file can be in, outside projects. */
export interface Folders {
  /** OpenCode's default config folder, as the plugin computes it. */
  readonly global: string
  /** The folder the server's `OPENCODE_CONFIG_DIR` names; "" when it is not set or not known. */
  readonly configDir: string
}

/** Where a file target lives for one scope, following the plugin's own lookup order. */
export async function locate(target: FileTarget, folders: Folders, scope = ""): Promise<Location | undefined> {
  let dir: string
  let shared = false
  if (scope === "") {
    if (!target.global) return undefined
    dir = folders.global
  } else if (scope === CONFIG_DIR_SCOPE) {
    if (!target.configDir || !folders.configDir) return undefined
    dir = folders.configDir
  } else {
    if (!target.project) return undefined
    const own = join(scope, ".opencode")
    const nearest = target.project === "nearest" ? await nearestFolder(scope) : undefined
    dir = nearest ?? own
    shared = nearest !== undefined && nearest !== own
  }
  for (const name of target.names) {
    const file = join(dir, name)
    if (await isFile(file)) return { scope, file, exists: true, shared }
  }
  return { scope, file: join(dir, target.names[0]!), exists: false, shared }
}
