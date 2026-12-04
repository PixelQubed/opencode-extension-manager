/**
 * What OpenCode has on disk for a configured plugin, read without running any of it.
 *
 * OpenCode installs a registry plugin under `<cache>/opencode/npm/<name>@<spec range or "latest">/<stamp>/` with an
 * npm wrapper whose `node_modules/<name>` holds the package; the newest stamp is the copy it installed last. That
 * layout is observed in OpenCode 2.4.4, not documented, so anything unexpected reads as "not found" rather than as
 * an error. A local plugin is its own directory.
 */
import { readdir, readFile, realpath } from "node:fs/promises"
import { homedir } from "node:os"
import { isAbsolute, join, relative, resolve } from "node:path"
import { declaredSchema, type JsonSchema } from "../core/options"
import { parseSpec } from "../core/spec"
import { normalisePath } from "./runtime"

/** OpenCode's cache directory, as the server resolves it: `$XDG_CACHE_HOME/opencode`, else `~/.cache/opencode`. */
export function openCodeCache(env: NodeJS.ProcessEnv = process.env): string {
  return env.XDG_CACHE_HOME ? join(env.XDG_CACHE_HOME, "opencode") : join(homedir(), ".cache", "opencode")
}

export interface PackageOnDisk {
  /** The package directory, or empty when it was not found. */
  readonly dir: string
  /** Its package.json version; empty when not found. */
  readonly version: string
  readonly manifest: Record<string, unknown> | undefined
}

const NONE: PackageOnDisk = { dir: "", version: "", manifest: undefined }

async function readManifest(dir: string): Promise<PackageOnDisk> {
  try {
    const manifest = JSON.parse(await readFile(join(dir, "package.json"), "utf8")) as Record<string, unknown>
    return { dir, version: typeof manifest.version === "string" ? manifest.version : "", manifest }
  } catch {
    return NONE
  }
}

/** The installed copy for a config entry: the newest install of that exact spec, or the local directory. */
export async function onDisk(spec: string, configFile: string, cache = openCodeCache()): Promise<PackageOnDisk> {
  const parsed = parseSpec(spec)
  if (parsed.kind === "local") return readManifest(normalisePath(spec, resolve(configFile, "..")))
  if (parsed.kind !== "npm") return NONE
  const folder = join(cache, "npm", ...`${parsed.name}@${parsed.range || "latest"}`.split("/"))
  let stamps: string[]
  try {
    stamps = (await readdir(folder)).filter((name) => /^\d+$/.test(name)).sort((a, b) => Number(b) - Number(a))
  } catch {
    return NONE
  }
  for (const stamp of stamps) {
    const found = await readManifest(join(folder, stamp, "node_modules", ...parsed.name.split("/")))
    if (found.manifest) return found
  }
  return NONE
}

/** Reads a file named by the manifest, refusing any path that resolves outside the package directory. */
export async function readInside(dir: string, path: string): Promise<string> {
  if (isAbsolute(path)) throw new Error("the path must be relative to the package")
  const root = await realpath(dir)
  const target = await realpath(resolve(root, path))
  const rel = relative(root, target)
  if (rel.startsWith("..") || isAbsolute(rel)) throw new Error("the path leaves the package directory")
  return readFile(target, "utf8")
}

/** The options schema the installed copy declares (`opencode.options`), if any. */
export async function schemaOf(found: PackageOnDisk): Promise<{ schema?: JsonSchema; source: string; error: string }> {
  if (!found.manifest) return { source: "", error: "" }
  return declaredSchema(found.manifest, (path) => readInside(found.dir, path))
}
