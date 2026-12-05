/**
 * Plugin icons, only where the package itself declares one.
 *
 * - The icon is the file a published version names in `opencode.icon` (or the common top-level `icon` field).
 *   Nothing is guessed: no repository avatars, no favicons, no README images.
 * - The file is read from that exact version through jsDelivr's npm mirror, with the catalogue's network guard:
 *   HTTPS only, public addresses only, no redirects.
 * - It must be a PNG, JPEG, GIF or WebP by its own bytes (not by its name or content type), at most 256 KiB.
 *   SVG is refused: it can carry script and external references.
 * - Accepted files are cached on disk by package and version; a package without an icon is remembered for a day.
 * - The window receives a `data:` URL and never requests an image address itself.
 */
import { createHash } from "node:crypto"
import { mkdir, readFile, rename, writeFile } from "node:fs/promises"
import { join, posix } from "node:path"
import type { Fetch } from "../core/http"
import { isPackageName } from "../core/spec"

export const MAX_ICON_BYTES = 256 * 1024
const MISS_MS = 24 * 60 * 60 * 1000
const CDN = "https://cdn.jsdelivr.net/npm"

export type IconType = "image/png" | "image/jpeg" | "image/gif" | "image/webp"

/** The image type its leading bytes prove, or undefined. */
export function sniffImage(bytes: Uint8Array): IconType | undefined {
  const starts = (...sig: number[]) => sig.every((byte, index) => bytes[index] === byte)
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "image/png"
  if (starts(0xff, 0xd8, 0xff)) return "image/jpeg"
  if (starts(0x47, 0x49, 0x46, 0x38)) return "image/gif"
  if (starts(0x52, 0x49, 0x46, 0x46) && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) return "image/webp"
  return undefined
}

/** A declared icon path, normalised inside the package; "" when it leaves the package or is not a raster image. */
export function iconPath(declared: string): string {
  const text = declared.trim().replace(/\\/g, "/")
  if (!text || /^[a-z][a-z0-9+.-]*:/i.test(text) || text.startsWith("/") || text.startsWith("//")) return ""
  const normal = posix.normalize(text)
  if (normal.startsWith("..") || normal.includes("/../")) return ""
  return /\.(png|jpe?g|gif|webp)$/i.test(normal) ? normal : ""
}

interface Index {
  readonly [key: string]: { readonly file: string; readonly type: IconType | ""; readonly at: number }
}

export interface IconDeps {
  readonly dir: string
  readonly fetch: Fetch
  /** The version and declared path a package's manifest gives. */
  declared(name: string, version: string): Promise<{ version: string; path: string }>
  readonly enabled: () => boolean
  readonly now?: () => number
}

export class Icons {
  private index: Record<string, Index[string]> | undefined
  private readonly inflight = new Map<string, Promise<string>>()

  constructor(private readonly deps: IconDeps) {}

  private now(): number {
    return this.deps.now?.() ?? Date.now()
  }

  private async table(): Promise<Record<string, Index[string]>> {
    if (!this.index) {
      try {
        this.index = JSON.parse(await readFile(join(this.deps.dir, "index.json"), "utf8")) as Record<string, Index[string]>
      } catch {
        this.index = {}
      }
    }
    return this.index
  }

  private async save(): Promise<void> {
    await mkdir(this.deps.dir, { recursive: true })
    const tmp = join(this.deps.dir, `index.${process.pid}.tmp`)
    await writeFile(tmp, JSON.stringify(this.index ?? {}))
    await rename(tmp, join(this.deps.dir, "index.json"))
  }

  /** The icon as a `data:` URL, or "" when there is none, downloads are off, or anything about it is not right. */
  async get(name: string, version = ""): Promise<string> {
    if (!this.deps.enabled() || !isPackageName(name)) return ""
    const key = `${name}@${version}`
    const pending = this.inflight.get(key)
    if (pending) return pending
    const run = this.load(name, version)
      .catch(() => "")
      .finally(() => this.inflight.delete(key))
    this.inflight.set(key, run)
    return run
  }

  private async load(name: string, version: string): Promise<string> {
    const table = await this.table()
    const asked = `${name}@${version}`
    const known = table[asked]
    if (known && (known.file || this.now() - known.at < MISS_MS)) return known.file ? this.read(known.file, known.type) : ""
    const declared = await this.deps.declared(name, version)
    const path = iconPath(declared.path)
    const exact = `${name}@${declared.version}`
    if (!path || !declared.version) {
      table[asked] = { file: "", type: "", at: this.now() }
      await this.save()
      return ""
    }
    const cached = table[exact]
    if (cached?.file) {
      table[asked] = cached
      await this.save()
      return this.read(cached.file, cached.type)
    }
    const response = await this.deps.fetch(`${CDN}/${name}@${encodeURIComponent(declared.version)}/${path.split("/").map(encodeURIComponent).join("/")}`, {
      headers: { accept: "image/png,image/jpeg,image/gif,image/webp" },
      signal: AbortSignal.timeout(10_000),
    })
    if (!response.ok) throw new Error(`icon request answered HTTP ${response.status}`)
    const bytes = new Uint8Array(await response.arrayBuffer())
    const type = bytes.byteLength <= MAX_ICON_BYTES ? sniffImage(bytes) : undefined
    if (!type) {
      table[asked] = table[exact] = { file: "", type: "", at: this.now() }
      await this.save()
      return ""
    }
    const file = `${createHash("sha256").update(bytes).digest("hex").slice(0, 32)}.${type.slice(6)}`
    await mkdir(this.deps.dir, { recursive: true })
    await writeFile(join(this.deps.dir, file), bytes)
    table[asked] = table[exact] = { file, type, at: this.now() }
    await this.save()
    return toDataUrl(bytes, type)
  }

  private async read(file: string, type: IconType | ""): Promise<string> {
    if (!/^[0-9a-f]{32}\.(png|jpeg|gif|webp)$/.test(file)) return ""
    const bytes = new Uint8Array(await readFile(join(this.deps.dir, file)))
    // The cached file is checked again: a damaged or replaced file is not shown.
    const sniffed = sniffImage(bytes)
    return sniffed && sniffed === type && bytes.byteLength <= MAX_ICON_BYTES ? toDataUrl(bytes, sniffed) : ""
  }
}

const toDataUrl = (bytes: Uint8Array, type: IconType) => `data:${type};base64,${Buffer.from(bytes).toString("base64")}`
