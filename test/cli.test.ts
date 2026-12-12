/** The CLI runner: a timeout stops the whole process tree, and output decides success, not the exit code alone. */
import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { mkdtemp, rm, stat, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Cli, classify, meaningful } from "../src/main/cli"

let dir = ""
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "extension-manager-cli-"))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

const exists = (path: string) => stat(path).then(() => true, () => false)

describe("cli", () => {
  test("a timeout stops the child and the process it started", async () => {
    const marker = join(dir, "grandchild-finished")
    const script = join(dir, "parent.js")
    const started = join(dir, "grandchild-started")
    const probe = join(dir, "check-after-timeout")
    // Probe only after the CLI returns. Windows can take over a second to stop the process tree in a fresh profile.
    // A surviving grandchild would still be able to write to the cache, just as a package manager
    // started by `opencode plugin add` would keep working. What outlives a plain kill differs by platform: on Windows
    // an ordinary child dies with its Node or Bun parent (libuv's job object) but a detached one does not; elsewhere
    // an ordinary child in the same process group survives its parent.
    const detached = process.platform === "win32"
    const grandchild = `
      const fs = require("node:fs")
      fs.writeFileSync(${JSON.stringify(started)}, "ready")
      const timer = setInterval(() => {
        if (!fs.existsSync(${JSON.stringify(probe)})) return
        fs.writeFileSync(${JSON.stringify(marker)}, "survived")
        clearInterval(timer)
      }, 25)
      setTimeout(() => clearInterval(timer), 10_000).unref()`
    await writeFile(
      script,
      `const { spawn } = require("node:child_process")
       spawn(process.execPath, ["-e", ${JSON.stringify(grandchild)}], { stdio: "ignore", detached: ${detached} }).unref()
       setInterval(() => {}, 1000)`,
    )
    const cli = new Cli([process.execPath, script])
    const result = await cli.run([], 1_500)
    expect(result).toMatchObject({ ok: false, timedOut: true })
    expect(result.message).toContain("did not finish within")
    expect(await exists(started)).toBe(true)
    await writeFile(probe, "check")
    await new Promise((resolve) => setTimeout(resolve, 750))
    expect(await exists(marker)).toBe(false)
  }, 15_000)

  test("exit code 0 with a failure sentence is not success", async () => {
    const script = join(dir, "fails.js")
    await writeFile(script, `console.log("Error: opencode-x is not configured"); process.exit(0)`)
    const result = await new Cli([process.execPath, script]).run(["plugin", "remove", "opencode-x"], 10_000)
    expect(result.ok).toBe(false)
    expect(classify(result)).toBe("not-configured")
    expect(meaningful("\u001b[31mError: boom {\n  at frame (x.js:1)\n[cause]: Error: deeper")).toBe("boom · deeper")
  })

  test("no command means no CLI", async () => {
    const result = await new Cli([]).run(["plugin", "add", "x"], 1_000)
    expect(result).toMatchObject({ ok: false, started: false })
  })
})
