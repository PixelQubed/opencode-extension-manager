/**
 * The npm registry: search, versions, manifests and READMEs.
 *
 * The packument and README handling is adapted from meiyx7/opencode-plugin-hub (src/gui/admin.ts, MIT): the full
 * packument carries the README, very large packuments fall back to the `latest` manifest, and README text is cut at
 * a line boundary. The plugin filter follows the same source: free-text search, then keep packages whose name,
 * keywords or description say OpenCode.
 */
import type { CatalogueItem, VersionInfo } from "../types"
import { type Manifest, fromManifest } from "./compat"
import { type Fetch, SourceError, readJson, readLimitedText, request } from "./http"
import { compareVersions, isExactVersion, isPackageName, parseVersion } from "./spec"

export const NPM_REGISTRY = "https://registry.npmjs.org"
export const NPM_CDN = "https://cdn.jsdelivr.net/npm"
const SOURCE = "npm"
const README_LIMIT = 40_000
const PACKUMENT_LIMIT = 12 * 1024 * 1024
/** The scripts npm runs when a registry package is installed. */
const INSTALL_SCRIPTS = ["preinstall", "install", "postinstall"]
/** The most results npm's search returns per request. */
export const NPM_CHUNK = 250

export interface Packument {
  readonly name: string
  readonly description: string
  readonly latest: string
  readonly versions: readonly VersionInfo[]
  readonly manifests: ReadonlyMap<string, Manifest>
  readonly license: string
  readonly homepage: string
  readonly repository: string
  readonly maintainers: readonly string[]
  readonly deprecated: string
  readonly readme: string
  readonly readmeTruncated: boolean
}

const str = (value: unknown) => (typeof value === "string" ? value : "")

export function trimReadme(raw: string): { text: string; truncated: boolean } {
  if (raw.length <= README_LIMIT) return { text: raw, truncated: false }
  const head = raw.slice(0, README_LIMIT)
  const cut = head.lastIndexOf("\n")
  return { text: `${cut > README_LIMIT * 0.75 ? head.slice(0, cut) : head}\n\n…`, truncated: true }
}

export function repositoryUrl(value: unknown): string {
  const raw = typeof value === "string" ? value : str((value as Record<string, unknown> | undefined)?.url)
  return raw
    .replace(/^git\+/, "")
    .replace(/^git:\/\//, "https://")
    .replace(/^ssh:\/\/git@/, "https://")
    .replace(/^git@([^:]+):/, "https://$1/")
    .replace(/^github:/, "https://github.com/")
    .replace(/\.git$/, "")
}

function licenseText(value: unknown): string {
  if (typeof value === "string") return value
  return str((value as Record<string, unknown> | undefined)?.type)
}

const encodeName = (name: string) => (name.startsWith("@") ? `@${encodeURIComponent(name.slice(1))}` : encodeURIComponent(name))

/** Marks a package as an OpenCode plugin rather than something that merely mentions OpenCode. */
export function isOpencodePlugin(pkg: { name?: string; keywords?: readonly string[]; description?: string }): boolean {
  const name = pkg.name ?? ""
  const keywords = (pkg.keywords ?? []).map((keyword) => keyword.toLowerCase())
  if (keywords.some((keyword) => /^(dsh|deepseek-harness)$/.test(keyword)) || /^dsh-/i.test(name)) return false
  if (/opencode/i.test(name)) return true
  if (keywords.some((keyword) => keyword === "opencode" || keyword.startsWith("opencode-"))) return true
  return /\bopencode\b/i.test(pkg.description ?? "")
}

export class NpmClient {
  constructor(
    private readonly fetchImpl: Fetch = fetch,
    private registry = NPM_REGISTRY,
  ) {}

  /** OpenDock v1 omits README text. Only look up public, exact releases on the same mirror as icons. */
  async publishedReadme(name: string, version: string) {
    if (this.registry !== NPM_REGISTRY || !isPackageName(name) || !isExactVersion(version)) return trimReadme("")
    const url = `${NPM_CDN}/${name}@${encodeURIComponent(version)}/README.md`
    const response = await request("jsDelivr", url, { timeoutMs: 5_000, redirect: "error", credentials: "omit" }, this.fetchImpl)
    return trimReadme(await readLimitedText("jsDelivr", response, 512 * 1024))
  }

  /** Points later requests at another registry; changed live from the manager's own options. */
  setRegistry(registry: string): void {
    this.registry = registry.replace(/\/+$/, "")
  }

  /**
   * Free-text search, filtered to OpenCode plugins. npm's own monthly download count is used when present.
   * `from` is the offset into npm's own ranking (a chunk of up to 250 raw results); `raw` and `available` say how
   * many objects this chunk held and how many npm matched, so a caller can tell when the ranking is exhausted.
   */
  async search(query: string, limit = 50, from = 0): Promise<{ total: number; items: CatalogueItem[]; raw: number; available: number }> {
    const text = [query.trim(), "opencode"].filter(Boolean).join(" ")
    const response = await request(SOURCE, `${this.registry}/-/v1/search?size=${NPM_CHUNK}&from=${Math.max(0, Math.floor(from))}&text=${encodeURIComponent(text)}`, { timeoutMs: 12_000 }, this.fetchImpl)
    const body = (await readJson(SOURCE, response)) as { objects?: unknown[]; total?: unknown }
    const items: CatalogueItem[] = []
    for (const raw of body.objects ?? []) {
      const object = raw as Record<string, unknown>
      const pkg = (object.package ?? {}) as Record<string, unknown>
      const name = str(pkg.name)
      const keywords = Array.isArray(pkg.keywords) ? pkg.keywords.map(str) : []
      if (!name || !isOpencodePlugin({ name, keywords, description: str(pkg.description) })) continue
      const downloads = (object.downloads ?? {}) as Record<string, unknown>
      const monthly = typeof downloads.monthly === "number" ? downloads.monthly : undefined
      items.push({
        name,
        title: name,
        description: str(pkg.description),
        category: "",
        categoryLabel: "",
        downloadsMonth: monthly,
        health: "unknown",
        generation: "unknown",
        version: str(pkg.version) || undefined,
        published: str(pkg.date) || undefined,
        page: `https://www.npmjs.com/package/${name}`,
        source: "npm",
      })
    }
    const available = typeof body.total === "number" && Number.isFinite(body.total) ? body.total : 0
    return { total: items.length, items: items.slice(0, limit), raw: (body.objects ?? []).length, available }
  }

  async packument(name: string, opencodeVersion: string): Promise<Packument> {
    const response = await request(SOURCE, `${this.registry}/${encodeName(name)}`, { timeoutMs: 20_000, headers: { accept: "application/json" } }, this.fetchImpl)
    const text = await response.text()
    let doc: Record<string, unknown>
    if (text.length > PACKUMENT_LIMIT) {
      // A huge packument: read the latest manifest only.
      const latest = await request(SOURCE, `${this.registry}/${encodeName(name)}/latest`, { timeoutMs: 10_000 }, this.fetchImpl)
      const manifest = (await readJson(SOURCE, latest)) as Record<string, unknown>
      const version = str(manifest.version)
      doc = { ...manifest, "dist-tags": { latest: version }, versions: { [version]: manifest }, time: {} }
    } else {
      try {
        doc = JSON.parse(text) as Record<string, unknown>
      } catch {
        throw new SourceError(SOURCE, "invalid", `${SOURCE} sent package data for ${name} that is not valid JSON.`)
      }
    }
    const versionsRaw = (doc.versions ?? {}) as Record<string, Record<string, unknown>>
    const time = (doc.time ?? {}) as Record<string, string>
    const keys = Object.keys(versionsRaw).filter((version) => parseVersion(version))
    if (keys.length === 0) throw new SourceError(SOURCE, "not-found", `${name} has no published versions on npm.`)
    const tags = (doc["dist-tags"] ?? {}) as Record<string, string>
    const sorted = keys.sort((a, b) => compareVersions(b, a))
    const latest = tags.latest && versionsRaw[tags.latest] ? tags.latest : sorted[0]!
    const manifests = new Map<string, Manifest>()
    const versions: VersionInfo[] = sorted.map((version) => {
      const manifest = versionsRaw[version]! as Manifest & { deprecated?: unknown }
      manifests.set(version, manifest)
      return {
        version,
        published: time[version] ?? "",
        deprecated: str(manifest.deprecated),
        compatibility: fromManifest(manifest, opencodeVersion),
      }
    })
    const head = (versionsRaw[latest] ?? {}) as Record<string, unknown>
    const readme = trimReadme(str(doc.readme) || str(head.readme))
    return {
      name,
      description: str(head.description) || str(doc.description),
      latest,
      versions,
      manifests,
      license: licenseText(head.license ?? doc.license),
      homepage: str(head.homepage) || str(doc.homepage),
      repository: repositoryUrl(head.repository ?? doc.repository),
      maintainers: (Array.isArray(doc.maintainers) ? doc.maintainers : [])
        .map((person) => str((person as Record<string, unknown>).name) || str((person as Record<string, unknown>).username))
        .filter(Boolean),
      deprecated: str(head.deprecated),
      readme: readme.text,
      readmeTruncated: readme.truncated,
    }
  }

  /** The manifest the `latest` dist-tag names: small, and enough for a version and a compatibility verdict. */
  async latestManifest(name: string): Promise<Manifest & { version: string }> {
    const response = await request(SOURCE, `${this.registry}/${encodeName(name)}/latest`, { timeoutMs: 8_000 }, this.fetchImpl)
    const body = (await readJson(SOURCE, response)) as Record<string, unknown>
    const version = str(body.version)
    if (!version) throw new SourceError(SOURCE, "invalid", `${SOURCE} gave no latest version for ${name}.`)
    return {
      version,
      dependencies: body.dependencies as Record<string, string> | undefined,
      peerDependencies: body.peerDependencies as Record<string, string> | undefined,
      devDependencies: body.devDependencies as Record<string, string> | undefined,
      exports: body.exports,
      engines: body.engines as Record<string, string> | undefined,
    }
  }

  /**
   * The icon a published version declares: `opencode.icon`, else the top-level `icon` field, as a path inside the
   * package. Returns the exact version too, so the file is read from that version and nothing else.
   */
  async declaredIcon(name: string, version = ""): Promise<{ version: string; path: string }> {
    const tag = version ? encodeURIComponent(version) : "latest"
    const response = await request(SOURCE, `${this.registry}/${encodeName(name)}/${tag}`, { timeoutMs: 8_000 }, this.fetchImpl)
    const body = (await readJson(SOURCE, response)) as Record<string, unknown>
    const opencode = (body.opencode ?? {}) as Record<string, unknown>
    return { version: str(body.version), path: str(opencode.icon) || str(body.icon) }
  }

  /** What the latest version says about its own safety: a deprecation message and the scripts npm runs on install. */
  async safety(name: string): Promise<{ version: string; deprecated: string; installScripts: string[]; description: string; repository: string }> {
    const response = await request(SOURCE, `${this.registry}/${encodeName(name)}/latest`, { timeoutMs: 8_000 }, this.fetchImpl)
    const body = (await readJson(SOURCE, response)) as Record<string, unknown>
    const scripts = (body.scripts && typeof body.scripts === "object" ? body.scripts : {}) as Record<string, unknown>
    return {
      version: str(body.version),
      deprecated: str(body.deprecated),
      installScripts: INSTALL_SCRIPTS.filter((script) => typeof scripts[script] === "string" && (scripts[script] as string).trim() !== ""),
      description: str(body.description),
      repository: repositoryUrl(body.repository),
    }
  }

  /** The `latest` dist-tag only, for update checks. */
  async latest(name: string): Promise<string> {
    return (await this.latestManifest(name)).version
  }
}
