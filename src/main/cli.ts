/**
 * The official `opencode plugin …` commands, run with the exact CLI the Desktop app reports (`ctx.cli.command`).
 *
 * Adapted from meiyx7/opencode-plugin-hub (src/gui/cli.ts, MIT):
 * - argument arrays only, never a shell string;
 * - exit code 0 is not enough: "is not configured" and similar sentences are failures;
 * - a deadline stops the child and everything it started (the package manager `plugin add` runs), and is reported
 *   as a timeout, never as success;
 * - output is kept, trimmed, so the page can show the CLI's own words.
 */
import { type ChildProcess, spawn } from "node:child_process"
import { join } from "node:path"

export interface CliResult {
  readonly ok: boolean
  readonly started: boolean
  readonly timedOut: boolean
  readonly code: number
  readonly output: string
  /** The last meaningful lines, without ANSI codes and stack frames. */
  readonly message: string
}

export type CliStatus = "added" | "already" | "removed" | "not-configured" | "failed" | "unknown"

const ANSI = /\u001b\[[0-9;]*[A-Za-z]/g
const OUTPUT_LIMIT = 64 * 1024
const FAILURES = [/is not configured/i, /^Error:/m, /NpmInstallFailedError/i, /No matching version/i, /has no .* entrypoint/i]

export function meaningful(output: string): string {
  return output
    .replace(ANSI, "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !/^at\s/.test(line) && !/^[\^{}()]\s*$/.test(line))
    .map((line) => line.replace(/^\[cause\]:\s*/i, "").replace(/^(?:[A-Za-z]*Error):\s*/, "").replace(/\s*\{\s*$/, ""))
    .filter(Boolean)
    .slice(-3)
    .join(" · ")
    .slice(0, 400)
}

export function classify(result: CliResult): CliStatus {
  const text = result.output.replace(ANSI, "")
  if (/is already configured/i.test(text)) return "already"
  if (/is not configured/i.test(text)) return "not-configured"
  if (!result.ok) return "failed"
  if (/added to|installed/i.test(text)) return "added"
  if (/removed from/i.test(text)) return "removed"
  return "unknown"
}

/**
 * Stops a child and every process it started. Killing only the child would leave `opencode plugin add`'s package
 * manager running after the timeout was reported, still able to change the cache and the config.
 * - Windows: `taskkill /T /F` on the child's process tree, from System32 so no other `taskkill` is picked up.
 * - Elsewhere: the child leads its own process group (it is spawned detached), and the whole group is signalled.
 */
export function killTree(child: ChildProcess, platform: NodeJS.Platform = process.platform): void {
  const pid = child.pid
  if (pid === undefined) {
    child.kill()
    return
  }
  if (platform === "win32") {
    const taskkill = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "taskkill.exe")
    const killer = spawn(taskkill, ["/pid", String(pid), "/T", "/F"], { stdio: "ignore", windowsHide: true })
    killer.on("error", () => child.kill())
    killer.on("exit", (code) => {
      if (code !== 0) child.kill()
    })
    return
  }
  try {
    process.kill(-pid, "SIGTERM")
  } catch {
    child.kill()
  }
}

export class Cli {
  constructor(
    private readonly command: readonly string[],
    private readonly env: NodeJS.ProcessEnv = process.env,
  ) {}

  get available(): boolean {
    return this.command.length > 0
  }

  run(args: readonly string[], timeoutMs: number, cwd?: string): Promise<CliResult> {
    if (this.command.length === 0) {
      return Promise.resolve({ ok: false, started: false, timedOut: false, code: -1, output: "", message: "The OpenCode CLI is not available to the Desktop app." })
    }
    const [bin, ...prefix] = this.command
    return new Promise((resolve) => {
      let output = ""
      let started = false
      let timedOut = false
      let settled = false
      const finish = (code: number, extra = "") => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        const all = `${output}${extra}`
        resolve({
          ok: started && !timedOut && code === 0 && !FAILURES.some((pattern) => pattern.test(all)),
          started,
          timedOut,
          code,
          output: all,
          message: timedOut ? `opencode ${args.join(" ")} did not finish within ${Math.round(timeoutMs / 1000)} s and was stopped.` : meaningful(all),
        })
      }
      let child: ReturnType<typeof spawn>
      try {
        // Detached outside Windows, so the child leads a process group that a timeout can stop as a whole.
        child = spawn(bin!, [...prefix, ...args], { cwd, env: this.env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true, detached: process.platform !== "win32" })
      } catch (error) {
        finish(-1, String(error))
        return
      }
      const timer = setTimeout(() => {
        timedOut = true
        killTree(child)
        setTimeout(() => finish(-1), 3_000)
      }, timeoutMs)
      const append = (chunk: unknown) => {
        if (output.length < OUTPUT_LIMIT) output = (output + String(chunk)).slice(0, OUTPUT_LIMIT)
      }
      child.stdout?.on("data", append)
      child.stderr?.on("data", append)
      child.on("spawn", () => (started = true))
      child.on("error", (error) => finish(-1, `\n${error.message}`))
      child.on("close", (code) => finish(code ?? -1))
    })
  }

  add(target: string, cwd?: string) {
    return this.run(["plugin", "add", target], 180_000, cwd)
  }

  remove(target: string, cwd?: string) {
    return this.run(["plugin", "remove", target], 60_000, cwd)
  }
}
