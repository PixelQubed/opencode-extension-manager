import type { InstalledEntry } from "../types"
import type { StatusFilter } from "./browse"

type SearchableEntry = Pick<InstalledEntry, "name" | "id" | "spec" | "configured" | "runtimeVersion" | "status">

/**
 * The installed list as filtered and ordered. Status filters are what a plugin is (active, disabled, failed);
 * loading, not yet reported and unknown are passing states, shown under All only.
 */
export function filterInstalled<T extends SearchableEntry>(entries: readonly T[], query: string, status: StatusFilter, order: "configured" | "name", locale: string): T[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const found = entries.filter((entry) => {
    if (status !== "all" && entry.status !== status) return false
    const text = [entry.name, entry.id, entry.spec, entry.configured, entry.runtimeVersion].join(" ").toLowerCase()
    return words.every((word) => text.includes(word))
  })
  return order === "name" ? found.sort((a, b) => a.name.localeCompare(b.name, locale)) : found
}

export const INSTALLED_FILTERS = ["all", "hide", "only"] as const
export type InstalledFilter = (typeof INSTALLED_FILTERS)[number]

/** Discover results as filtered by what is already configured: everything, only what is not, or only what is. */
export function filterCatalogue<T>(items: readonly T[], mode: InstalledFilter, installed: (item: T) => boolean): readonly T[] {
  if (mode === "all") return items
  return items.filter((item) => installed(item) === (mode === "only"))
}

/** Resolve a saved source after a source has been removed or disabled. */
export function preferredSource(saved: string, enabled: readonly { id: string }[]): string {
  if ((saved === "all" && enabled.length > 1) || enabled.some((source) => source.id === saved)) return saved
  return enabled.find((source) => source.id === "opendock")?.id ?? enabled[0]?.id ?? ""
}
