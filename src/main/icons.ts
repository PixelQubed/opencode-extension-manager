/**
 * Plugin icons, from two places and nowhere else.
 *
 * - First, the file a published version names in `opencode.icon` (or the common top-level `icon` field), read from
 *   that exact version through jsDelivr's npm mirror. That is the plugin's own artwork.
 * - Otherwise the avatar OpenDock's page for the plugin shows, which is the GitHub avatar of its owner. It is read
 *   again once a day, so a changed GitHub avatar reaches the list the next day. No favicons, no README images.
 * - Every request uses the catalogue's network guard: HTTPS only, public addresses only, no redirects.
 * - An image must be a PNG, JPEG, GIF or WebP by its own bytes (not by its name or content type), at most 256 KiB.
 *   SVG is refused: it can carry script and external references.
 * - Accepted files are cached on disk; a plugin without an icon is remembered for a day, and a failed request is
 *   not repeated for an hour (an avatar already cached keeps showing meanwhile).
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
const AVATAR_MS = 24 * 60 * 60 * 1000
const RETRY_MS = 60 * 60 * 1000
/** Icon lookups running at once: a fast scroll asks for many, and OpenDock and GitHub are not ours to flood. */
const CONCURRENT = 4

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
  /** The avatar address OpenDock shows for a package, or "" when it lists none. */
  avatar?(name: string): Promise<string>
  readonly enabled: () => boolean
  readonly now?: () => number
}

export class Icons {
  private index: Record<string, Index[string]> | undefined
  private readonly inflight = new Map<string, Promise<string>>()
  private active = 0
  private readonly waiting: (() => void)[] = []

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

  /** Index writes run one after another: they share one temporary file, so two at once would trample each other. */
  private saving: Promise<void> = Promise.resolve()

  private save(): Promise<void> {
    const next = this.saving.then(() => this.write())
    this.saving = next.catch(() => undefined)
    return next
  }

  private async write(): Promise<void> {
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
    const run = this.slot(() => this.resolve(name, version)).finally(() => this.inflight.delete(key))
    this.inflight.set(key, run)
    return run
  }

  /** Runs `job` once fewer than CONCURRENT lookups are running; the rest wait their turn in order. */
  private async slot<T>(job: () => Promise<T>): Promise<T> {
    if (this.active >= CONCURRENT) await new Promise<void>((resolve) => this.waiting.push(resolve))
    this.active++
    try {
      return await job()
    } finally {
      this.active--
      this.waiting.shift()?.()
    }
  }

  /** The package's own icon, else OpenDock's avatar for it, else "". */
  private async resolve(name: string, version: string): Promise<string> {
    const own = await this.load(name, version).catch(() => "")
    if (own || !this.deps.avatar) return own
    return this.avatar(name).catch(() => "")
  }

  private async avatar(name: string): Promise<string> {
    const table = await this.table()
    const key = `avatar:${name}`
    const known = table[key]
    if (known && this.now() - known.at < (known.file ? AVATAR_MS : MISS_MS)) return known.file ? this.read(known.file, known.type) : ""
    try {
      const url = await this.deps.avatar!(name)
      const found = url ? await this.download(url) : undefined
      table[key] = found ? { file: found.file, type: found.type, at: this.now() } : { file: "", type: "", at: this.now() }
      // The index is a cache: a failed write must not throw away an image that was fetched and checked.
      await this.save().catch(() => undefined)
      return found ? toDataUrl(found.bytes, found.type) : ""
    } catch {
      // OpenDock or GitHub did not answer: keep showing what is cached and ask again in an hour.
      table[key] = { file: known?.file ?? "", type: known?.type ?? "", at: this.now() - (known?.file ? AVATAR_MS : MISS_MS) + RETRY_MS }
      await this.save().catch(() => undefined)
      return known?.file ? this.read(known.file, known.type) : ""
    }
  }

  /** Fetches an image and stores it by its hash; undefined when it is not an acceptable raster image. */
  private async download(url: string): Promise<{ file: string; type: IconType; bytes: Uint8Array } | undefined> {
    const response = await this.deps.fetch(url, { headers: { accept: "image/png,image/jpeg,image/gif,image/webp" }, signal: AbortSignal.timeout(10_000) })
    if (!response.ok) throw new Error(`icon request answered HTTP ${response.status}`)
    const bytes = new Uint8Array(await response.arrayBuffer())
    const type = bytes.byteLength <= MAX_ICON_BYTES ? sniffImage(bytes) : undefined
    if (!type) return undefined
    const file = `${createHash("sha256").update(bytes).digest("hex").slice(0, 32)}.${type.slice(6)}`
    await mkdir(this.deps.dir, { recursive: true })
    await writeFile(join(this.deps.dir, file), bytes)
    return { file, type, bytes }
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
