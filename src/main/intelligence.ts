import { assess, rankAlternatives, type Candidate, type IntelligenceReport, type Subject } from "../core/intelligence"
import { isPackageName } from "../core/spec"
import { parseGitLocation, rawUrl, pageOf } from "../core/sources"
import { readLimitedJson, request, type Fetch } from "../core/http"
import type { NpmClient, Packument } from "../core/npm"
import type { Manager } from "./manager"
import { onDisk } from "./packages"

/** Archive state is authoritative only when a recognised public host returns an explicit boolean. */
export async function archiveStatus(repository: string, fetchImpl: Fetch): Promise<boolean | undefined> {
  let url: URL
  try { url = new URL(repository) } catch { return undefined }
  if (url.protocol !== "https:" || url.username || url.password || url.port || url.search || url.hash) return undefined
  const parts = url.pathname.split("/").filter(Boolean)
  if (parts.some((part) => !/^[A-Za-z0-9_.-]+$/.test(part) || part === "." || part === "..")) return undefined
  const host = url.hostname.toLowerCase()
  const endpoint = host === "github.com" && parts.length === 2
    ? `https://api.github.com/repos/${parts[0]}/${parts[1]!.replace(/\.git$/, "")}`
    : host === "gitlab.com" && parts.length >= 2
      ? `https://gitlab.com/api/v4/projects/${encodeURIComponent(parts.join("/").replace(/\.git$/, ""))}`
      : ""
  if (!endpoint) return undefined
  try {
    const response = await request("Repository", endpoint, { timeoutMs: 8000, headers: { accept: "application/json", "user-agent": "opencode-extension-manager" } }, fetchImpl)
    const body = await readLimitedJson("Repository", response, 256 * 1024) as { archived?: unknown }
    return typeof body.archived === "boolean" ? body.archived : undefined
  } catch { return undefined }
}

export class Intelligence {
  constructor(private readonly npm: NpmClient, private readonly manager: Manager, private readonly fetchImpl: Fetch, private readonly now: () => number = Date.now) {}

  async report(input: { name: string; version?: string; key?: string; scope?: string }): Promise<IntelligenceReport> {
    const state = await this.manager.state(input.scope ?? "")
    const entry = input.key ? state.entries.find((item) => item.key === input.key) : state.entries.find((item) => item.kind === "npm" && item.name.toLowerCase() === input.name.toLowerCase())
    const name = entry?.name ?? input.name
    const found = entry ? await onDisk(entry.spec, entry.file) : undefined
    const limitations: string[] = []
    let pack: Packument | undefined
    if (isPackageName(name) && (!entry || entry.kind === "npm")) {
      try { pack = await this.npm.packument(name, state.opencodeVersion) } catch (error) { limitations.push(`npm metadata unavailable: ${error instanceof Error ? error.message : String(error)}`) }
    }
    const location = parseGitLocation(entry?.kind === "git" ? entry.spec : name)
    let gitManifest: Record<string, unknown> | undefined
    if (location) {
      try {
        const response = await request("Git repository", rawUrl(location, "package.json"), { timeoutMs: 10000, headers: { accept: "application/json" } }, this.fetchImpl)
        const result = await readLimitedJson("Git repository", response, 1024 * 1024)
        if (result && typeof result === "object" && !Array.isArray(result)) gitManifest = result as Record<string, unknown>
      } catch (error) { limitations.push(`Git package metadata unavailable: ${error instanceof Error ? error.message : String(error)}`) }
    }
    const version = input.version || (entry?.runtimeVersion && entry.runtimeVersion !== "local" ? entry.runtimeVersion : "") || entry?.installedVersion || pack?.latest || (typeof gitManifest?.version === "string" ? gitManifest.version : "")
    const registryManifest = pack?.manifests.get(version)
    const manifest = registryManifest as Record<string, unknown> | undefined ?? gitManifest ?? (found?.version === version || entry?.kind === "local" ? found?.manifest : undefined)
    if (!manifest) limitations.push("No manifest for this exact version was available; undeclared interfaces and requirements remain unknown.")
    const latest = pack?.versions.find((item) => item.version === pack?.latest)
    const repo = pack?.repository || (location ? pageOf(location) : typeof found?.manifest?.repository === "string" ? found.manifest.repository : "")
    const archived = repo ? await archiveStatus(repo, this.fetchImpl) : undefined
    const subject: Subject = {
      name, version, manifest, description: pack?.description || (typeof manifest?.description === "string" ? manifest.description : ""),
      published: latest?.published, deprecated: latest?.deprecated || pack?.deprecated, repository: repo, archived,
    }
    const descriptions: Record<string,string> = {}
    await Promise.all(state.entries.filter((other) => other.key !== entry?.key).map(async (other) => {
      const data = await onDisk(other.spec, other.file)
      if (typeof data.manifest?.description === "string") descriptions[other.key] = data.manifest.description
    }))
    let candidates: Candidate[] = []
    if (pack && subject.description) {
      try {
        const query = name.replace(/^@[^/]+\//, "").replace(/(^opencode-|-opencode$)/gi, "").replace(/[-_]+/g, " ")
        const search = await this.npm.search(query, 12)
        const list = search.items.filter((item) => item.name.toLowerCase() !== name.toLowerCase()).slice(0, 8)
        candidates = await Promise.all(list.map(async (item): Promise<Candidate> => {
          try {
            const candidate = await this.npm.packument(item.name, state.opencodeVersion)
            const release = candidate.versions.find((v) => v.version === candidate.latest)
            const archive = candidate.repository ? await archiveStatus(candidate.repository, this.fetchImpl) : undefined
            return { name: item.name, description: candidate.description || item.description, manifest: candidate.manifests.get(candidate.latest) as Record<string, unknown> | undefined, published: release?.published, deprecated: candidate.deprecated || release?.deprecated, archived: archive }
          } catch { return { name: item.name, description: item.description, published: item.published } }
        }))
      } catch (error) { limitations.push(`Alternative search unavailable: ${error instanceof Error ? error.message : String(error)}`) }
    }
    limitations.push("Alternatives are lexical suggestions, not verified replacements. Scores use only available declarations and dates; unknown evidence is not a passing runtime test.")
    const asOf = this.now()
    return { name, version, opencode: state.opencodeVersion, asOf: new Date(asOf).toISOString(), findings: assess(subject, state.opencodeVersion, state.entries, descriptions, asOf), alternatives: rankAlternatives(subject, candidates, state.opencodeVersion, asOf), limitations }
  }
}
