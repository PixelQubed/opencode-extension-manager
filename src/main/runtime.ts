/**
 * The server's own plugin routes, called on the Desktop app's sidecar with the credentials it reports:
 *
 * - `GET  /api/plugin`        enabled server plugins with id, source, features and active or failed state
 * - `POST /api/plugin/check`  `{ target? }` package plugins with `source.outdated` set when an update exists
 * - `POST /api/plugin/update` `{ targets }` updates package plugins and reloads them where they are active
 * - `GET  /api/plugin/gui`    `?id=` a GUI plugin's bundle revision and the options it was given (404 without a GUI)
 * - `GET  /api/session/active` the sessions running now, so a restart never interrupts one
 * - `GET  /api/event`         the server's event stream (`plugin.updated`, `config.updated`, …)
 *
 * A `location` asks about one project directory; without it the server answers for its default location, where
 * only the global configuration applies.
 *
 * These are the routes `opencode plugin check` and `update` use. `opencode plugin list` is not used: on 2.4.4 it
 * prints CLI plugins only, so it cannot report server plugin state.
 */
import { isAbsolute, resolve } from "node:path"
import { fileURLToPath } from "node:url"

export interface RuntimePlugin {
  readonly id: string
  readonly source:
    | { readonly type: "builtin" | "sdk" }
    | { readonly type: "package"; readonly target: string; readonly version?: string; readonly outdated?: true; readonly updating?: true }
    | { readonly type: "local"; readonly path: string }
  readonly features: Readonly<Record<string, boolean | undefined>>
  readonly state: { readonly status: "active" } | { readonly status: "failed"; readonly error: string }
}

export interface Endpoint {
  readonly url: string
  readonly headers: Readonly<Record<string, string>>
}

export class RuntimeError extends Error {}

export class Runtime {
  constructor(private readonly endpoint: () => Endpoint | undefined) {}

  private async call(method: "GET" | "POST", path: string, body?: unknown, timeoutMs = 15_000, notFound?: () => unknown): Promise<unknown> {
    const endpoint = this.endpoint()
    if (!endpoint) throw new RuntimeError("The Desktop app's server is not running yet.")
    let response: Response
    try {
      response = await fetch(`${endpoint.url.replace(/\/+$/, "")}${path}`, {
        method,
        headers: { ...endpoint.headers, accept: "application/json", ...(body === undefined ? {} : { "content-type": "application/json" }) },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      })
    } catch (error) {
      throw new RuntimeError(`The OpenCode server did not answer (${error instanceof Error ? error.message : String(error)}).`)
    }
    const text = await response.text()
    if (response.status === 404 && notFound) return notFound()
    if (!response.ok) {
      let message = text.slice(0, 300)
      try {
        const parsed = JSON.parse(text) as { message?: string; error?: { message?: string } }
        message = parsed.message ?? parsed.error?.message ?? message
      } catch {
        // Keep the raw text.
      }
      throw new RuntimeError(`The OpenCode server answered HTTP ${response.status}: ${message}`)
    }
    if (!text) return undefined
    const parsed = JSON.parse(text) as { data?: unknown }
    return parsed && typeof parsed === "object" && "data" in parsed ? parsed.data : parsed
  }

  async list(directory?: string): Promise<RuntimePlugin[]> {
    const data = await this.call("GET", `/api/plugin${locationQuery(directory)}`)
    return Array.isArray(data) ? (data as RuntimePlugin[]) : []
  }

  /** The revision and options of a plugin's GUI bundle as the server serves it; undefined for a plugin without one. */
  async gui(id: string): Promise<{ revision: string; options: Record<string, unknown> } | undefined> {
    const data = (await this.call("GET", `/api/plugin/gui?id=${encodeURIComponent(id)}`, undefined, 15_000, () => undefined)) as
      | { revision?: string; options?: Record<string, unknown> }
      | undefined
    return data ? { revision: data.revision ?? "", options: data.options ?? {} } : undefined
  }

  /** The projects the server knows, by their directory. */
  async projects(): Promise<{ id: string; directory: string }[]> {
    const data = await this.call("GET", "/api/project")
    if (!Array.isArray(data)) return []
    return data
      .map((item) => item as { id?: unknown; canonical?: unknown; worktree?: unknown })
      .map((item) => ({ id: typeof item.id === "string" ? item.id : "", directory: typeof item.canonical === "string" ? item.canonical : typeof item.worktree === "string" ? item.worktree : "" }))
      .filter((item) => item.directory !== "")
  }

  /**
   * The configuration folders the server reads for a location, lowest priority first. Only folder paths are taken
   * from the answer; the configuration documents it also lists are never read here.
   */
  async configFolders(directory?: string): Promise<string[]> {
    const data = await this.call("GET", `/api/config${locationQuery(directory)}`)
    if (!Array.isArray(data)) return []
    return data
      .map((item) => item as { type?: unknown; path?: unknown })
      .filter((item) => item.type === "directory" && typeof item.path === "string" && item.path !== "")
      .map((item) => item.path as string)
  }

  /** Ids of the sessions running now. */
  async running(): Promise<string[]> {
    const data = await this.call("GET", "/api/session/active")
    return data && typeof data === "object" ? Object.keys(data as Record<string, unknown>) : []
  }

  /**
   * Follows the event stream until `signal` aborts, reconnecting after a dropped connection with growing delays.
   * Only each event's `type` is passed on: payloads are not needed here and are never logged.
   */
  async follow(onEvent: (type: string) => void, signal: AbortSignal): Promise<void> {
    let delay = 1_000
    while (!signal.aborted) {
      const endpoint = this.endpoint()
      try {
        if (!endpoint) throw new RuntimeError("no endpoint yet")
        const response = await fetch(`${endpoint.url.replace(/\/+$/, "")}/api/event`, { headers: { ...endpoint.headers, accept: "text/event-stream" }, signal })
        if (!response.ok || !response.body) throw new RuntimeError(`HTTP ${response.status}`)
        delay = 1_000
        onEvent("stream.connected")
        const reader = response.body.getReader()
        const decoder = new TextDecoder()
        let buffer = ""
        for (;;) {
          const { value, done } = await reader.read()
          if (done) break
          buffer += decoder.decode(value, { stream: true })
          // Events are blocks separated by a blank line; only `data:` lines carry the JSON.
          let end: number
          while ((end = buffer.search(/\r?\n\r?\n/)) >= 0) {
            const block = buffer.slice(0, end)
            buffer = buffer.slice(end).replace(/^\r?\n\r?\n/, "")
            const data = block.split(/\r?\n/).filter((line) => line.startsWith("data:")).map((line) => line.slice(5).trim()).join("\n")
            if (!data) continue
            try {
              const type = (JSON.parse(data) as { type?: unknown }).type
              if (typeof type === "string") onEvent(type)
            } catch {
              // A block that is not JSON carries nothing this manager uses.
            }
          }
        }
      } catch {
        if (signal.aborted) return
      }
      await new Promise((resolve) => setTimeout(resolve, delay))
      delay = Math.min(delay * 2, 30_000)
    }
  }

  async check(target?: string): Promise<RuntimePlugin[]> {
    const data = await this.call("POST", "/api/plugin/check", target ? { target } : {}, 60_000)
    return Array.isArray(data) ? (data as RuntimePlugin[]) : []
  }

  async update(targets: readonly string[]): Promise<void> {
    await this.call("POST", "/api/plugin/update", { targets }, 180_000)
  }
}

const locationQuery = (directory?: string) => (directory ? `?location[directory]=${encodeURIComponent(directory)}` : "")

/** A comparable form of a local path or `file:` URL, resolved against the config file that names it. */
export function normalisePath(spec: string, base: string): string {
  let path = spec.trim()
  if (/^file:/i.test(path)) {
    try {
      path = fileURLToPath(path)
    } catch {
      path = path.replace(/^file:\/*/i, "")
    }
  }
  if (path.startsWith("~")) path = `${process.env.USERPROFILE ?? process.env.HOME ?? ""}${path.slice(1)}`
  const absolute = isAbsolute(path) ? path : resolve(base, path)
  const clean = absolute.replace(/[\\/]+/g, "/").replace(/\/+$/, "")
  return process.platform === "win32" ? clean.toLowerCase() : clean
}

/** The runtime row a configured entry produced: the same package target, or the same resolved directory. */
export function matchRuntime(spec: string, kind: "npm" | "local" | "git", base: string, runtime: readonly RuntimePlugin[]): RuntimePlugin | undefined {
  if (kind === "local") {
    const wanted = normalisePath(spec, base)
    return runtime.find((plugin) => plugin.source.type === "local" && normalisePath(plugin.source.path, base) === wanted)
  }
  const wanted = spec.trim()
  return runtime.find((plugin) => plugin.source.type === "package" && plugin.source.target.trim() === wanted)
}
