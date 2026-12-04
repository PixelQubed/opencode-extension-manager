/**
 * OpenCode's plugin enablement directives, as written in the `plugins` array.
 *
 * Adapted from meiyx7/opencode-plugin-hub (src/gui/rules.ts, MIT).
 *
 * From the OpenCode V2 documentation: "Plugin entries are processed in order. Prefix an ID or wildcard with `-` to
 * disable it, use `*` for every plugin, and use `.*` to match an ID prefix. A later ID re-enables a plugin."
 *
 *     ["*", "-opencode.provider.*", "opencode.provider.openai", "-acme.reviewer"]
 *
 * The manager only appends rules or deletes exact `-<id>` rules, so the owner's ordering and wildcards stay intact.
 */
import { isLocalSpec, isGitSpec } from "./spec"

const ID_PART = /^[a-z0-9_-]+$/i

/**
 * Drops a leading `@scope/` from a plugin id. Returns null when the entry carries an npm version (`foo@1.2.3`,
 * `@scope/foo@*`): there the text after `@` is a version range, so the entry installs a package.
 */
function stripScope(id: string): string | null {
  if (!id.startsWith("@")) return id.includes("@") ? null : id
  const slash = id.indexOf("/")
  if (slash < 0) return null
  const rest = id.slice(slash + 1)
  return rest.includes("@") ? null : rest
}

/** A bare plugin id with no version: `acme`, `acme.reviewer`, `@scope/foo`. */
export function isBarePluginId(id: string): boolean {
  const unscoped = stripScope(id)
  if (unscoped === null || unscoped.length === 0) return false
  return unscoped.split(".").every((part) => ID_PART.test(part))
}

/** A wildcard plugin id: `*`, `.*`, `acme.*`, `@scope/acme.*`. */
export function isWildcardPluginId(id: string): boolean {
  const unscoped = stripScope(id)
  if (unscoped === null) return false
  if (unscoped === "*" || unscoped === ".*") return true
  if (!unscoped.endsWith(".*")) return false
  const prefix = unscoped.slice(0, -2)
  return prefix.length > 0 && prefix.split(".").every((part) => ID_PART.test(part))
}

/**
 * A control entry rather than a package: `-id` disables, `*`, `.*`, `acme.*` and `-acme.*` are wildcards.
 * `foo@*` is deliberately not one: `@` starts a version range there.
 */
export function isControlSpec(spec: string): boolean {
  const trimmed = spec.trim()
  if (trimmed.length === 0 || isLocalSpec(trimmed) || isGitSpec(trimmed)) return false
  const negated = trimmed.startsWith("-")
  const body = negated ? trimmed.slice(1) : trimmed
  if (body.length === 0) return false
  return negated ? isBarePluginId(body) || isWildcardPluginId(body) : isWildcardPluginId(body)
}

export type RuleScope = "all" | "prefix" | "exact"

export interface ControlRule {
  /** Position in the combined `plugins` sequence; later positions win. */
  readonly index: number
  readonly raw: string
  readonly negate: boolean
  readonly target: string
  readonly scope: RuleScope
}

function ruleScope(body: string): RuleScope {
  if (body === "*" || body === ".*") return "all"
  if (body.endsWith(".*")) return "prefix"
  return "exact"
}

export function parseControl(entry: string, index: number): ControlRule | undefined {
  if (!isControlSpec(entry)) return undefined
  const trimmed = entry.trim()
  const negate = trimmed.startsWith("-")
  const body = negate ? trimmed.slice(1) : trimmed
  return { index, raw: entry, negate, target: body, scope: ruleScope(body) }
}

/** Prefix wildcards match the id itself and everything below it (`acme.*` covers `acme` and `acme.reviewer`). */
export function ruleMatches(rule: ControlRule, id: string): boolean {
  const wanted = id.trim().toLowerCase()
  if (wanted.length === 0) return false
  const target = rule.target.toLowerCase()
  if (rule.scope === "all") return true
  if (rule.scope === "prefix") {
    const prefix = target.slice(0, -2)
    return wanted === prefix || wanted.startsWith(`${prefix}.`)
  }
  return wanted === target
}

export interface RuleVerdict {
  /** True when the last matching directive disables the plugin. */
  readonly disabled: boolean
  /** The directive that decided it; undefined when none mentions the plugin. */
  readonly rule?: ControlRule
  readonly matches: readonly ControlRule[]
}

/**
 * Runs the directives over one plugin id. A plain entry naming this very id counts as the documented "a later ID
 * re-enables a plugin" form.
 */
export function evaluateRules(entries: readonly unknown[], id: string): RuleVerdict {
  const wanted = id.trim().toLowerCase()
  const matches: ControlRule[] = []
  if (wanted.length === 0) return { disabled: false, matches }
  for (const [index, entry] of entries.entries()) {
    if (typeof entry !== "string") continue
    const rule = parseControl(entry, index)
    if (rule) {
      if (ruleMatches(rule, id)) matches.push(rule)
      continue
    }
    if (entry.trim().toLowerCase() === wanted && isBarePluginId(entry.trim())) {
      matches.push({ index, raw: entry, negate: false, target: id.trim(), scope: "exact" })
    }
  }
  const deciding = matches[matches.length - 1]
  return { disabled: deciding ? deciding.negate : false, rule: deciding, matches }
}

/** Exact disabling rules naming the id: the only rules an enable may delete. */
export function exactDisableRules(entries: readonly unknown[], id: string): ControlRule[] {
  const wanted = id.trim().toLowerCase()
  if (!wanted) return []
  const out: ControlRule[] = []
  for (const [index, entry] of entries.entries()) {
    if (typeof entry !== "string") continue
    const rule = parseControl(entry, index)
    if (rule && rule.scope === "exact" && rule.negate && rule.target.toLowerCase() === wanted) out.push(rule)
  }
  return out
}

export const disableRule = (id: string) => `-${id}`
export const enableRule = (id: string) => id
