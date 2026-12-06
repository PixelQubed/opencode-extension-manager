/**
 * A plugin set: the plugins configured on one machine, as a small JSON file that can be read, shared and applied on
 * another. It names plugins and versions only, never options, settings or secrets, and local (file or folder)
 * plugins are left out because their paths mean nothing elsewhere.
 *
 * Reading is strict and never trusts the file: a size limit, a fixed format marker, and every entry checked with the
 * same validators the install path uses. A bad entry is reported and skipped; it never fails the whole file and never
 * reaches a command. Applying a set is the window's job and goes through the ordinary, confirmed install paths.
 */
import type { InstalledEntry } from "../types"
import { isExactVersion, isGitSpec, isPackageName, parseSpec } from "./spec"
import { parseGitLocation, sameRepository } from "./sources"

export const PLUGIN_SET_FORMAT = "opencode-extension-manager/plugin-set"
export const PLUGIN_SET_VERSION = 1
/** The largest file read, and the most plugins one set may hold. */
export const MAX_SET_BYTES = 256 * 1024
export const MAX_SET_PLUGINS = 500

export interface SetPlugin {
  /** The configured spec as written: `name`, `name@1.2.3`, `name@latest`, or a Git spec. */
  readonly spec: string
  readonly enabled: boolean
}

export interface PluginSet {
  readonly format: typeof PLUGIN_SET_FORMAT
  readonly version: typeof PLUGIN_SET_VERSION
  readonly exportedAt: string
  readonly plugins: readonly SetPlugin[]
}

type Exportable = Pick<InstalledEntry, "kind" | "spec" | "self" | "status" | "rule">

/** What a set built from `entries` holds, and how many entries were left out and why. */
export function buildPluginSet(entries: readonly Exportable[], now: Date): { set: PluginSet; left: { local: number; self: number } } {
  const left = { local: 0, self: 0 }
  const plugins: SetPlugin[] = []
  const seen = new Set<string>()
  for (const entry of entries) {
    if (entry.self) {
      left.self++
      continue
    }
    if (entry.kind === "local") {
      left.local++
      continue
    }
    const spec = entry.spec.trim()
    if (!spec || seen.has(spec.toLowerCase())) continue
    seen.add(spec.toLowerCase())
    plugins.push({ spec, enabled: !(entry.status === "disabled" || entry.rule.trim().startsWith("-")) })
  }
  return { set: { format: PLUGIN_SET_FORMAT, version: PLUGIN_SET_VERSION, exportedAt: now.toISOString(), plugins }, left }
}

export const serialisePluginSet = (set: PluginSet) => `${JSON.stringify(set, null, 2)}\n`

/** One entry of a set that passed every check. */
export interface ReadPlugin {
  readonly spec: string
  readonly kind: "npm" | "git"
  /** The npm package name, or the Git spec. */
  readonly name: string
  /** The exact version to install; empty means the newest at the time of installing (and for Git, the spec's ref). */
  readonly version: string
  readonly enabled: boolean
}

export type ReadSet = { readonly ok: true; readonly plugins: readonly ReadPlugin[]; readonly problems: readonly string[] } | { readonly ok: false; readonly error: string }

/** Why a spec cannot be applied, or "" when it can. */
function problemWith(spec: string): string {
  const text = spec.trim()
  if (!text || text.length > 400 || /[\u0000-\u001f]/.test(text)) return "is empty, too long or has control characters"
  const parsed = parseSpec(text)
  if (parsed.kind === "local") return "is a local plugin, which has no meaning on another machine"
  if (isGitSpec(text)) return parseGitLocation(text) ? "" : "is not a GitHub or GitLab repository spec"
  if (!isPackageName(parsed.name)) return "is not a valid npm package name"
  return ""
}

/** Reads the text of a plugin set; entries that fail a check are listed in `problems` and left out. */
export function parsePluginSet(text: string): ReadSet {
  if (text.length > MAX_SET_BYTES) return { ok: false, error: `The file is larger than ${MAX_SET_BYTES / 1024} KiB, which is far more than a plugin set holds.` }
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return { ok: false, error: "The file is not valid JSON." }
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw) || (raw as Record<string, unknown>).format !== PLUGIN_SET_FORMAT) {
    return { ok: false, error: "This is not a plugin set exported by the extension manager." }
  }
  const version = (raw as Record<string, unknown>).version
  if (version !== PLUGIN_SET_VERSION) return { ok: false, error: `This plugin set is version ${String(version)}; this manager reads version ${PLUGIN_SET_VERSION}.` }
  const list = (raw as Record<string, unknown>).plugins
  if (!Array.isArray(list)) return { ok: false, error: "The plugin set has no plugin list." }
  if (list.length > MAX_SET_PLUGINS) return { ok: false, error: `The plugin set lists more than ${MAX_SET_PLUGINS} plugins.` }

  const plugins: ReadPlugin[] = []
  const problems: string[] = []
  const seen = new Set<string>()
  list.forEach((item, index) => {
    const label = `Entry ${index + 1}`
    if (!item || typeof item !== "object" || typeof (item as Record<string, unknown>).spec !== "string") {
      problems.push(`${label} has no spec.`)
      return
    }
    const spec = ((item as Record<string, unknown>).spec as string).trim()
    const bad = problemWith(spec)
    if (bad) {
      problems.push(`${label} (${spec.slice(0, 60)}) ${bad}.`)
      return
    }
    const parsed = parseSpec(spec)
    const key = parsed.kind === "git" ? spec.toLowerCase() : parsed.name.toLowerCase()
    if (seen.has(key)) {
      problems.push(`${label} (${spec.slice(0, 60)}) repeats an earlier entry.`)
      return
    }
    seen.add(key)
    const enabled = (item as Record<string, unknown>).enabled !== false
    plugins.push(
      parsed.kind === "git"
        ? { spec, kind: "git", name: spec, version: "", enabled }
        : { spec, kind: "npm", name: parsed.name, version: isExactVersion(parsed.range) ? parsed.version : "", enabled },
    )
  })
  return { ok: true, plugins, problems }
}

export type ImportAction = "install" | "configured"

export interface ImportItem extends ReadPlugin {
  readonly action: ImportAction
  /** For an entry already configured: how the configured spec differs from the set's, empty when it does not. */
  readonly note: string
}

/** What applying `plugins` would do to the entries configured now: install what is missing, leave the rest alone. */
export function planImport(plugins: readonly ReadPlugin[], configured: readonly Pick<InstalledEntry, "kind" | "name" | "spec">[]): ImportItem[] {
  return plugins.map((plugin) => {
    const have =
      plugin.kind === "git"
        ? configured.find((entry) => entry.kind === "git" && sameRepository(entry.spec, plugin.spec))
        : configured.find((entry) => entry.kind === "npm" && entry.name.toLowerCase() === plugin.name.toLowerCase())
    if (!have) return { ...plugin, action: "install", note: "" }
    return { ...plugin, action: "configured", note: have.spec.trim().toLowerCase() === plugin.spec.toLowerCase() ? "" : have.spec }
  })
}
