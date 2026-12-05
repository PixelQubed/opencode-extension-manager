/**
 * The manager's own options, as its package.json declares them under `opencode.options`. Anything missing or out
 * of range falls back to the declared default, so a bad edit never stops the manager.
 */
export interface SelfSettings {
  readonly registry: string
  readonly catalogueHours: number
  readonly icons: boolean
  readonly idleUpdates: boolean
}

export const SELF_DEFAULTS: SelfSettings = { registry: "https://registry.npmjs.org", catalogueHours: 6, icons: true, idleUpdates: true }

export function readSelfSettings(options: Readonly<Record<string, unknown>> | undefined): SelfSettings {
  const value = options ?? {}
  const registry = typeof value.registry === "string" && /^https:\/\/[^\s/@]+(?:\/\S*)?$/i.test(value.registry.trim()) ? value.registry.trim().replace(/\/+$/, "") : SELF_DEFAULTS.registry
  const hours = typeof value.catalogueHours === "number" && Number.isInteger(value.catalogueHours) && value.catalogueHours >= 1 && value.catalogueHours <= 72 ? value.catalogueHours : SELF_DEFAULTS.catalogueHours
  return {
    registry,
    catalogueHours: hours,
    icons: typeof value.icons === "boolean" ? value.icons : SELF_DEFAULTS.icons,
    idleUpdates: typeof value.idleUpdates === "boolean" ? value.idleUpdates : SELF_DEFAULTS.idleUpdates,
  }
}
