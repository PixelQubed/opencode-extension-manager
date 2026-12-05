/**
 * Compatibility of a plugin with the running OpenCode, from what its manifest declares and what OpenDock reports.
 *
 * V2 plugins build on `@opencode/plugin`; V1 plugins on `@opencode-ai/plugin`. A Desktop GUI is a
 * `./gui-experimental` export. A declared `@opencode/plugin` range that excludes the running version is reported,
 * never silently accepted.
 */
import type { Compatibility, Generation } from "../types"
import { safeRange } from "./spec"

const V2_SDK = "@opencode/plugin"
const V1_SDK = "@opencode-ai/plugin"

export interface Manifest {
  readonly dependencies?: Record<string, string>
  readonly peerDependencies?: Record<string, string>
  readonly devDependencies?: Record<string, string>
  readonly exports?: unknown
  readonly engines?: Record<string, string>
}

function hasGuiExport(exports: unknown): boolean {
  if (!exports || typeof exports !== "object" || Array.isArray(exports)) return false
  return Object.prototype.hasOwnProperty.call(exports, "./gui-experimental")
}

/** The range a manifest declares for the V2 SDK: runtime and peer declarations first, development last. */
function sdkRange(manifest: Manifest): string | undefined {
  return manifest.peerDependencies?.[V2_SDK] ?? manifest.dependencies?.[V2_SDK] ?? manifest.devDependencies?.[V2_SDK]
}

function declares(manifest: Manifest, name: string): boolean {
  return Boolean(manifest.dependencies?.[name] ?? manifest.peerDependencies?.[name] ?? manifest.devDependencies?.[name])
}

export function fromManifest(manifest: Manifest, opencodeVersion: string): Compatibility {
  const v2 = declares(manifest, V2_SDK)
  const v1 = declares(manifest, V1_SDK)
  const generation: Generation = v2 && v1 ? "both" : v2 ? "v2" : v1 ? "v1" : "unknown"
  const desktop = hasGuiExport(manifest.exports)
  // Only a peer range or an `engines.opencode` range states what the package accepts. The host maps every import of
  // `@opencode/plugin` to its own instance, so a regular or development dependency range is what the author built
  // against, not a requirement.
  const declared = manifest.peerDependencies?.[V2_SDK]
  const engine = manifest.engines?.opencode
  const base = withVerdict({ generation, desktop, sdkRange: sdkRange(manifest) }, opencodeVersion, undefined)
  if (base.verdict === "incompatible") return base
  const excluded = [engine, declared].find((range) => range && opencodeVersion && safeRange(opencodeVersion, range) === false)
  return excluded ? { ...base, sdkRange: excluded, verdict: "range" } : base
}

export function fromCatalogue(generation: Generation, desktop: boolean | undefined, opencodeVersion: string): Compatibility {
  return withVerdict({ generation, desktop }, opencodeVersion, undefined)
}

/** Prefers the manifest's own declaration; the catalogue fills in when the manifest says nothing. */
export function merge(manifest: Compatibility, catalogue: Compatibility | undefined): Compatibility {
  if (!catalogue || manifest.generation !== "unknown") return { ...manifest, desktop: manifest.desktop || catalogue?.desktop }
  return { ...catalogue, desktop: manifest.desktop || catalogue.desktop, sdkRange: manifest.sdkRange }
}

function withVerdict(
  base: Omit<Compatibility, "verdict">,
  opencodeVersion: string,
  range: string | undefined,
): Compatibility {
  if (base.generation === "v1") return { ...base, verdict: "incompatible" }
  if (base.generation === "unknown") return { ...base, verdict: "unknown" }
  if (range && opencodeVersion && safeRange(opencodeVersion, range) === false) return { ...base, verdict: "range" }
  return { ...base, verdict: "compatible" }
}

/** OpenDock's own wording: `v1`, `v2`, `both`, anything else is unknown. */
export function generationOf(value: unknown): Generation {
  return value === "v1" || value === "v2" || value === "both" ? value : "unknown"
}
