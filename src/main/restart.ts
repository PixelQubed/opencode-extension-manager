/**
 * Restarting OpenCode from the manager.
 *
 * - The app relaunches itself: Desktop's windows and every Desktop plugin's code start again.
 * - That does not restart the server. With Desktop's "Keep running in the background" (the default) the background
 *   server, its sessions, terminals and MCP servers outlive the app, and the relaunched app reuses it. Server
 *   plugins reload by themselves when the config changes, so a relaunch is usually enough.
 * - On request, the official `opencode service restart` runs first. That restarts the server and every server
 *   plugin, and also ends open terminal shells and restarts MCP server processes, so it is off unless asked for.
 *
 * It never interrupts work:
 * - refused while the server reports a running session, while a change here is still running, or while the server
 *   is installing or updating a plugin;
 * - refused when the server cannot be asked, since then nothing shows that no session runs;
 * - "when idle" waits for two consecutive idle checks instead, and can be cancelled;
 * - it quits with `app.quit()`, so windows can still refuse to close; it never calls `app.exit()`.
 */
import type { RestartStatus } from "../types"

export interface RestartDeps {
  /** Ids of the sessions running now; throws when the server cannot be asked. */
  running(): Promise<readonly string[]>
  /** A change by this manager is running. */
  changing(): boolean
  /** The server is installing or updating a plugin. */
  updating(): Promise<boolean>
  /** Relaunches the app. */
  relaunch(): Promise<void>
  /** Restarts the background server; resolves with the CLI's verdict. */
  restartServer(): Promise<{ ok: boolean; message: string }>
  /** Called whenever the status changes. */
  changed(): void
  log(level: "info" | "warn" | "error", message: string, data?: Record<string, unknown>): void
  pollMs?: number
}

const IDLE: RestartStatus = { state: "idle", requestedAt: 0, running: 0, reason: "", server: false, error: "" }

/** Electron's app, loaded only when needed: the same bundle also runs where Electron is not available. */
export async function relaunchElectron(): Promise<void> {
  type Electron = { app?: { relaunch(): void; quit(): void }; default?: { app?: { relaunch(): void; quit(): void } } }
  // The bundle is CommonJS in Desktop's main process, where `require` is the plain way to reach Electron.
  const electron = (typeof require === "function" ? require("electron") : await import("electron")) as Electron
  const app = electron.app ?? electron.default?.app
  if (!app) throw new Error("Electron's app is not available in this process")
  app.relaunch()
  app.quit()
}

export class Restart {
  private current: RestartStatus = IDLE
  private timer: ReturnType<typeof setTimeout> | undefined
  private idleChecks = 0

  constructor(private readonly deps: RestartDeps) {}

  get status(): RestartStatus {
    return this.current
  }

  private set(next: RestartStatus): void {
    this.current = next
    this.deps.changed()
  }

  /** Why a restart cannot happen now; empty when it can. */
  private async blocker(): Promise<{ reason: string; running: number }> {
    if (this.deps.changing()) return { reason: "a change is still running in the extension manager", running: 0 }
    let running: readonly string[]
    try {
      running = await this.deps.running()
    } catch {
      return { reason: "the OpenCode server could not be asked whether a session is running", running: 0 }
    }
    if (running.length > 0) return { reason: `${running.length} session${running.length === 1 ? " is" : "s are"} running`, running: running.length }
    if (await this.deps.updating().catch(() => true)) return { reason: "the server is installing or updating a plugin", running: 0 }
    return { reason: "", running: 0 }
  }

  /**
   * Restarts now when nothing is running; otherwise refuses, or with `whenIdle` waits until nothing is.
   * Returns the status after the request.
   */
  async request(reason: string, whenIdle: boolean, server = false): Promise<RestartStatus> {
    if (this.current.state === "relaunching") return this.current
    const blocked = await this.blocker()
    if (!blocked.reason) return this.relaunch(reason, server)
    if (!whenIdle) {
      // A restart already waiting for idle keeps waiting: refusing "now" must not cancel it. The refusal is reported
      // to the caller only, so the waiting status itself carries no error.
      if (this.current.state === "waiting") {
        return { ...this.current, running: blocked.running, error: `Not restarted now: ${blocked.reason}. The restart you asked for still waits until nothing is running.` }
      }
      this.set({ ...IDLE, running: blocked.running, reason, server, error: `Not restarted: ${blocked.reason}.` })
      return this.current
    }
    this.idleChecks = 0
    // A waiting request that already includes the server keeps it.
    const both = server || (this.current.state === "waiting" && this.current.server)
    this.set({ state: "waiting", requestedAt: Date.now(), running: blocked.running, reason, server: both, error: "" })
    this.deps.log("info", "restart waits for idle", { reason, blocker: blocked.reason })
    this.schedule()
    return this.current
  }

  cancel(): RestartStatus {
    if (this.timer) clearTimeout(this.timer)
    this.timer = undefined
    if (this.current.state === "waiting") this.set(IDLE)
    return this.current
  }

  private schedule(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => void this.tick(), this.deps.pollMs ?? 5_000)
  }

  private async tick(): Promise<void> {
    this.timer = undefined
    if (this.current.state !== "waiting") return
    const blocked = await this.blocker()
    if (blocked.reason) {
      this.idleChecks = 0
      if (blocked.running !== this.current.running) this.set({ ...this.current, running: blocked.running })
      this.schedule()
      return
    }
    // Two idle checks in a row, so a session between two steps is not taken for finished.
    if (++this.idleChecks < 2) return this.schedule()
    await this.relaunch(this.current.reason, this.current.server)
  }

  private async relaunch(reason: string, server: boolean): Promise<RestartStatus> {
    this.set({ state: "relaunching", requestedAt: Date.now(), running: 0, reason, server, error: "" })
    if (server) {
      this.deps.log("info", "restarting the OpenCode server", { reason })
      const outcome = await this.deps.restartServer().catch((error: unknown) => ({ ok: false, message: error instanceof Error ? error.message : String(error) }))
      if (!outcome.ok) {
        this.deps.log("error", "server restart failed", { error: outcome.message })
        this.set({ state: "failed", requestedAt: Date.now(), running: 0, reason, server, error: `The server could not be restarted, so the app was not relaunched either: ${outcome.message || "the CLI reported an error"}` })
        return this.current
      }
    }
    this.deps.log("info", "relaunching OpenCode Desktop", { reason })
    try {
      await this.deps.relaunch()
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      this.deps.log("error", "relaunch failed", { error: message })
      const done = server ? "The server was restarted, but the app" : "The app"
      this.set({ state: "failed", requestedAt: Date.now(), running: 0, reason, server, error: `${done} could not relaunch itself: ${message}` })
    }
    return this.current
  }
}
