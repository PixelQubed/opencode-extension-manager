/**
 * The pure parts of the options form: which control a schema gets, and reading and writing a value by path.
 */
import { type Json, type JsonObject, type JsonSchema, sameJson } from "../core/options"

/** Equal values, whatever order their keys are in: reordering keys alone is not a change. */
export const same = (a: Json | undefined, b: Json | undefined) => sameJson(a, b)

/** A JSON Pointer for a path of property names, as validation issues name them. */
export const pointer = (path: readonly string[]) => (path.length ? "/" + path.map((key) => key.replace(/~/g, "~0").replace(/\//g, "~1")).join("/") : "/")

/** What the form shows for a schema, or `json` when only the JSON editor can edit it faithfully. */
export type FieldKind = "boolean" | "enum" | "number" | "integer" | "string" | "mixed" | "list" | "map" | "object" | "json"

const SCALAR = new Set<FieldKind>(["string", "number", "integer", "enum", "mixed"])

/**
 * A `oneOf`/`anyOf` whose alternatives are all numbers or strings (such as "a number or a percentage") is one text
 * field: what reads as a number is stored as a number, anything else as text, and validation says which fits.
 */
function mixed(schema: JsonSchema): boolean {
  const alternatives = schema.oneOf ?? schema.anyOf
  return Boolean(alternatives?.length) && alternatives!.every((item) => {
    const kind = fieldKind(item)
    return kind === "string" || kind === "number" || kind === "integer"
  })
}

export function fieldKind(schema: JsonSchema): FieldKind {
  if (schema.enum?.length && schema.enum.every((option) => typeof option === "string" || typeof option === "number")) return "enum"
  if (mixed(schema)) return "mixed"
  const types = (Array.isArray(schema.type) ? schema.type : schema.type ? [schema.type] : []).filter((type) => type !== "null")
  if (types.length !== 1) return "json"
  const type = types[0]
  if (type === "boolean" || type === "string" || type === "number" || type === "integer") return type
  if (type === "array") {
    const items = schema.items
    if (!items) return "json"
    return SCALAR.has(fieldKind(items)) ? "list" : "json"
  }
  if (type === "object") {
    if (schema.properties && Object.keys(schema.properties).length) return "object"
    // A map from names the owner chooses (such as provider/model ids) to simple values.
    const extra = schema.additionalProperties
    return extra && typeof extra === "object" && SCALAR.has(fieldKind(extra)) ? "map" : "json"
  }
  return "json"
}

/** The value at `path`, or undefined. */
export function valueAt(value: Json | undefined, path: readonly string[]): Json | undefined {
  let current = value
  for (const key of path) {
    if (!current || typeof current !== "object" || Array.isArray(current)) return undefined
    current = (current as Record<string, Json>)[key]
  }
  return current
}

/** A copy of `root` with `path` set to `value`, or removed when `value` is undefined; empty groups are removed. */
export function withValue(root: JsonObject, path: readonly string[], value: Json | undefined): JsonObject {
  const [key, ...rest] = path
  if (key === undefined) return root
  const next: JsonObject = { ...root }
  if (rest.length === 0) {
    if (value === undefined) delete next[key]
    else next[key] = value
    return next
  }
  const child = next[key]
  const inner = withValue(child && typeof child === "object" && !Array.isArray(child) ? (child as JsonObject) : {}, rest, value)
  if (Object.keys(inner).length === 0) delete next[key]
  else next[key] = inner
  return next
}


/** Text typed into a number-or-text field: a plain number is stored as a number, anything else as typed. */
export function parseMixed(raw: string): Json | undefined {
  const text = raw.trim()
  if (text === "") return undefined
  return /^-?\d+(\.\d+)?$/.test(text) ? Number(text) : text
}

/** Properties the form leaves out: the `$schema` pointer, and deprecated settings that are not set. */
export const hiddenProperty = (key: string, schema: JsonSchema, value: Json | undefined) => key.startsWith("$") || (schema.deprecated === true && value === undefined)
