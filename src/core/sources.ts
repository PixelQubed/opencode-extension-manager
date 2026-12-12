/**
 * Plugin sources: where the catalogue comes from.
 *
 * - `opendock` and `npm` are built in and can be disabled, not removed.
 * - `manifest`: an HTTPS URL to a JSON catalogue in the format below (plain HTTP only on this machine's loopback
 *   address, for a catalogue served locally).
 * - `git`: a GitHub or GitLab repository. Its root `opencode-catalogue.json` is read as a manifest when present;
 *   otherwise its root `package.json` makes the repository one plugin, installed from Git.
 *
 * A source is only ever read: JSON over HTTPS, size-limited, never a clone, never a script, never an install.
 * Installing anything a source lists is a separate action the owner confirms, naming the source.
 *
 * Manifest format (version 1):
 *
 * ```json
 * {
 *   "opencodeCatalogue": 1,
 *   "name": "Example plugins",
 *   "plugins": [
 *     { "npm": "opencode-example", "version": "1.2.0", "title": "Example", "description": "…", "homepage": "https://…" },
 *     { "git": "github:owner/repo#v1.0.0", "title": "From Git", "description": "…" }
 *   ]
 * }
 * ```
 *
 * Each plugin names exactly one of `npm` (a package name; `version` is the version the source recommends) or `git`
 * (a Git spec OpenCode accepts). Unknown fields are ignored, so the format can grow.
 */
import type { CatalogueItem } from "../types"
import { type Manifest, fromManifest } from "./compat"
import { type Fetch, SourceError, readLimitedJson, request } from "./http"
import { isGitSpec, isPackageName } from "./spec"

export type SourceKind = "opendock" | "npm" | "manifest" | "git"

export interface SourceConfig {
  readonly id: string
  readonly kind: SourceKind
  readonly label: string
  /** Empty for the built-in sources. */
  readonly url: string
  readonly enabled: boolean
  readonly builtin: boolean
  readonly addedAt: number
  /** An explicit opt-in to the literal loopback catalogue only. */
  readonly local?: boolean
}

export const BUILTIN_SOURCES: readonly SourceConfig[] = [
  { id: "opendock", kind: "opendock", label: "OpenDock", url: "", enabled: true, builtin: true, addedAt: 0 },
  { id: "npm", kind: "npm", label: "npm", url: "", enabled: true, builtin: true, addedAt: 0 },
]

/** What to install for a listed plugin. */
export type InstallTarget = { readonly kind: "npm"; readonly name: string; readonly version: string } | { readonly kind: "git"; readonly spec: string }

export const MAX_MANIFEST_BYTES = 1024 * 1024
export const MAX_MANIFEST_PLUGINS = 1000

/** The sources as stored, with the built-ins first and their stored `enabled` state applied. */
export function withBuiltins(stored: readonly SourceConfig[]): SourceConfig[] {
  const builtins = BUILTIN_SOURCES.map((builtin) => ({ ...builtin, enabled: stored.find((source) => source.id === builtin.id)?.enabled ?? true }))
  return [...builtins, ...stored.filter((source) => !source.builtin && !BUILTIN_SOURCES.some((builtin) => builtin.id === source.id))]
}

/** A repository address the manager can read without cloning. */
export interface GitLocation {
  readonly host: "github" | "gitlab"
  readonly owner: string
  readonly repo: string
  /** Branch, tag or commit; empty for the default branch. */
  readonly ref: string
}

/** Reads `https://github.com/o/r`, `github:o/r#ref`, `https://gitlab.com/group/r` and their `.git` and `#ref` forms. */
export function parseGitLocation(text: string): GitLocation | undefined {
  const trimmed = text.trim()
  const hash = trimmed.indexOf("#")
  const ref = hash >= 0 ? trimmed.slice(hash + 1) : ""
  const base = (hash >= 0 ? trimmed.slice(0, hash) : trimmed).replace(/\.git$/, "").replace(/\/+$/, "")
  const short = base.match(/^(github|gitlab):([\w.-]+(?:\/[\w.-]+)*)\/([\w.-]+)$/)
  if (short) return { host: short[1] as "github" | "gitlab", owner: short[2]!, repo: short[3]!, ref }
  const url = base.replace(/^git\+/, "").match(/^https:\/\/(github\.com|gitlab\.com)\/([\w.-]+(?:\/[\w.-]+)*)\/([\w.-]+)$/i)
  if (!url) return undefined
  const host = url[1]!.toLowerCase() === "github.com" ? "github" : "gitlab"
  if (host === "github" && url[2]!.includes("/")) return undefined
  return { host, owner: url[2]!, repo: url[3]!, ref }
}

/** The HTTPS address of a file in the repository, served as raw text. */
export function rawUrl(location: GitLocation, path: string): string {
  const ref = location.ref || "HEAD"
  if (location.host === "github") return `https://raw.githubusercontent.com/${location.owner}/${location.repo}/${encodeURIComponent(ref)}/${path}`
  return `https://gitlab.com/${location.owner}/${location.repo}/-/raw/${encodeURIComponent(ref)}/${path}`
}

/** The spec OpenCode installs a repository from, pinned to a commit when one is known. */
export function gitSpec(location: GitLocation, commit = ""): string {
  const ref = commit || location.ref
  return `${location.host}:${location.owner}/${location.repo}${ref ? `#${ref}` : ""}`
}

export function pageOf(location: GitLocation): string {
  return `https://${location.host === "github" ? "github.com" : "gitlab.com"}/${location.owner}/${location.repo}`
}

/** Checks a source the owner is adding; returns the reason it cannot be used, or "". */
export function checkSource(kind: SourceKind, url: string, local = false): string {
  if (kind === "opendock" || kind === "npm") return "OpenDock and npm are built in"
  const text = url.trim()
  if (kind === "git" && local) return "Local access applies only to a loopback manifest"
  if (kind === "git") return parseGitLocation(text) ? "" : "Give a GitHub or GitLab repository, such as https://github.com/owner/repo"
  let parsed: URL
  try {
    parsed = new URL(text)
  } catch {
    return "Give the manifest's full https:// address"
  }
  if (parsed.username || parsed.password) return "Addresses with a user name or password are not stored; use a public address"
  const isLocal = LOOPBACK.has(parsed.hostname)
  if (local && !isLocal) return "Local access is only for localhost, 127.0.0.1 or [::1]"
  if (isLocal && !local) return "Enable local catalogue access for a loopback address"
  if (!allowedUrl(parsed)) return "Only https:// addresses are read (or http:// on this machine's loopback address)"
  return ""
}

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"])

/** https anywhere; http only on loopback, for a catalogue served on this machine. */
export function allowedUrl(url: URL): boolean {
  return url.protocol === "https:" || (url.protocol === "http:" && LOOPBACK.has(url.hostname))
}

const str = (value: unknown, limit = 400) => (typeof value === "string" ? value.trim().slice(0, limit) : "")
const httpsOrEmpty = (value: unknown) => {
  const text = str(value, 2000)
  return /^https:\/\//i.test(text) ? text : ""
}

export interface ListedPlugin {
  readonly item: CatalogueItem
  readonly install: InstallTarget
}

/**
 * Turns manifest JSON into catalogue items. Invalid entries are skipped and counted, never guessed at; a document
 * that is not a version 1 manifest is refused as a whole.
 */
export function parseManifest(raw: unknown, source: SourceConfig): { plugins: ListedPlugin[]; skipped: number; name: string } {
  const doc = raw as { opencodeCatalogue?: unknown; name?: unknown; plugins?: unknown }
  if (!doc || typeof doc !== "object" || doc.opencodeCatalogue !== 1 || !Array.isArray(doc.plugins)) {
    throw new SourceError(source.label, "invalid", `${source.label} is not an OpenCode catalogue (version 1): it needs "opencodeCatalogue": 1 and a "plugins" list.`)
  }
  const plugins: ListedPlugin[] = []
  let skipped = 0
  for (const entry of doc.plugins.slice(0, MAX_MANIFEST_PLUGINS)) {
    const plugin = entry as Record<string, unknown>
    const npm = str(plugin?.npm, 214)
    const git = str(plugin?.git, 500)
    if ((npm && git) || (!npm && !git) || (npm && !isPackageName(npm)) || (git && !isGitSpec(git))) {
      skipped++
      continue
    }
    const version = str(plugin.version, 64)
    const name = npm || git
    plugins.push({
      install: npm ? { kind: "npm", name: npm, version } : { kind: "git", spec: git },
      item: {
        name,
        title: str(plugin.title, 120) || name,
        description: str(plugin.description, 600),
        category: "",
        categoryLabel: str(plugin.category, 60),
        health: "unknown",
        generation: "unknown",
        version: version || undefined,
        page: httpsOrEmpty(plugin.homepage) || httpsOrEmpty(plugin.repository),
        source: source.id,
        sources: [{ id: source.id, label: source.label, version }],
        ...(git ? { git } : {}),
      },
    })
  }
  skipped += Math.max(0, doc.plugins.length - MAX_MANIFEST_PLUGINS)
  return { plugins, skipped, name: str(doc.name, 120) }
}

/** A repository whose package.json makes it one plugin. */
export function repositoryPlugin(manifest: unknown, location: GitLocation, source: SourceConfig): ListedPlugin {
  const pkg = (manifest ?? {}) as { name?: unknown; description?: unknown; version?: unknown }
  const spec = gitSpec(location)
  const version = str(pkg.version, 64)
  // The SDK it declares says which OpenCode it is for, as for an npm package; the verdict is computed later.
  const compat = manifest && typeof manifest === "object" ? fromManifest(manifest as Manifest, "") : undefined
  return {
    install: { kind: "git", spec },
    item: {
      name: spec,
      title: str(pkg.name, 214) || `${location.owner}/${location.repo}`,
      description: str(pkg.description, 600),
      category: "",
      categoryLabel: "",
      health: "unknown",
      generation: compat?.generation ?? "unknown",
      desktop: compat?.desktop || undefined,
      version: version || undefined,
      page: pageOf(location),
      source: source.id,
      sources: [{ id: source.id, label: source.label, version }],
      git: spec,
    },
  }
}

/**
 * Merges listings from several sources. The same npm package (or the same Git spec) becomes one item that keeps
 * every source's name and version; the first source's text wins, later sources fill gaps.
 */
export function mergeListings(lists: readonly (readonly CatalogueItem[])[]): CatalogueItem[] {
  const byKey = new Map<string, CatalogueItem>()
  for (const list of lists) {
    for (const item of list) {
      const key = (item.git ?? item.name).toLowerCase()
      const seen = byKey.get(key)
      const sources = item.sources ?? [{ id: item.source, label: item.source, version: item.version ?? "" }]
      if (!seen) {
        byKey.set(key, { ...item, sources })
        continue
      }
      const known = seen.sources ?? []
      byKey.set(key, {
        ...seen,
        description: seen.description || item.description,
        page: seen.page || item.page,
        stars: seen.stars ?? item.stars,
        downloadsMonth: seen.downloadsMonth ?? item.downloadsMonth,
        generation: seen.generation === "unknown" ? item.generation : seen.generation,
        desktop: seen.desktop ?? item.desktop,
        sources: [...known, ...sources.filter((candidate) => !known.some((existing) => existing.id === candidate.id))],
      })
    }
  }
  return [...byKey.values()]
}

/** Case-insensitive match on name, title, description and any catalogue keywords; an empty query matches everything. */
export function matches(item: CatalogueItem, query: string, keywords: readonly string[] = []): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return true
  const text = `${item.name} ${item.title} ${item.description} ${keywords.join(" ")}`.toLowerCase()
  return words.every((word) => text.includes(word))
}

const TIMEOUT = 12_000

/** Fetches size-limited JSON from a source without following redirects. */
async function getJson(label: string, url: string, fetchImpl: Fetch): Promise<unknown> {
  // Reject redirects in the transport, before a remote server can trigger a second request to another
  // origin or a private address. A post-fetch response.url check alone is too late.
  const response = await request(label, url, { timeoutMs: TIMEOUT, redirect: "error", headers: { accept: "application/json" } }, fetchImpl)
  if (response.url) {
    let final: URL | undefined
    try {
      final = new URL(response.url)
    } catch {
      final = undefined
    }
    if (final && !allowedUrl(final)) throw new SourceError(label, "invalid", `${label} redirected to ${final.protocol}//${final.host}, which is not read.`)
  }
  return readLimitedJson(label, response, MAX_MANIFEST_BYTES)
}

export interface SourceListing {
  readonly plugins: readonly ListedPlugin[]
  readonly skipped: number
  /** The name the manifest gives itself, if any. */
  readonly name: string
}

/**
 * Reads an added source. Nothing it lists is installed or run: this only downloads JSON.
 * - `manifest`: the URL.
 * - `git`: `opencode-catalogue.json` at the repository root, else `package.json`, which makes the repository one plugin.
 */
export async function readSource(source: SourceConfig, fetchImpl: Fetch = fetch): Promise<SourceListing> {
  if (source.kind === "manifest") {
    const raw = await getJson(source.label, source.url, fetchImpl)
    return parseManifest(raw, source)
  }
  if (source.kind !== "git") throw new SourceError(source.label, "invalid", `${source.label} is built in and is not read as a listing.`)
  const location = parseGitLocation(source.url)
  if (!location) throw new SourceError(source.label, "invalid", `${source.url} is not a GitHub or GitLab repository address.`)
  try {
    return parseManifest(await getJson(source.label, rawUrl(location, "opencode-catalogue.json"), fetchImpl), source)
  } catch (error) {
    if (!(error instanceof SourceError) || error.kind !== "not-found") throw error
  }
  let manifest: unknown
  try {
    manifest = await getJson(source.label, rawUrl(location, "package.json"), fetchImpl)
  } catch (error) {
    if (error instanceof SourceError && error.kind === "not-found") {
      throw new SourceError(source.label, "not-found", `${source.label} has neither opencode-catalogue.json nor package.json at its root${location.ref ? ` on ${location.ref}` : ""}, or is private.`)
    }
    throw error
  }
  return { plugins: [repositoryPlugin(manifest, location, source)], skipped: 0, name: "" }
}

/**
 * The commit a Git spec's ref names now, so an install can be pinned to it. Empty when the host cannot say (an
 * unsupported host, a rate limit, a private repository): the install then shows the unpinned spec.
 */
export async function resolveCommit(spec: string, fetchImpl: Fetch = fetch): Promise<string> {
  const location = parseGitLocation(spec)
  if (!location) return ""
  if (/^[0-9a-f]{40}$/i.test(location.ref)) return location.ref.toLowerCase()
  try {
    if (location.host === "github") {
      const url = `https://api.github.com/repos/${location.owner}/${location.repo}/commits/${encodeURIComponent(location.ref || "HEAD")}`
      const response = await request("GitHub", url, { timeoutMs: TIMEOUT, headers: { accept: "application/vnd.github.sha" } }, fetchImpl)
      const sha = (await response.text()).trim()
      return /^[0-9a-f]{40}$/i.test(sha) ? sha.toLowerCase() : ""
    }
    const project = encodeURIComponent(`${location.owner}/${location.repo}`)
    const url = location.ref
      ? `https://gitlab.com/api/v4/projects/${project}/repository/commits/${encodeURIComponent(location.ref)}`
      : `https://gitlab.com/api/v4/projects/${project}/repository/commits?per_page=1`
    const body = (await readLimitedJson("GitLab", await request("GitLab", url, { timeoutMs: TIMEOUT }, fetchImpl), 256 * 1024)) as { id?: unknown } | { id?: unknown }[]
    const id = Array.isArray(body) ? body[0]?.id : body.id
    return typeof id === "string" && /^[0-9a-f]{40}$/i.test(id) ? id.toLowerCase() : ""
  } catch {
    return ""
  }
}

/** The owner's request to add a source. */
export interface NewSource {
  readonly kind: SourceKind
  readonly url: string
  readonly label: string
  readonly local?: boolean
}

/** The address as compared for duplicates: a repository by host, owner and name; a manifest by URL. */
export function addressKey(kind: SourceKind, url: string): string {
  if (kind === "git") {
    const location = parseGitLocation(url)
    if (location) return `git:${location.host}:${location.owner}/${location.repo}#${location.ref}`.toLowerCase()
  }
  return `${kind}:${url.trim().replace(/\/+$/, "")}`
}

/** A label for a source the owner did not name. */
export function defaultLabel(kind: SourceKind, url: string): string {
  if (kind === "git") {
    const location = parseGitLocation(url)
    if (location) return `${location.owner}/${location.repo}`
  }
  try {
    return new URL(url).host
  } catch {
    return url.trim().slice(0, 60)
  }
}

export type SourceEdit = { readonly ok: true; readonly sources: SourceConfig[]; readonly source: SourceConfig } | { readonly ok: false; readonly error: string }

/** Adds a source after checking it; nothing is read or installed here. */
export function addSource(stored: readonly SourceConfig[], input: NewSource, now: number): SourceEdit {
  const problem = checkSource(input.kind, input.url, input.local)
  if (problem) return { ok: false, error: problem }
  const all = withBuiltins(stored)
  const key = addressKey(input.kind, input.url)
  const existing = all.find((source) => !source.builtin && addressKey(source.kind, source.url) === key)
  if (existing) return { ok: false, error: `That address is already listed as "${existing.label}".` }
  const label = input.label.trim().slice(0, 80) || defaultLabel(input.kind, input.url)
  let id = `src-${now.toString(36)}`
  while (all.some((source) => source.id === id)) id = `${id}x`
  const source: SourceConfig = { id, kind: input.kind, label, url: input.url.trim(), enabled: true, builtin: false, addedAt: now, local: input.local === true }
  return { ok: true, sources: [...stored.filter((item) => !item.builtin || BUILTIN_SOURCES.some((builtin) => builtin.id === item.id)), source], source }
}

/** Renames, re-addresses, enables or disables a source. A built-in source can only be enabled or disabled. */
export function updateSource(stored: readonly SourceConfig[], id: string, patch: { readonly label?: string; readonly url?: string; readonly enabled?: boolean; readonly local?: boolean }): SourceEdit {
  const all = withBuiltins(stored)
  const current = all.find((source) => source.id === id)
  if (!current) return { ok: false, error: "That source no longer exists." }
  if (current.builtin && (patch.label !== undefined || patch.url !== undefined || patch.local !== undefined)) return { ok: false, error: `${current.label} is built in; it can only be enabled or disabled.` }
  let url = current.url
  const local = patch.local ?? current.local ?? false
  if ((patch.url !== undefined && patch.url.trim() !== current.url) || patch.local !== undefined) {
    const problem = checkSource(current.kind, patch.url ?? current.url, local)
    if (problem) return { ok: false, error: problem }
    const key = addressKey(current.kind, patch.url ?? current.url)
    const clash = all.find((source) => source.id !== id && !source.builtin && addressKey(source.kind, source.url) === key)
    if (clash) return { ok: false, error: `That address is already listed as "${clash.label}".` }
    url = (patch.url ?? current.url).trim()
  }
  const label = patch.label !== undefined ? patch.label.trim().slice(0, 80) || defaultLabel(current.kind, url) : current.label
  const next: SourceConfig = { ...current, label, url, local, enabled: patch.enabled ?? current.enabled }
  const others = stored.filter((source) => source.id !== id)
  return { ok: true, sources: [...others, next], source: next }
}

/** Removes an added source. Plugins installed from it stay installed: the source only listed them. */
export function removeSource(stored: readonly SourceConfig[], id: string): SourceEdit {
  const current = withBuiltins(stored).find((source) => source.id === id)
  if (!current) return { ok: false, error: "That source no longer exists." }
  if (current.builtin) return { ok: false, error: `${current.label} is built in; disable it instead.` }
  return { ok: true, sources: stored.filter((source) => source.id !== id), source: current }
}

/** The spec of the same repository at a commit; `""` when the spec is not a GitHub or GitLab repository. */
export function pinGitSpec(spec: string, commit: string): string {
  const location = parseGitLocation(spec)
  return location && /^[0-9a-f]{40}$/i.test(commit) ? gitSpec(location, commit.toLowerCase()) : ""
}

/** The same repository regardless of ref, for "already installed" checks. */
export function sameRepository(a: string, b: string): boolean {
  const left = parseGitLocation(a)
  const right = parseGitLocation(b)
  if (!left || !right) return a.trim() === b.trim()
  return left.host === right.host && left.owner.toLowerCase() === right.owner.toLowerCase() && left.repo.toLowerCase() === right.repo.toLowerCase()
}
