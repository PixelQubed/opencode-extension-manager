import { fromCatalogue } from "../core/compat"
import type { Fetch } from "../core/http"
import { OpenDockClient } from "../core/opendock"
import { isPackageName, parseSpec } from "../core/spec"
import type { RuntimePlugin } from "../main/runtime"

export interface Entry {
  title: string
  status: string
  subtitle: string
  description: string
}

export function clean(value: string) {
  return Bun.stripANSI(value).replace(/[\p{Cc}\p{Bidi_Control}]/gu, " ").trim()
}

export function fit(value: string, cells: number) {
  const label = clean(value)
  if (cells <= 0) return ""
  if (Bun.stringWidth(label) <= cells) return label
  let result = ""
  for (const { segment } of new Intl.Segmenter().segment(label)) {
    if (Bun.stringWidth(result + segment) >= cells) break
    result += segment
  }
  return result + "…"
}

// The server reports available parts, not whether this particular TUI loaded them.
// Keep local paths, arbitrary targets, options and raw failure text out of the UI.
export function installed(plugins: readonly (Omit<RuntimePlugin, "id"> & { id?: string })[]): Entry[] {
  return plugins.filter(p => p.source.type !== "builtin").map(({ source, state, features, id }) => {
    const spec = source.type === "package" ? parseSpec(source.target) : undefined
    const name = spec?.kind === "npm" && isPackageName(spec.name) ? spec.name : undefined
    const origin = source.type === "local" ? "Local" : source.type === "sdk" ? "SDK" : name ?? "Package"
    const version = source.type === "package" && source.version ? "  " + clean(source.version) : ""
    const parts = [features.server && "Server", features.tui && "TUI", features.gui && "Desktop", features.rpc && "RPC"].filter(Boolean)
    const status = state.status === "failed" ? "Failed" : features.server ? "Active" : "Listed"
    const updates = source.type === "package" && (source.updating ? "Updating" : source.outdated ? "Update Available" : "")
    return {
      title: clean(id || name || origin), status,
      subtitle: origin + version + (updates ? "  ·  " + updates : ""),
      description: "Available parts  ·  " + (parts.join("  ·  ") || "Unknown") +
        (status === "Failed" ? "\n\nCheck Native Plugins for failure details." : ""),
    }
  }).sort((a, b) => a.title.localeCompare(b.title))
}

export async function discover(version: string, signal: AbortSignal, request: Fetch): Promise<Entry[]> {
  const client = new OpenDockClient((url, init) => request(url, {
    ...init, signal: init?.signal ? AbortSignal.any([signal, init.signal]) : signal,
  }))
  const { plugins } = await client.catalogue()
  return plugins.map(({ item, archived, deprecated }) => {
    const compatibility = fromCatalogue(item.generation, item.desktop, version)
    const generation = compatibility.verdict === "compatible" ? "V2" : compatibility.verdict === "incompatible" ? "V1 Only" : "Unknown"
    return {
      title: clean(item.title), subtitle: item.name + (item.version ? "  " + clean(item.version) : ""),
      status: archived ? "Archived" : deprecated ? "Deprecated" : generation,
      description: [clean(item.categoryLabel), clean(item.description)].filter(Boolean).join("\n\n"),
    }
  })
}

export function filterEntries(rows: Entry[], query: string) {
  const words = query.toLowerCase().trim().split(/\s+/)
  if (!words[0]) return rows
  return rows.filter(row => {
    const terms = [row.title, row.subtitle, row.status, row.description].join(" ").toLowerCase()
    return words.every(word => terms.includes(word))
  })
}
