/**
 * Minimal edits to a plugin's own JSON or JSONC settings file.
 *
 * A save never rewrites the file from a value. It computes which settings differ between what the editor opened with
 * and what it holds now, and changes only those nodes with `jsonc-parser`. Comments, formatting, the order of keys,
 * settings this manager does not know and values it never showed (credentials) stay exactly as they were.
 */
import { applyEdits, findNodeAtLocation, modify, parse, parseTree, printParseErrorCode, type Node, type ParseError } from "jsonc-parser"
import type { Json, JsonObject } from "./options"

export interface Change {
  readonly path: readonly string[]
  /** The new value; undefined removes the setting. */
  readonly value: Json | undefined
}

const isObject = (value: unknown): value is JsonObject => Boolean(value) && typeof value === "object" && !Array.isArray(value)
const same = (a: Json | undefined, b: Json | undefined) => JSON.stringify(a) === JSON.stringify(b)

/** Parses a settings file. An empty file is an empty object; anything but an object is an error. */
export function parseJsonc(text: string): { value?: JsonObject; error: string } {
  if (text.trim() === "") return { value: {}, error: "" }
  const errors: ParseError[] = []
  const value = parse(text, errors, { allowTrailingComma: true, disallowComments: false }) as unknown
  if (errors.length > 0) {
    const first = errors[0]!
    const line = text.slice(0, first.offset).split("\n").length
    return { error: `${printParseErrorCode(first.error)} on line ${line}` }
  }
  if (!isObject(value)) return { error: "the file must hold one JSON object, in braces" }
  return { value, error: "" }
}

/**
 * The settings that differ, as the smallest paths: objects are compared key by key, anything else (lists included)
 * is replaced whole.
 */
export function changes(base: Json | undefined, next: Json | undefined, path: readonly string[] = []): Change[] {
  if (isObject(base) && isObject(next)) {
    const out: Change[] = []
    for (const key of new Set([...Object.keys(base), ...Object.keys(next)])) out.push(...changes(base[key], next[key], [...path, key]))
    return out
  }
  if (same(base, next)) return []
  return [{ path, value: next }]
}

/** The indentation the file already uses, so inserted lines match it. */
function indentation(text: string): { insertSpaces: boolean; tabSize: number } {
  const match = /^([ \t]+)["/]/m.exec(text)
  if (!match) return { insertSpaces: true, tabSize: 2 }
  if (match[1]!.startsWith("\t")) return { insertSpaces: false, tabSize: 1 }
  return { insertSpaces: true, tabSize: Math.min(8, match[1]!.length) }
}

/**
 * Adds a new key after an object's last property, below any comment that ends that property's line, so a comment
 * stays with the setting it describes. Returns undefined when that layout does not apply (then `modify` places it).
 */
function append(text: string, path: readonly string[], value: Json, eol: string, unit: string): string | undefined {
  const tree = parseTree(text, [], { allowTrailingComma: true, disallowComments: false })
  const parent = tree ? (path.length === 1 ? tree : findNodeAtLocation(tree, [...path.slice(0, -1)])) : undefined
  if (parent?.type !== "object" || !parent.children?.length) return undefined
  const last = parent.children[parent.children.length - 1] as Node
  const end = last.offset + last.length
  let cursor = end
  while (cursor < text.length && (text[cursor] === " " || text[cursor] === "\t")) cursor++
  const comma = text[cursor] === ","
  const lineEnd = text.indexOf("\n", end)
  if (lineEnd === -1) return undefined
  // The property must end its own line, a trailing comment aside, for the new key to go on the next one.
  const rest = text.slice(comma ? cursor + 1 : end, lineEnd).trim()
  if (rest !== "" && !rest.startsWith("//")) return undefined
  const lineStart = text.lastIndexOf("\n", last.offset) + 1
  const indent = /^[ \t]*/.exec(text.slice(lineStart))![0]
  const body = JSON.stringify(value, null, unit).split("\n").join(eol + indent)
  const entry = `${indent}${JSON.stringify(path[path.length - 1])}: ${body}${comma ? "," : ""}${eol}`
  // Without a trailing comma, the last property gets one before its comment.
  const head = comma ? text : text.slice(0, end) + "," + text.slice(end)
  const insertAt = (comma ? lineEnd : lineEnd + 1) + 1
  return head.slice(0, insertAt) + entry + head.slice(insertAt)
}

/** Applies the changes to the file's text, touching nothing else. A new file starts as `{}`. */
export function applyChanges(text: string, list: readonly Change[]): string {
  const eol = text.includes("\r\n") ? "\r\n" : "\n"
  let out = text.trim() === "" ? "{}" + eol : text
  const formattingOptions = { ...indentation(out), eol }
  const unit = formattingOptions.insertSpaces ? " ".repeat(formattingOptions.tabSize) : "\t"
  for (const change of list) {
    if (change.path.length === 0) continue
    const present = parse(out, [], { allowTrailingComma: true }) as unknown
    const parent = change.path.slice(0, -1).reduce<unknown>((node, key) => (isObject(node) ? node[key] : undefined), present)
    const isNew = change.value !== undefined && isObject(parent) && !(change.path[change.path.length - 1]! in parent)
    const appended = isNew ? append(out, change.path, change.value!, eol, unit) : undefined
    out = appended ?? applyEdits(out, modify(out, [...change.path], change.value, { formattingOptions }))
  }
  return out
}
