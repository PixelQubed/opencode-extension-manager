/**
 * The server's own plugin routes, called on the Desktop app's sidecar with the credentials it reports:
 *
 * - `GET  /api/plugin`        enabled server plugins with id, source, features and active or failed state
 * - `POST /api/plugin/check`  `{ target? }` package plugins with `source.outdated` set when an update exists
 * - `POST /api/plugin/update` `{ targets }` updates package plugins and reloads them where they are active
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

  private async call(method: "GET" | "POST", path: string, body?: unknown, timeoutMs = 15_000): Promise<unknown> {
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

  async list(): Promise<RuntimePlugin[]> {
    const data = await this.call("GET", "/api/plugin")
    return Array.isArray(data) ? (data as RuntimePlugin[]) : []
  }

  async check(target?: string): Promise<RuntimePlugin[]> {
    const data = await this.call("POST", "/api/plugin/check", target ? { target } : {}, 60_000)
    return Array.isArray(data) ? (data as RuntimePlugin[]) : []
  }

  async update(targets: readonly string[]): Promise<void> {
    await this.call("POST", "/api/plugin/update", { targets }, 180_000)
  }
}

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
