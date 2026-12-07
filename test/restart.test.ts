/** The restart guard: never while a session runs or a change is in progress, and "when idle" waits. */
import { describe, expect, test } from "bun:test"
import { Restart } from "../src/main/restart"

function harness(sessions: string[][], options: { changing?: boolean; updating?: boolean; failRelaunch?: boolean; unreachable?: boolean; failServer?: boolean } = {}) {
  let call = 0
  const relaunched: number[] = []
  const servers: number[] = []
  const restart = new Restart({
    running: async () => {
      if (options.unreachable) throw new Error("down")
      return sessions[Math.min(call++, sessions.length - 1)]!
    },
    changing: () => options.changing ?? false,
    updating: async () => options.updating ?? false,
    relaunch: async () => {
      if (options.failRelaunch) throw new Error("no app")
      relaunched.push(Date.now())
    },
    restartServer: async () => {
      servers.push(Date.now())
      return options.failServer ? { ok: false, message: "service busy" } : { ok: true, message: "" }
    },
    changed: () => undefined,
    log: () => undefined,
    pollMs: 2,
  })
  return { restart, relaunched, servers }
}

const until = async (test: () => boolean) => {
  for (let i = 0; i < 200 && !test(); i++) await new Promise((resolve) => setTimeout(resolve, 2))
}

describe("restart", () => {
  test("relaunches at once when nothing runs", async () => {
    const { restart, relaunched } = harness([[]])
    expect((await restart.request("owner", false)).state).toBe("relaunching")
    expect(relaunched).toHaveLength(1)
  })

  test("refuses while a session runs, a change runs, a plugin updates, or the server cannot be asked", async () => {
    for (const [sessions, options, words] of [
      [[["s1"]], {}, "1 session is running"],
      [[[]], { changing: true }, "change is still running"],
      [[[]], { updating: true }, "installing or updating"],
      [[[]], { unreachable: true }, "could not be asked"],
    ] as const) {
      const { restart, relaunched } = harness(sessions as unknown as string[][], options)
      const status = await restart.request("owner", false)
      expect(status.state).toBe("idle")
      expect(status.error).toContain(words)
      expect(relaunched).toHaveLength(0)
    }
  })

  test("when idle, waits for two idle checks in a row, and can be cancelled", async () => {
    const { restart, relaunched } = harness([["s1"], ["s1"], [], ["s2"], [], []])
    expect((await restart.request("after update", true)).state).toBe("waiting")
    await until(() => relaunched.length > 0)
    expect(relaunched).toHaveLength(1)
    const second = harness([["s1"]])
    await second.restart.request("x", true)
    expect(second.restart.cancel().state).toBe("idle")
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(second.relaunched).toHaveLength(0)
  })

  test("a refused restart now leaves a restart that waits for idle waiting", async () => {
    const { restart, relaunched } = harness([["s1"], ["s1"], ["s1"], [], []])
    expect((await restart.request("after update", true)).state).toBe("waiting")
    const refused = await restart.request("owner", false)
    expect(refused.state).toBe("waiting")
    expect(refused.error).toContain("still waits")
    // The stored status carries no error: the refusal was this caller's answer only.
    expect(restart.status).toMatchObject({ state: "waiting", reason: "after update", error: "" })
    await until(() => relaunched.length > 0)
    expect(relaunched).toHaveLength(1)
  })

  test("the server restarts only when asked, before the relaunch; a failed server restart stops there", async () => {
    const plain = harness([[]])
    await plain.restart.request("owner", false)
    expect(plain.servers).toHaveLength(0)
    const both = harness([[]])
    expect(await both.restart.request("owner", false, true)).toMatchObject({ state: "relaunching", server: true })
    expect(both.servers).toHaveLength(1)
    expect(both.relaunched).toHaveLength(1)
    const failing = harness([[]], { failServer: true })
    const status = await failing.restart.request("owner", false, true)
    expect(status.state).toBe("failed")
    expect(status.error).toContain("service busy")
    expect(failing.relaunched).toHaveLength(0)
  })

  test("a failed relaunch is reported, not hidden", async () => {
    const { restart } = harness([[]], { failRelaunch: true })
    const status = await restart.request("owner", false)
    expect(status).toMatchObject({ state: "failed" })
    expect(status.error).toContain("no app")
  })
})

describe("server identity", () => {
  test("only the server the app uses is restarted", async () => {
    const { sameServer } = await import("../src/main/index")
    expect(sameServer("http://127.0.0.1:28912\n", "http://localhost:28912").ok).toBe(true)
    expect(sameServer("http://127.0.0.1:28894\n", "http://127.0.0.1:28912").message).toContain("left alone")
    expect(sameServer("stopped\n", "http://127.0.0.1:28912").ok).toBe(false)
    expect(sameServer("http://127.0.0.1:28912", undefined).ok).toBe(false)
  })
})
