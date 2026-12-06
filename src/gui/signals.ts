/** What a list row says about a plugin's safety and upkeep, decided here so it can be tested without the UI. */
import type { PluginSignals } from "../types"

/** A plugin whose newest version is older than this is called out as not updated. */
export const STALE_DAYS = 365
const DAY = 86_400_000

export type SignalId = "deprecated" | "archived" | "scripts" | "stale"
export interface SignalTag {
  readonly id: SignalId
  readonly tone: "danger" | "warn"
}

/** Whole days since `published` (an ISO date), or undefined when it is missing or not a date. */
export function ageDays(published: string | undefined, now: number): number | undefined {
  if (!published) return undefined
  const at = Date.parse(published)
  return Number.isNaN(at) ? undefined : Math.max(0, Math.floor((now - at) / DAY))
}

/** The tags a row shows, most serious first. Unknown is never shown as a problem. */
export function signalTags(signals: PluginSignals | undefined, now: number): SignalTag[] {
  if (!signals) return []
  const tags: SignalTag[] = []
  if (signals.deprecated) tags.push({ id: "deprecated", tone: "danger" })
  if (signals.archived) tags.push({ id: "archived", tone: "warn" })
  if (signals.installScripts.length > 0) tags.push({ id: "scripts", tone: "warn" })
  const age = ageDays(signals.published, now)
  if (age !== undefined && age > STALE_DAYS) tags.push({ id: "stale", tone: "warn" })
  return tags
}

/** "3 weeks ago", "14 months ago", "2 years ago": a publication date in the interface language, in coarse units. */
export function agoCoarse(published: string | undefined, now: number, locale: string): string {
  const days = ageDays(published, now)
  if (days === undefined) return ""
  const format = new Intl.RelativeTimeFormat(locale, { numeric: "auto" })
  if (days < 1) return format.format(0, "day")
  if (days < 14) return format.format(-days, "day")
  if (days < 60) return format.format(-Math.round(days / 7), "week")
  if (days < 540) return format.format(-Math.round(days / 30), "month")
  return format.format(-Math.round(days / 365), "year")
}
