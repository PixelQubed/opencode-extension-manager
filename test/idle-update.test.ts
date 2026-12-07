/** The manager's own idle updates: only chosen plugins, only when idle, and the schedule survives a failed pass. */
import { describe, expect, test } from "bun:test"
import { IdleUpdater } from "../src/main/idle-update"

const entry = (name: string, autoUpdate: "manager" | "off", status = "active") => ({ key: `k#${name}`, spec: name, name, autoUpdate, status })

function harness(options: { sessions?: string[]; enabled?: boolean; failFirst?: boolean; entries?: ReturnType<typeof entry>[] } = {}) {
  const updated: string[] = []
  const logs: { level: string; message: string }[] = []
  let calls = 0
  const manager = {
    changing: false,
    state: async () => ({ entries: options.entries ?? [entry("opencode-a", "manager"), entry("opencode-b", "off"), entry("opencode-c", "manager", "failed")] }),
    update: async (_key: string, spec: string) => {
      if (options.failFirst && calls++ === 0) throw new Error("unexpected")
      updated.push(spec)
      return { ok: true, message: `${spec} updated` }
    },
  }
  const updater = new IdleUpdater({
    manager: manager as never,
    running: async () => options.sessions ?? [],
    changed: () => undefined,
    log: (level, message) => void logs.push({ level, message }),
    enabled: () => options.enabled ?? true,
    firstMs: 1,
    everyMs: 60_000,
    retryMs: 5,
  })
  return { updater, updated, logs }
}

const until = async (check: () => boolean) => {
  for (let i = 0; i < 200 && !check(); i++) await new Promise((resolve) => setTimeout(resolve, 2))
}

describe("idle updates", () => {
  test("updates only active plugins switched on for the manager, and only when no session runs", async () => {
    const idle = harness()
    expect(await idle.updater.run()).toBe(60_000)
    expect(idle.updated).toEqual(["opencode-a"])
    expect(idle.updater.status.lastResult).toContain("opencode-a updated")
    const busy = harness({ sessions: ["s1"] })
    expect(await busy.updater.run()).toBe(5)
    expect(busy.updated).toEqual([])
    const off = harness({ enabled: false })
    expect(await off.updater.run()).toBe(60_000)
    expect(off.updated).toEqual([])
  })

  test("a pass that throws is logged and the schedule goes on", async () => {
    const { updater, updated, logs } = harness({ failFirst: true })
    updater.start()
    await until(() => updated.length > 0)
    updater.stop()
    expect(logs).toContainEqual({ level: "error", message: "idle update pass failed" })
    expect(updated).toEqual(["opencode-a"])
  })
})
