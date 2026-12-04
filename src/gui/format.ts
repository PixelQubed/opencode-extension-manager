/**
 * Pure presentation helpers for the window: no Solid, no host, so they are unit-tested directly.
 */
import type { Compatibility, InstalledEntry, Mutation, PackageDetail, VersionInfo } from "../types"
import { parseVersion } from "../core/spec"

export type Translate = (key: string, params?: Record<string, string | number | boolean>) => string

/** "now", "5 min ago", "yesterday"… in the interface language. */
export function relativeTime(at: number, now: number, locale: string): string {
  const seconds = Math.round((at - now) / 1000)
  const format = new Intl.RelativeTimeFormat(locale, { numeric: "auto", style: "short" })
  const abs = Math.abs(seconds)
  if (abs < 45) return format.format(0, "second")
  if (abs < 45 * 60) return format.format(Math.round(seconds / 60), "minute")
  if (abs < 22 * 3600) return format.format(Math.round(seconds / 3600), "hour")
  return format.format(Math.round(seconds / 86400), "day")
}

export function compactNumber(value: number, locale: string): string {
  return new Intl.NumberFormat(locale, { notation: "compact", maximumFractionDigits: 1 }).format(value)
}

export function shortDate(iso: string, locale: string): string {
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? "" : new Intl.DateTimeFormat(locale, { dateStyle: "medium" }).format(date)
}

/** The plugin is turned off by a directive, whether or not the server could be asked. */
export const isDisabled = (entry: InstalledEntry) => entry.status === "disabled" || entry.rule.trim().startsWith("-")

/** The version a pin action would freeze: the one the server reports running. */
export function pinTarget(entry: InstalledEntry): string {
  if (entry.kind !== "npm" || entry.pin === "exact") return ""
  return parseVersion(entry.runtimeVersion) ? entry.runtimeVersion : ""
}

export function verdictText(t: Translate, compatibility: Compatibility, opencodeVersion: string): string {
  return t(`verdict.${compatibility.verdict}`, { version: opencodeVersion, range: compatibility.sdkRange ?? "" })
}

/** The warnings an install confirmation must show before anything is downloaded. */
export function installWarnings(t: Translate, version: VersionInfo | undefined, opencodeVersion: string): string[] {
  if (!version) return []
  const out: string[] = []
  const verdict = version.compatibility.verdict
  if (verdict === "range") out.push(t("install.warning.range", { verdict: verdictText(t, version.compatibility, opencodeVersion) }))
  if (verdict === "incompatible") out.push(t("install.warning.incompatible"))
  if (verdict === "unknown") out.push(t("install.warning.unknown"))
  if (version.deprecated) out.push(t("install.warning.deprecated", { reason: version.deprecated }))
  return out
}

/**
 * The version a details dialog selects first: the configured exact pin, else the latest release that is not
 * deprecated, else the newest of all.
 */
export function defaultVersion(detail: PackageDetail, configured: string): string {
  if (configured && detail.versions.some((version) => version.version === configured)) return configured
  const latest = detail.versions.find((version) => version.version === detail.latest && !version.deprecated)
  if (latest) return latest.version
  const stable = detail.versions.find((version) => !version.deprecated && !version.version.includes("-"))
  return stable?.version ?? detail.versions[0]?.version ?? ""
}

export function stagesLine(t: Translate, result: Mutation): string {
  return t("result.details", {
    command: t(`stage.${result.stages.command}`),
    config: t(`stage.${result.stages.config}`),
    runtime: t(`stage.${result.stages.runtime}`),
  })
}

/** The config file's name only, for sentences; the full path stays in tooltips. */
export const fileName = (path: string) => path.split(/[\\/]/).pop() ?? path
