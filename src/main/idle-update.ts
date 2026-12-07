/**
 * The manager's own, opt-in automatic updates: for bare (unpinned) entries the owner switched on one by one, and
 * only while OpenCode Desktop is open. OpenCode itself never updates a bare entry, so nothing changes for a plugin
 * the owner did not switch on.
 *
 * A run happens 10 minutes after start and then every 6 hours, and only when no session is running and no change is
 * in progress; a busy run is retried 15 minutes later. Each update goes through Manager.update, the same path as
 * the Update button, so it is confirmed against the server the same way.
 */
import type { AutoUpdateStatus } from "../types"
import type { Manager } from "./manager"

export interface IdleUpdateDeps {
  readonly manager: Manager
  running(): Promise<readonly string[]>
  changed(): void
  log(level: "info" | "warn" | "error", message: string, data?: Record<string, unknown>): void
  readonly firstMs?: number
  readonly everyMs?: number
  readonly retryMs?: number
  /** The owner's master switch (`idleUpdates` in the manager's own options); on unless switched off. */
  readonly enabled?: () => boolean
}

export class IdleUpdater {
  private current: AutoUpdateStatus = { lastRun: 0, lastResult: "" }
  private timer: ReturnType<typeof setTimeout> | undefined
  private stopped = false

  constructor(private readonly deps: IdleUpdateDeps) {}

  get status(): AutoUpdateStatus {
    return this.current
  }

  start(): void {
    this.plan(this.deps.firstMs ?? 10 * 60_000)
  }

  stop(): void {
    this.stopped = true
    if (this.timer) clearTimeout(this.timer)
  }

  private plan(ms: number): void {
    if (this.stopped) return
    if (this.timer) clearTimeout(this.timer)
    // A pass that throws must not end the schedule: it is logged and tried again after the retry delay.
    this.timer = setTimeout(() => {
      void this.run()
        .catch((error: unknown) => {
          this.deps.log("error", "idle update pass failed", { error: error instanceof Error ? error.message : String(error) })
          return this.deps.retryMs ?? 15 * 60_000
        })
        .then((next) => this.plan(next))
    }, ms)
  }

  private async idle(): Promise<boolean> {
    if (this.deps.manager.changing) return false
    try {
      return (await this.deps.running()).length === 0
    } catch {
      return false
    }
  }

  /** One pass; returns when the next should be. */
  async run(): Promise<number> {
    const every = this.deps.everyMs ?? 6 * 60 * 60_000
    const retry = this.deps.retryMs ?? 15 * 60_000
    if (this.deps.enabled && !this.deps.enabled()) return every
    const state = await this.deps.manager.state().catch(() => undefined)
    const chosen = state?.entries.filter((entry) => entry.autoUpdate === "manager" && entry.status === "active") ?? []
    if (chosen.length === 0) return every
    if (!(await this.idle())) return retry
    const results: string[] = []
    for (const entry of chosen) {
      if (!(await this.idle())) {
        results.push("stopped: a session started")
        break
      }
      const outcome = await this.deps.manager.update(entry.key, entry.spec, "")
      results.push(`${entry.name}: ${outcome.message}`)
      this.deps.log(outcome.ok ? "info" : "warn", "idle update", { name: entry.name, ok: outcome.ok, message: outcome.message })
    }
    this.current = { lastRun: Date.now(), lastResult: results.join("\n") }
    this.deps.changed()
    return every
  }
}
