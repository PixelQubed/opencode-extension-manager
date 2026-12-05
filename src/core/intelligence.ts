/** Deterministic evidence-based assessments. Inferences are deliberately labelled and never treated as proof. */
import { safeRange } from "./spec"
export { safeRange } from "./spec"
import { sameRepository } from "./sources"
import type { InstalledEntry } from "../types"

type Obj = Record<string, unknown>
const object = (value: unknown): Obj => value && typeof value === "object" && !Array.isArray(value) ? value as Obj : {}
const text = (value: unknown): string => typeof value === "string" ? value.slice(0, 800) : ""
const declarations = (value: unknown): Record<string, string> => Object.fromEntries(Object.entries(object(value)).filter(([, v]) => typeof v === "string").map(([k,v]) => [k, text(v)]))

export interface Finding { readonly section: string; readonly status: string; readonly evidence: string; readonly source: string }
export interface Alternative { readonly name: string; readonly score: number; readonly evidence: readonly string[] }
export interface IntelligenceReport { readonly name: string; readonly version: string; readonly opencode: string; readonly asOf: string; readonly findings: readonly Finding[]; readonly alternatives: readonly Alternative[]; readonly limitations: readonly string[] }
export interface Candidate { readonly name: string; readonly description: string; readonly manifest?: Obj; readonly published?: string; readonly deprecated?: string; readonly archived?: boolean }
export interface Subject { readonly name: string; readonly version: string; readonly description: string; readonly manifest?: Obj; readonly published?: string; readonly deprecated?: string; readonly archived?: boolean; readonly repository?: string }

const groups: readonly [string, RegExp][] = [
  ["token and usage", /\b(token|tokens|usage|quota|budget|credit)\b/i],
  ["session search", /\b(search|finder|history|session)\b/i],
  ["notifications", /\b(notif(?:y|ier|ication|ications)|alerts?)\b/i],
  ["context management", /\b(context|compact(?:ion)?|prun(?:e|ing)|memory)\b/i],
  ["git status", /\b(git|repository|branch|commit)\b/i],
  ["model providers", /\b(provider|model|models|gateway)\b/i],
  ["planning and review", /\b(plan|planning|review|annotation)\b/i],
  ["mcp integration", /\b(mcp|integration|server)\b/i],
]
const capabilities = (name: string, description: string): string[] => {
  const words = `${name.replace(/[-_/@.]/g, " ")} ${description}`
  return groups.filter(([, pattern]) => pattern.test(words)).map(([label]) => label)
}
const featureTerms = (description: string): string[] => {
  const ignored = new Set(["plugin", "opencode", "provides", "providing", "support", "supports", "using", "your", "with", "from", "that", "this", "into", "allows", "through"])
  return [...new Set((description.toLowerCase().match(/[a-z][a-z0-9]{3,}/g) || []).filter((word) => !ignored.has(word)))].sort().slice(0, 40)
}
const exportNames = (manifest: Obj): string[] => Object.keys(object(manifest.exports))
const hasExport = (m: Obj, names: string[]) => names.some((name) => exportNames(m).includes(name))

const ageDays = (date: string | undefined, now: number): number | undefined => {
  if (!date) return undefined
  const timestamp = Date.parse(date)
  return Number.isFinite(timestamp) && timestamp <= now ? Math.floor((now - timestamp) / 86400000) : undefined
}

export function assess(subject: Subject, opencode: string, installed: readonly InstalledEntry[], installedDescriptions: Readonly<Record<string,string>>, now: number): Finding[] {
  const m = object(subject.manifest), peers = declarations(m.peerDependencies), deps = declarations(m.dependencies), dev = declarations(m.devDependencies), engines = declarations(m.engines)
  const result: Finding[] = []
  const add = (section: string, status: string, evidence: string, source: string) => result.push({ section, status, evidence, source })
  const requirements = [["engines.opencode", engines.opencode], ["peer @opencode/plugin", peers["@opencode/plugin"]]].filter(([, value]) => Boolean(value)) as [string, string][]
  const sdk = peers["@opencode/plugin"] || deps["@opencode/plugin"] || dev["@opencode/plugin"] || ""
  const old = Boolean(peers["@opencode-ai/plugin"] || deps["@opencode-ai/plugin"] || dev["@opencode-ai/plugin"])
  const results = requirements.map(([source, range]) => ({ source, range, match: opencode ? safeRange(opencode, range) : undefined }))
  const match = results.some((item) => item.match === false) ? false : results.length && results.every((item) => item.match === true) ? true : undefined
  const generation = sdk && old ? "V1 and V2 SDKs referenced" : sdk ? "V2 SDK referenced" : old ? "V1 SDK referenced" : "API generation unknown"
  const requirementEvidence = results.length ? results.map((item) => `${item.source}: ${item.range} (${item.match === undefined ? "not evaluated" : item.match ? "admits installed version" : "excludes installed version"})`).join("; ") : "no host version requirement declared"
  add("Declared compatibility", match === false ? "Declared range excludes installed version" : match === true ? "Declared ranges include installed version" : old && !sdk ? "V1 API declared; V2 not established" : "Unknown", `OpenCode ${opencode || "version unknown"}; ${generation}; ${requirementEvidence}. A declaration is not runtime verification.`, "package.json engines.opencode / peerDependencies")
  const required = Object.entries(peers).slice(0, 30).map(([key,value])=>`${key}: ${value}`).join(", ")
  const runtimeDependencies = Object.entries(deps).slice(0, 30).map(([key,value])=>`${key}: ${value}`).join(", ")
  add("API and dependencies", sdk || old || required || runtimeDependencies || engines.node ? "Declared" : "Unknown", `V2 SDK: ${sdk || "not declared"}; V1 SDK: ${old ? "referenced" : "not declared"}; Node engine: ${engines.node || "not declared"}; peer requirements: ${required || "none declared"}; runtime dependencies: ${runtimeDependencies || "none declared"}. Lists are limited to 30 entries each. Dependency availability and Node compatibility were not checked; development dependency ranges are build inputs.`, "package.json engines, dependencies, devDependencies and peerDependencies")
  const fields = exportNames(m)
  add("Desktop", hasExport(m, ["./gui-experimental"]) ? "Desktop entry declared" : "Unknown", `Exports: ${fields.join(", ") || "none declared"}. Absence of an export is not proof of incompatibility.`, "package.json exports")
  add("Terminal", hasExport(m, ["./tui", "./terminal"]) ? "Terminal entry declared" : "Unknown", `Terminal export ${hasExport(m, ["./tui", "./terminal"]) ? "present" : "not established"}.`, "package.json exports")
  add("Server", typeof m.main === "string" || hasExport(m, [".", "./server"]) ? "Possible server entry declared" : "Unknown", "An entry point alone does not prove successful server loading.", "package.json exports / main")
  const matches = installed.filter((entry) => entry.name.toLowerCase() === subject.name.toLowerCase() || entry.kind === "git" && sameRepository(entry.spec, subject.name))
  if (!matches.length) add("Observed runtime", "Not observed", "No configured matching entry was available in the selected scope.", "OpenCode /api/plugin and configuration")
  for (const entry of matches) {
    const isMismatch = entry.status === "failed" && /(?:incompatib(?:le|ility)|unsupported).{0,80}(?:opencode|plugin api|sdk|version)|(?:opencode|plugin api|sdk).{0,80}(?:incompatib(?:le|ility)|unsupported)/i.test(entry.error)
    const different = Boolean(subject.version && entry.runtimeVersion && entry.runtimeVersion !== "local" && entry.runtimeVersion !== subject.version)
    add("Observed runtime", different ? "Different version observed" : entry.status === "active" ? "Loaded" : isMismatch ? "Reported runtime incompatibility" : entry.status === "failed" ? "Load failed; cause unclassified" : entry.status, `Configured ${entry.spec}; runtime version ${entry.runtimeVersion || "not reported"}; reported features ${entry.features.join(", ") || "none"}${entry.error ? `; server error: ${entry.error.slice(0,500)}` : ""}. Loading alone does not establish every feature works.`, "OpenCode /api/plugin")
    if (entry.id) {
      const duplicates = installed.filter((other) => other.key !== entry.key && other.id && other.id === entry.id)
      if (duplicates.length) add("Potential conflict", "Duplicate plugin identifier", `ID ${entry.id} also appears for ${duplicates.map((x) => x.spec).join(", ")}; the host may select or shadow one. Runtime behaviour is not established.`, "Configured entries and reported or remembered runtime IDs")
    }
  }
  const subjectGroups = capabilities(subject.name, subject.description)
  for (const other of installed) {
    if (matches.some((entry) => entry.key === other.key)) continue
    const shared = capabilities(other.name, installedDescriptions[other.key] || "").filter((x) => subjectGroups.includes(x))
    if (shared.length) add("Potential overlap", "Review suggested", `${other.name}: shared description terms for ${shared.join(", ")}. Similar functionality alone does not establish a conflict.`, "Package name and description heuristics")
  }
  const age = ageDays(subject.published, now)
  add("Maintenance", subject.archived === true ? "Archived" : subject.deprecated ? "Deprecated" : age !== undefined && age > 365 ? "Potentially inactive" : age !== undefined ? "Recent published release" : "Unknown", `${subject.archived === undefined ? "Archive status unknown" : subject.archived ? "Repository reports archived" : "Repository reports not archived"}; ${subject.deprecated ? `npm deprecation: ${subject.deprecated.slice(0,300)}; ` : ""}latest published release: ${subject.published || "unknown"}${age === undefined ? "" : ` (${age} days ago)`}. Age does not establish abandonment.`, "npm publish time and repository API")
  return result
}

export function rankAlternatives(subject: Subject, candidates: readonly Candidate[], opencode: string, now: number): Alternative[] {
  const wanted = capabilities(subject.name, subject.description)
  if (!wanted.length) return []
  const subjectExports = exportNames(object(subject.manifest))
  const subjectTerms = featureTerms(subject.description)
  return candidates.filter((c) => c.name.toLowerCase() !== subject.name.toLowerCase() && c.archived !== true && !c.deprecated).map((candidate) => {
    const shared = capabilities(candidate.name, candidate.description).filter((x) => wanted.includes(x))
    if (!shared.length) return undefined
    const m=object(candidate.manifest), peers=declarations(m.peerDependencies), engines=declarations(m.engines)
    const ranges=[engines.opencode, peers["@opencode/plugin"]].filter(Boolean) as string[]
    const range=ranges.join("; ")
    const results=ranges.map((item) => opencode ? safeRange(opencode,item) : undefined)
    const fit=results.some((item) => item === false) ? false : results.length && results.every((item) => item === true) ? true : undefined
    const compatibility = fit === true ? 25 : fit === false ? 0 : 8
    const days=ageDays(candidate.published,now)
    const maintenance = candidate.archived === true || candidate.deprecated ? 0 : days === undefined ? 5 : days <= 365 ? 20 : 8
    const similarity=Math.round(40 * shared.length / wanted.length)
    const surface = ["./gui-experimental", "./tui", "./terminal", "./server"].filter((x) => subjectExports.includes(x))
    const covered=surface.filter((x) => exportNames(m).includes(x))
    const terms = featureTerms(candidate.description)
    const sharedTerms = subjectTerms.filter((term) => terms.includes(term))
    const featureCoverage = subjectTerms.length ? Math.round(10 * sharedTerms.length / subjectTerms.length) : 0
    const interfaceCoverage = surface.length ? Math.round(5 * covered.length / surface.length) : 0
    const coverage = featureCoverage + interfaceCoverage
    return { name:candidate.name, score:similarity+compatibility+maintenance+coverage, evidence:[`Shared description categories: ${shared.join(", ")} (${similarity}/40).`, `Declared version range: ${range || "unknown"} (${compatibility}/25).`, `Archive ${candidate.archived === undefined ? "unknown" : candidate.archived ? "yes" : "no"}; deprecation ${candidate.deprecated ? "yes" : candidate.manifest ? "not reported" : "unknown"}; latest release ${candidate.published || "unknown"} (${maintenance}/20).`, `Shared feature-description terms: ${sharedTerms.join(", ") || "none established"} (${featureCoverage}/10); matching declared interface exports: ${covered.join(", ") || "none established"} (${interfaceCoverage}/5).`] }
  }).filter((x): x is NonNullable<typeof x> => Boolean(x)).sort((a,b) => b.score-a.score || a.name.localeCompare(b.name)).slice(0,5)
}
