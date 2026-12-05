/**
 * Configuration descriptors: data that says where a plugin keeps its settings and what they mean, so the manager can
 * offer a form for plugins that do not use OpenCode's inline `options`.
 *
 * A descriptor is JSON and is only ever read, never run. What it may say is deliberately narrow:
 *
 * - Files are named by a bare file name (`dcp.jsonc`), never a path. The manager supplies the only two folders a
 *   name is looked up in: OpenCode's global config folder, and a project's `.opencode` folder for a project the
 *   server reports. A descriptor cannot reach any other part of the disk.
 * - A schema is inline, a file inside the package itself, or (bundled descriptors only) an HTTPS address on an
 *   allow-listed host pinned by its SHA-256, so the bytes used are exactly the bytes that were verified.
 * - `overrides` refine single schema nodes with plain schema keywords, for rules the plugin's code enforces but its
 *   published schema omits. Only those keywords are accepted.
 * - Environment variables are described, never read or written.
 *
 * Two sources exist. Bundled descriptors ship with the manager, each verified against one plugin version range from
 * its code and documentation; they apply only inside that range. A package may also declare its own, under
 * `opencode.configuration` in its package.json (a proposed convention); it then applies to that package's own
 * version and may not name remote schemas.
 */
import type { Json, JsonSchema } from "./options"
import { satisfies } from "./spec"

export const DESCRIPTOR_FORMAT = 1

/** When a change takes effect, as observed for the plugin. */
export type Applies = "live" | "reload" | "restart"

export type SchemaRef =
  | { readonly inline: JsonSchema }
  | { readonly url: string; readonly sha256: string }
  | { readonly file: string }

export interface FileTarget {
  readonly kind: "file"
  readonly id: string
  readonly label: string
  readonly description: string
  /** The names the plugin looks for, in its own order; the first is created when none exists. */
  readonly names: readonly string[]
  /** Read from OpenCode's global config folder. */
  readonly global: boolean
  /**
   * Read from a project's `.opencode` folder. `nearest`: the closest `.opencode` folder at or above the project
   * directory, as plugins that walk upwards find it; `own`: only the project directory's own.
   */
  readonly project: "" | "nearest" | "own"
  /** How a project file combines with the global one: `deep` merges objects, `replace` uses the project file alone. */
  readonly merge: "deep" | "replace"
  readonly schema?: SchemaRef
  readonly overrides: Readonly<Record<string, JsonSchema>>
  readonly applies: Applies
  /** What was observed about applying, in plain words. */
  readonly appliesNote: string
  /** What a new file starts with, besides the settings being saved (for example its `$schema`). */
  readonly initial: Readonly<Record<string, Json>>
}

export interface OptionsTarget {
  readonly kind: "options"
  readonly id: string
  readonly label: string
  readonly description: string
  readonly schema?: SchemaRef
  readonly overrides: Readonly<Record<string, JsonSchema>>
  readonly applies: Applies
  readonly appliesNote: string
}

export type Target = FileTarget | OptionsTarget

export interface EnvironmentVariable {
  readonly name: string
  readonly description: string
  readonly values: readonly string[]
  readonly secret: boolean
  /** When the plugin reads it, in plain words. */
  readonly read: string
}

export interface Descriptor {
  readonly format: number
  /** The npm name; for a package's own descriptor, the package's name. */
  readonly package: string
  /** The verified npm range. A package's own descriptor applies to its own version. */
  readonly versions: string
  readonly verified: { readonly version: string; readonly on: string; readonly evidence: readonly string[] }
  readonly documentation: string
  readonly targets: readonly Target[]
  readonly environment: readonly EnvironmentVariable[]
  /** Settings the plugin keeps in its own interface rather than in a file. */
  readonly controls: string
  /** Why a plugin with no targets has nothing to configure; required when `targets` is empty. */
  readonly none: string
}

/** Hosts a bundled descriptor may name for a published schema. */
export const SCHEMA_HOSTS = ["raw.githubusercontent.com", "cdn.jsdelivr.net", "json.schemastore.org", "unpkg.com"] as const

const FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}\.jsonc?$/
const ID = /^[a-z][a-z0-9-]{0,31}$/
const ENV = /^[A-Z][A-Z0-9_]{0,63}$/
const SHA256 = /^[0-9a-f]{64}$/
/** Keywords an override may set: descriptions, defaults and limits, never structure that changes what is read. */
const OVERRIDE_KEYWORDS = new Set([
  "title", "description", "default", "enum", "minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "minLength",
  "maxLength", "pattern", "minItems", "maxItems", "format", "writeOnly", "deprecated", "type", "items",
])
const APPLIES: readonly Applies[] = ["live", "reload", "restart"]

const record = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value)
const text = (value: unknown, max = 2000) => (typeof value === "string" && value.length <= max ? value : undefined)

/** A safe published-schema address, or the reason it is refused. */
export function schemaUrlProblem(raw: string): string {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return "is not an address"
  }
  if (url.protocol !== "https:") return "must use https"
  if (url.username || url.password || url.port) return "must not carry credentials or a port"
  if (!(SCHEMA_HOSTS as readonly string[]).includes(url.hostname)) return `must be on ${SCHEMA_HOSTS.join(", ")}`
  if (!url.pathname.endsWith(".json")) return "must name a .json file"
  return ""
}

/** A relative file inside a package, or "" when it would leave the package. */
function insidePackage(raw: string): string {
  const path = raw.trim().replace(/\\/g, "/")
  if (!path || path.startsWith("/") || /^[a-z][a-z0-9+.-]*:/i.test(path) || path.split("/").some((part) => part === "..")) return ""
  return path.endsWith(".json") ? path : ""
}

function schemaRef(raw: unknown, own: boolean, errors: string[], where: string): SchemaRef | undefined {
  if (raw === undefined) return undefined
  if (!record(raw)) return void errors.push(`${where}.schema must be an object`)
  if (record(raw.inline)) return { inline: raw.inline as JsonSchema }
  if (typeof raw.file === "string") {
    const file = insidePackage(raw.file)
    if (!file) return void errors.push(`${where}.schema.file must be a .json file inside the package`)
    return { file }
  }
  if (typeof raw.url === "string") {
    if (own) return void errors.push(`${where}.schema.url is only allowed in descriptors bundled with the manager`)
    const problem = schemaUrlProblem(raw.url)
    if (problem) return void errors.push(`${where}.schema.url ${problem}`)
    if (typeof raw.sha256 !== "string" || !SHA256.test(raw.sha256)) return void errors.push(`${where}.schema.sha256 must be the file's lower-case SHA-256`)
    return { url: raw.url, sha256: raw.sha256 }
  }
  return void errors.push(`${where}.schema needs inline, file or url`)
}

function overrides(raw: unknown, errors: string[], where: string): Record<string, JsonSchema> {
  if (raw === undefined) return {}
  if (!record(raw)) return errors.push(`${where}.overrides must be an object`), {}
  const out: Record<string, JsonSchema> = {}
  for (const [pointer, patch] of Object.entries(raw)) {
    if (!pointer.startsWith("/") || pointer.length < 2) {
      errors.push(`${where}.overrides key ${JSON.stringify(pointer)} must be a JSON pointer such as /compress/mode`)
      continue
    }
    if (!record(patch)) {
      errors.push(`${where}.overrides${pointer} must be an object`)
      continue
    }
    const bad = Object.keys(patch).filter((keyword) => !OVERRIDE_KEYWORDS.has(keyword))
    if (bad.length) {
      errors.push(`${where}.overrides${pointer} may not set ${bad.join(", ")}`)
      continue
    }
    out[pointer] = patch as JsonSchema
  }
  return out
}

function target(raw: unknown, index: number, own: boolean, errors: string[]): Target | undefined {
  const where = `targets[${index}]`
  if (!record(raw)) return void errors.push(`${where} must be an object`)
  const id = typeof raw.id === "string" && ID.test(raw.id) ? raw.id : void errors.push(`${where}.id must be a short lower-case id`)
  const label = text(raw.label, 80) ?? void errors.push(`${where}.label is required`)
  const applies = APPLIES.includes(raw.applies as Applies) ? (raw.applies as Applies) : void errors.push(`${where}.applies must be ${APPLIES.join(", ")}`)
  const common = {
    id: id ?? "",
    label: label ?? "",
    description: text(raw.description) ?? "",
    schema: schemaRef(raw.schema, own, errors, where),
    overrides: overrides(raw.overrides, errors, where),
    applies: applies ?? "restart",
    appliesNote: text(raw.appliesNote) ?? "",
  }
  if (raw.kind === "options") return { kind: "options", ...common }
  if (raw.kind !== "file") return void errors.push(`${where}.kind must be file or options`)
  const names = Array.isArray(raw.names) ? raw.names.filter((name): name is string => typeof name === "string") : []
  if (names.length === 0 || names.length !== (raw.names as unknown[]).length || names.some((name) => !FILE_NAME.test(name))) {
    errors.push(`${where}.names must list bare .json or .jsonc file names, such as "dcp.jsonc"`)
  }
  const project = raw.project === undefined ? "" : raw.project === "nearest" || raw.project === "own" ? raw.project : void errors.push(`${where}.project must be nearest or own`)
  const global = raw.global === undefined ? true : typeof raw.global === "boolean" ? raw.global : void errors.push(`${where}.global must be true or false`)
  if (global === false && !project) errors.push(`${where} must be read globally, from projects, or both`)
  const merge = raw.merge === undefined ? "deep" : raw.merge === "deep" || raw.merge === "replace" ? raw.merge : void errors.push(`${where}.merge must be deep or replace`)
  const initial = raw.initial === undefined ? {} : record(raw.initial) ? (raw.initial as Record<string, Json>) : (errors.push(`${where}.initial must be an object`), {})
  return { kind: "file", ...common, names, global: global ?? true, project: project ?? "", merge: merge ?? "deep", initial }
}

function environment(raw: unknown, errors: string[]): EnvironmentVariable[] {
  if (raw === undefined) return []
  if (!Array.isArray(raw)) return errors.push("environment must be a list"), []
  return raw.flatMap((item, index) => {
    if (!record(item) || typeof item.name !== "string" || !ENV.test(item.name)) {
      errors.push(`environment[${index}].name must be an environment variable name`)
      return []
    }
    const values = Array.isArray(item.values) ? item.values.filter((value): value is string => typeof value === "string") : []
    return [{ name: item.name, description: text(item.description) ?? "", values, secret: item.secret === true, read: text(item.read) ?? "" }]
  })
}

/**
 * Reads a descriptor, refusing anything outside the format. `own` is true for a package's own descriptor, which
 * may not name remote schemas and needs no verification record.
 */
export function parseDescriptor(raw: unknown, own = false): { descriptor?: Descriptor; errors: string[] } {
  const errors: string[] = []
  if (!record(raw)) return { errors: ["a descriptor must be a JSON object"] }
  if (raw.format !== DESCRIPTOR_FORMAT) errors.push(`format must be ${DESCRIPTOR_FORMAT}`)
  const name = typeof raw.package === "string" ? raw.package : ""
  if (!own && !name) errors.push("package is required")
  const versions = typeof raw.versions === "string" ? raw.versions : ""
  if (!own && (!versions || satisfies("0.0.0", versions) === undefined)) errors.push("versions must be an npm range")
  const verifiedRaw = record(raw.verified) ? raw.verified : undefined
  if (!own && (!verifiedRaw || typeof verifiedRaw.version !== "string" || typeof verifiedRaw.on !== "string")) errors.push("verified needs the version and date it was checked against")
  const targets = Array.isArray(raw.targets) ? raw.targets.map((item, index) => target(item, index, own, errors)).filter((item): item is Target => Boolean(item)) : (errors.push("targets must be a list"), [])
  const ids = targets.map((item) => item.id)
  if (new Set(ids).size !== ids.length) errors.push("target ids must be unique")
  if (targets.filter((item) => item.kind === "options").length > 1) errors.push("only one target may be the inline options")
  const none = text(raw.none) ?? ""
  if (targets.length === 0 && !none) errors.push("a descriptor without targets must say why in none")
  const documentation = typeof raw.documentation === "string" && /^https:\/\//.test(raw.documentation) ? raw.documentation : ""
  const env = environment(raw.environment, errors)
  if (errors.length) return { errors }
  return {
    errors,
    descriptor: {
      format: DESCRIPTOR_FORMAT,
      package: name,
      versions,
      verified: {
        version: typeof verifiedRaw?.version === "string" ? verifiedRaw.version : "",
        on: typeof verifiedRaw?.on === "string" ? verifiedRaw.on : "",
        evidence: Array.isArray(verifiedRaw?.evidence) ? verifiedRaw.evidence.filter((item): item is string => typeof item === "string") : [],
      },
      documentation,
      targets,
      environment: env,
      controls: text(raw.controls) ?? "",
      none,
    },
  }
}

/** Whether a bundled descriptor covers an installed version: true, false, or undefined when it cannot tell. */
export function covers(descriptor: Descriptor, version: string): boolean | undefined {
  if (!version) return undefined
  return satisfies(version, descriptor.versions)
}

const unescape = (part: string) => part.replace(/~1/g, "/").replace(/~0/g, "~")

/**
 * A copy of `schema` with each override merged into the node its pointer names, walking `properties` (and
 * `additionalProperties` for a `*` segment). A pointer to a property the schema lacks declares it.
 */
export function applyOverrides(schema: JsonSchema, list: Readonly<Record<string, JsonSchema>>): JsonSchema {
  const root = structuredClone(schema) as Record<string, unknown>
  for (const [pointer, patch] of Object.entries(list)) {
    const parts = pointer.split("/").slice(1).map(unescape)
    let node = root
    for (const part of parts) {
      if (part === "*") {
        const extra = node.additionalProperties
        node.additionalProperties = record(extra) ? extra : {}
        node = node.additionalProperties as Record<string, unknown>
        continue
      }
      const properties = (record(node.properties) ? node.properties : (node.properties = {})) as Record<string, unknown>
      if (!record(properties[part])) properties[part] = {}
      node = properties[part] as Record<string, unknown>
    }
    Object.assign(node, structuredClone(patch))
  }
  return root as JsonSchema
}

/** Every default the schema declares, nested objects included: what a plugin runs with when a file sets nothing. */
export function deepDefaults(schema: JsonSchema | undefined): Record<string, Json> {
  const out: Record<string, Json> = {}
  for (const [key, property] of Object.entries(schema?.properties ?? {})) {
    if (property.properties) {
      const inner = { ...(record(property.default) ? (property.default as Record<string, Json>) : {}), ...deepDefaults(property) }
      if (Object.keys(inner).length) out[key] = inner
    } else if (property.default !== undefined) out[key] = property.default
  }
  return out
}

/** `over` laid on `base`: objects merge key by key, anything else in `over` wins. */
export function deepMerge(base: Json | undefined, over: Json | undefined): Json | undefined {
  if (over === undefined) return base
  if (record(base) && record(over)) {
    const out: Record<string, Json> = { ...(base as Record<string, Json>) }
    for (const [key, value] of Object.entries(over as Record<string, Json>)) out[key] = deepMerge(out[key], value) as Json
    return out
  }
  return over
}
