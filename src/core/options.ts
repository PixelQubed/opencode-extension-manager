/**
 * Plugin options: the `options` object of a `{ "package": …, "options": … }` entry, which OpenCode hands to the
 * plugin's server, TUI and GUI parts as they are written.
 *
 * - A schema comes only from the package itself: its package.json `opencode.options` (a JSON Schema object, or a
 *   path to one inside the package). Nothing is guessed, and reading it runs no code.
 * - Validation covers the JSON Schema keywords plugin options use in practice; a schema that relies on others is
 *   reported as partly checked, never as valid.
 * - Secrets (credential-like keys, or `writeOnly` / `format: "password"` in the schema) are masked for display and
 *   restored from the original on save, so an unrevealed secret is never lost or rewritten.
 */

export type Json = null | boolean | number | string | readonly Json[] | { readonly [key: string]: Json }
export type JsonObject = { [key: string]: Json }

export interface JsonSchema {
  readonly type?: string | readonly string[]
  readonly title?: string
  readonly description?: string
  readonly default?: Json
  readonly enum?: readonly Json[]
  readonly const?: Json
  readonly properties?: Readonly<Record<string, JsonSchema>>
  readonly required?: readonly string[]
  readonly additionalProperties?: boolean | JsonSchema
  readonly items?: JsonSchema
  readonly minimum?: number
  readonly maximum?: number
  readonly exclusiveMinimum?: number
  readonly exclusiveMaximum?: number
  readonly minLength?: number
  readonly maxLength?: number
  readonly pattern?: string
  readonly minItems?: number
  readonly maxItems?: number
  readonly format?: string
  readonly writeOnly?: boolean
  readonly oneOf?: readonly JsonSchema[]
  readonly anyOf?: readonly JsonSchema[]
  readonly deprecated?: boolean
  readonly [keyword: string]: unknown
}

export interface Issue {
  /** A JSON pointer-like path, `/` for the whole object. */
  readonly path: string
  readonly message: string
  /** A property the schema does not declare. The plugin may ignore it or warn; the value itself is kept. */
  readonly undeclared?: boolean
}

export interface Validation {
  readonly issues: readonly Issue[]
  /** Keywords the schema uses that this validator does not check. */
  readonly unchecked: readonly string[]
}

const KNOWN = new Set([
  "$schema", "$id", "$comment", "type", "title", "description", "default", "examples", "enum", "const", "properties",
  "required", "additionalProperties", "items", "minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum",
  "minLength", "maxLength", "pattern", "minItems", "maxItems", "format", "writeOnly", "readOnly", "deprecated",
  "oneOf", "anyOf", "allowTrailingCommas", "markdownDescription",
])

/**
 * Whether two JSON values are equal. Object keys may be in any order, and a key holding `undefined` counts as absent,
 * as it would once written; array order counts. Comparing serialised text instead made a reordered object unequal.
 */
export function sameJson(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((item, index) => sameJson(item, b[index]))
  }
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false
  const left = a as Record<string, unknown>
  const right = b as Record<string, unknown>
  const keys = (value: Record<string, unknown>) => Object.keys(value).filter((key) => value[key] !== undefined)
  const own = keys(left)
  return own.length === keys(right).length && own.every((key) => right[key] !== undefined && sameJson(left[key], right[key]))
}

const kindOf = (value: Json): string =>
  value === null ? "null" : Array.isArray(value) ? "array" : typeof value === "number" ? (Number.isInteger(value) ? "integer" : "number") : typeof value

function typeMatches(value: Json, type: string): boolean {
  const kind = kindOf(value)
  return type === kind || (type === "number" && kind === "integer")
}

const join = (path: string, key: string | number) => `${path === "/" ? "" : path}/${String(key).replace(/~/g, "~0").replace(/\//g, "~1")}`

function check(value: Json, schema: JsonSchema, path: string, issues: Issue[], unchecked: Set<string>): void {
  for (const keyword of Object.keys(schema)) if (!KNOWN.has(keyword)) unchecked.add(keyword)
  if (schema.type !== undefined) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type as string]
    if (!types.some((type) => typeMatches(value, type))) {
      issues.push({ path, message: `must be ${types.join(" or ")}, not ${kindOf(value)}` })
      return
    }
  }
  // `oneOf` and `anyOf` are checked as "one of these shapes": the value must satisfy at least one alternative. The
  // alternatives plugins use (a number or a percentage string) never overlap, so this matches `oneOf` for them.
  const alternatives = schema.oneOf ?? schema.anyOf
  if (alternatives?.length) {
    const fits = alternatives.some((alternative) => {
      const inner: Issue[] = []
      check(value, alternative, path, inner, unchecked)
      return inner.length === 0
    })
    if (!fits) {
      issues.push({ path, message: `must be ${alternatives.map(describeShape).join(" or ")}` })
      return
    }
  }
  if (schema.const !== undefined && !sameJson(schema.const, value)) issues.push({ path, message: `must be ${JSON.stringify(schema.const)}` })
  if (schema.enum && !schema.enum.some((option) => sameJson(option, value))) {
    issues.push({ path, message: `must be one of ${schema.enum.map((option) => JSON.stringify(option)).join(", ")}` })
  }
  if (typeof value === "number") {
    if (schema.minimum !== undefined && value < schema.minimum) issues.push({ path, message: `must be at least ${schema.minimum}` })
    if (schema.maximum !== undefined && value > schema.maximum) issues.push({ path, message: `must be at most ${schema.maximum}` })
    if (schema.exclusiveMinimum !== undefined && value <= schema.exclusiveMinimum) issues.push({ path, message: `must be more than ${schema.exclusiveMinimum}` })
    if (schema.exclusiveMaximum !== undefined && value >= schema.exclusiveMaximum) issues.push({ path, message: `must be less than ${schema.exclusiveMaximum}` })
  }
  if (typeof value === "string") {
    if (schema.minLength !== undefined && value.length < schema.minLength) issues.push({ path, message: `must have at least ${schema.minLength} characters` })
    if (schema.maxLength !== undefined && value.length > schema.maxLength) issues.push({ path, message: `must have at most ${schema.maxLength} characters` })
    if (schema.pattern !== undefined) {
      let pattern: RegExp | undefined
      try {
        pattern = new RegExp(schema.pattern, "u")
      } catch {
        unchecked.add("pattern")
      }
      if (pattern && !pattern.test(value)) issues.push({ path, message: `must match ${schema.pattern}` })
    }
  }
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) issues.push({ path, message: `must have at least ${schema.minItems} items` })
    if (schema.maxItems !== undefined && value.length > schema.maxItems) issues.push({ path, message: `must have at most ${schema.maxItems} items` })
    if (schema.items) value.forEach((item, index) => check(item, schema.items!, join(path, index), issues, unchecked))
  }
  if (value && typeof value === "object" && !Array.isArray(value)) {
    for (const key of schema.required ?? []) if (!(key in value)) issues.push({ path: join(path, key), message: "is required" })
    for (const [key, item] of Object.entries(value)) {
      const property = schema.properties?.[key]
      if (property) check(item, property, join(path, key), issues, unchecked)
      else if (schema.additionalProperties === false) issues.push({ path: join(path, key), message: "is not an option this plugin declares", undeclared: true })
      else if (schema.additionalProperties && typeof schema.additionalProperties === "object") check(item, schema.additionalProperties, join(path, key), issues, unchecked)
    }
  }
}

/** A short description of an alternative, for "must be a number or text matching …". */
function describeShape(schema: JsonSchema): string {
  const type = Array.isArray(schema.type) ? schema.type.join(" or ") : schema.type ?? "a value"
  return schema.pattern ? `${type} matching ${schema.pattern}` : String(type)
}

/** Validates options against a schema; without one, only that the options form a JSON object. */
export function validate(options: Json, schema?: JsonSchema): Validation {
  const issues: Issue[] = []
  const unchecked = new Set<string>()
  if (!options || typeof options !== "object" || Array.isArray(options)) return { issues: [{ path: "/", message: "options must be a JSON object" }], unchecked: [] }
  if (schema) check(options, schema, "/", issues, unchecked)
  return { issues, unchecked: [...unchecked].sort() }
}

/** Parses editor text into options, with the parser's reason when it fails. */
export function parseOptions(text: string): { value?: JsonObject; error: string } {
  if (text.trim() === "") return { value: {}, error: "" }
  try {
    const value = JSON.parse(text) as Json
    if (!value || typeof value !== "object" || Array.isArray(value)) return { error: "options must be a JSON object, in braces" }
    return { value: value as JsonObject, error: "" }
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) }
  }
}

/** The schema's own defaults for its top-level properties: what "reset to defaults" writes. */
export function defaults(schema?: JsonSchema): JsonObject {
  const out: JsonObject = {}
  for (const [key, property] of Object.entries(schema?.properties ?? {})) if (property.default !== undefined) out[key] = property.default
  return out
}

const SECRET_KEY = /(pass(word|phrase)?|secret|token|api[-_]?key|apikey|auth|credential|private[-_]?key|cookie|session[-_]?id)/i

/** A key or schema that holds a credential. */
export const isSecret = (key: string, schema?: JsonSchema) => Boolean(schema?.writeOnly || schema?.format === "password" || SECRET_KEY.test(key))

export const MASK = "«hidden»"

/**
 * Replaces every secret string with a placeholder, keyed by path, so the value can be shown and edited without the
 * secret and the original restored on save.
 */
export function mask(value: Json, schema?: JsonSchema, path = "/", secrets = new Map<string, string>(), hidden = false): { masked: Json; secrets: Map<string, string> } {
  if (hidden && typeof value === "string" && value !== "") {
    secrets.set(path, value)
    return { masked: MASK, secrets }
  }
  if (!value || typeof value !== "object") return { masked: value, secrets }
  // The strings of a list are secret when the list is (`apiKeys: [...]`) or its items are declared write-only.
  if (Array.isArray(value)) return { masked: value.map((item, index) => mask(item, schema?.items, join(path, index), secrets, hidden || Boolean(schema?.items && isSecret("", schema.items))).masked), secrets }
  const out: JsonObject = {}
  for (const [key, item] of Object.entries(value)) {
    const property = schema?.properties?.[key]
    const at = join(path, key)
    const secret = isSecret(key, property)
    if (typeof item === "string" && item !== "" && secret) {
      secrets.set(at, item)
      out[key] = MASK
    } else out[key] = mask(item, property, at, secrets, secret && Array.isArray(item)).masked
  }
  return { masked: out, secrets }
}

/** Puts the original secrets back wherever the placeholder is still in place. */
export function unmask(value: Json, secrets: ReadonlyMap<string, string>, path = "/"): Json {
  if (value === MASK) return secrets.get(path) ?? value
  if (!value || typeof value !== "object") return value
  if (Array.isArray(value)) return value.map((item, index) => unmask(item, secrets, join(path, index)))
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, unmask(item, secrets, join(path, key))]))
}

/** True when a placeholder survived unmasking: a secret moved or renamed, which must be typed again. */
export function hasPlaceholder(value: Json): boolean {
  if (value === MASK) return true
  if (!value || typeof value !== "object") return false
  return (Array.isArray(value) ? value : Object.values(value)).some(hasPlaceholder)
}

/**
 * The schema a package declares: `opencode.options` in its package.json, inline or as a path inside the package.
 * `read` loads a file relative to the package directory and must refuse paths that leave it.
 */
export async function declaredSchema(manifest: unknown, read: (relative: string) => Promise<string>): Promise<{ schema?: JsonSchema; source: string; error: string }> {
  const field = (manifest as { opencode?: { options?: unknown } } | undefined)?.opencode?.options
  if (field === undefined) return { source: "", error: "" }
  if (field && typeof field === "object" && !Array.isArray(field)) return { schema: field as JsonSchema, source: "package.json", error: "" }
  if (typeof field !== "string") return { source: "package.json", error: "opencode.options must be a JSON Schema object or a path to one" }
  try {
    const parsed = JSON.parse(await read(field)) as unknown
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return { source: field, error: `${field} is not a JSON Schema object` }
    return { schema: parsed as JsonSchema, source: field, error: "" }
  } catch (error) {
    return { source: field, error: `${field} could not be read: ${error instanceof Error ? error.message : String(error)}` }
  }
}
