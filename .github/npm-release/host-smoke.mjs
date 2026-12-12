import { execFile, spawn } from "node:child_process"
import { randomBytes } from "node:crypto"
import { once } from "node:events"
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path"
import { createInterface } from "node:readline"
import { setTimeout as wait } from "node:timers/promises"
import { pathToFileURL } from "node:url"
import { promisify } from "node:util"

const run = promisify(execFile)
const env = process.env
const packageName = env.RELEASE_NAME
const pluginIds = new Map([
  ["@pixelqubed/opencode-configurator", "configurator"],
  ["@pixelqubed/opencode-extension-manager", "extension-manager"],
  ["@pixelqubed/opencode-status-bar", "status-bar"],
  ["@pixelqubed/opencode-wide-mode", "wide-mode"],
])
const pluginId = pluginIds.get(packageName)
const phase = env.RELEASE_SMOKE_PHASE
const stage = env.RELEASE_SMOKE_STAGE
const hostId = env.RELEASE_HOST_ID ?? ""
const hostVersion = env.RELEASE_HOST_VERSION ?? ""
const candidate = env.RELEASE_VERSION
const previous = env.RELEASE_PREVIOUS_LATEST
const packageVersion = phase === "seed" ? previous : candidate

function requireCondition(condition, message) {
  if (!condition) throw new Error(message)
}

async function json(path) {
  return JSON.parse(await readFile(path, "utf8"))
}

function validate() {
  requireCondition(pluginId, "The package has no registered OpenCode smoke contract")
  requireCondition(["install", "seed", "upgrade"].includes(phase), "Unknown release smoke phase")
  requireCondition(["packed", "published"].includes(stage), "Unknown release smoke stage")
  requireCondition(/^[a-z0-9-]+$/.test(hostId) && /^2\.\d+\.\d+$/.test(hostVersion), "Pin an exact OpenCode 2.x host")
  requireCondition(packageVersion, "The phase needs an exact package version")
  requireCondition(phase === "install" || previous, "The upgrade phases require the previous published version")
}

async function consumerPackage(consumer) {
  const root = await realpath(consumer)
  const installed = await realpath(join(root, "node_modules", packageName))
  const location = relative(root, installed)
  requireCondition(location === join("node_modules", packageName), "Expected the installed release package inside this consumer")
  const manifest = await json(join(installed, "package.json"))
  requireCondition(manifest.name === packageName && manifest.version === packageVersion,
    "Installed package identity or version differs from the release input")
  const gui = manifest.exports?.["./gui-experimental"]
  requireCondition(typeof gui === "string", "Installed package lacks its Desktop entry point")
  const entry = relative(installed, await realpath(resolve(installed, gui)))
  requireCondition(entry && !isAbsolute(entry) && entry !== ".." && !entry.startsWith(".." + sep),
    "Desktop entry point must resolve inside the installed package")
  return installed
}

async function childEnvironment(root) {
  const safe = new Set(["PATH", "PATHEXT", "SYSTEMROOT", "WINDIR", "COMSPEC", "PROCESSOR_ARCHITECTURE"])
  const child = Object.fromEntries(Object.entries(env).filter(([key]) => safe.has(key.toUpperCase())))
  for (const [key, folder] of Object.entries({
    HOME: "home", USERPROFILE: "home", APPDATA: "roaming", LOCALAPPDATA: "local", TMP: "tmp", TEMP: "tmp", TMPDIR: "tmp",
    XDG_CONFIG_HOME: "config", XDG_STATE_HOME: "state", XDG_DATA_HOME: "data", XDG_CACHE_HOME: "cache",
    CODEX_HOME: "codex", CLAUDE_CONFIG_DIR: "claude", NPM_CONFIG_CACHE: "npm-cache",
  })) {
    child[key] = join(root, folder)
    await mkdir(child[key], { recursive: true })
  }
  const npmrc = join(root, "empty-npmrc")
  const npmGlobals = join(root, "empty-npmrc-global")
  await writeFile(npmrc, "")
  await writeFile(npmGlobals, "")
  Object.assign(child, {
    CI: "true", NO_COLOR: "1", NPM_CONFIG_USERCONFIG: npmrc, NPM_CONFIG_GLOBALCONFIG: npmGlobals,
    NPM_CONFIG_UPDATE_NOTIFIER: "false", OPENCODE_DISABLE_AUTOUPDATE: "1", OPENCODE_DISABLE_MODELS_FETCH: "1",
    OPENCODE_DISABLE_PROJECT_CONFIG: "1", OPENCODE_DISABLE_CLAUDE_CODE: "1", OPENCODE_DISABLE_FILEWATCHER: "1",
    OPENCODE_CODEX_PATH: join(root, "absent-codex"), AGY_BIN: join(root, "absent-agy"),
    CLAUDE_CODE_PATH: join(root, "absent-claude"),
  })
  return child
}

async function pinnedBinary(root, child) {
  const system = { linux: "linux", win32: "windows", darwin: "darwin" }[process.platform]
  requireCondition(system && ["x64", "arm64"].includes(process.arch), "No pinned binary for this runner")
  const hostPackage = "@opencode/cli-" + system + "-" + process.arch
  const prefix = join(root, "host")
  const installed = join(prefix, "node_modules", hostPackage)
  if (phase !== "upgrade") {
    await mkdir(prefix)
    await writeFile(join(prefix, "package.json"), JSON.stringify({ name: "release-host-smoke", version: "0.0.0", private: true }),
      { flag: "wx" })
    const npm = process.platform === "win32" ? process.execPath : "npm"
    const cli = process.platform === "win32" ? [join(dirname(process.execPath), "node_modules/npm/bin/npm-cli.js")] : []
    const options = { env: child, cwd: prefix, timeout: 180_000, windowsHide: true }
    const chosen = await run(npm, [...cli, "prefix"], options)
    requireCondition(await realpath(chosen.stdout.trim()) === await realpath(prefix), "npm selected a different install root")
    await run(npm, [...cli, "install", "--ignore-scripts", "--no-audit", "--no-fund", "--no-save",
      "--no-package-lock", "--registry=https://registry.npmjs.org", "--prefix", prefix, hostPackage + "@" + hostVersion],
    options)
  }
  const manifest = await json(join(installed, "package.json"))
  requireCondition(manifest.name === hostPackage && manifest.version === hostVersion, "Pinned host identity differs")
  return join(installed, "bin", process.platform === "win32" ? "opencode.exe" : "opencode")
}

async function hostSmoke(binary, project, child, test) {
  const version = await run(binary, ["--version"], { cwd: project, env: child, windowsHide: true, timeout: 15000 })
  requireCondition([hostVersion, "opencode v" + hostVersion].includes(version.stdout.trim()),
    "Expected OpenCode " + hostVersion + " from the pinned binary, received " + JSON.stringify(version.stdout.trim().slice(0, 100)))
  const server = spawn(binary, ["serve", "--stdio", "--hostname", "127.0.0.1", "--port", "0"], {
    cwd: project, env: child, stdio: ["pipe", "pipe", "ignore"], windowsHide: true,
  })
  server.stdin.on("error", () => {})
  const closed = once(server, "close")
  const lines = createInterface({ input: server.stdout, crlfDelay: Infinity })
  try {
    const ready = await Promise.race([once(lines, "line"), closed.then(() => []), wait(30_000, [], { ref: false })])
    requireCondition(ready.length, "OpenCode did not announce its isolated loopback endpoint")
    const url = new URL(JSON.parse(ready[0]).url)
    requireCondition(url.hostname === "127.0.0.1" && url.protocol === "http:" && url.port, "Invalid loopback endpoint")
    const authorization = "Basic " + Buffer.from("opencode:" + child.OPENCODE_PASSWORD).toString("base64")
    const call = async (path, input) => {
      const route = new URL(path, url)
      route.searchParams.set("location[directory]", project)
      const response = await fetch(route, {
        method: input === undefined ? "GET" : "POST",
        headers: { Authorization: authorization, "Content-Type": "application/json" },
        body: input === undefined ? undefined : JSON.stringify({ input }),
        redirect: "error", signal: AbortSignal.timeout(15000),
      })
      requireCondition(response.ok, path + " returned HTTP " + response.status)
      return response.json()
    }
    const deadline = Date.now() + 12000
    let active
    do {
      const { data } = await call("/api/plugin")
      active = data.find(plugin => plugin.id === pluginId && plugin.state?.status === "active")
      if (!active) await wait(150)
    } while (!active && Date.now() < deadline)
    requireCondition(active, "Installed release did not register as " + pluginId)
    const outcome = await test(call)
    const { data: sessions } = await call("/api/session")
    requireCondition(Array.isArray(sessions?.items ?? sessions) && (sessions?.items ?? sessions).length === 0,
      "The signed-out smoke must leave zero model sessions")
    return outcome
  } finally {
    lines.close()
    server.stdin.end()
    let status = await Promise.race([closed, wait(12000, null, { ref: false })])
    if (status === null) {
      server.kill()
      status = await Promise.race([closed, wait(8000, null, { ref: false })])
    }
    if (status === null) {
      server.kill("SIGKILL")
      await closed
    }
    requireCondition(status?.[0] === 0, "Isolated OpenCode did not shut down cleanly")
  }
}

export async function statusBarSmoke(call, root, phase, previous) {
  const rpc = async (method, input = {}) => (await call("/api/rpc/status-bar/" + method, input)).output
  requireCondition((await rpc("state")).version === 2, "Unexpected Status Bar telemetry schema")
  const providerID = "release-smoke"
  const recorded = join(root, "status-bar-seed.json")
  if (phase === "upgrade") {
    // Published contributions live only in memory. Check both history selectors before sending a fresh sample.
    const { key } = await json(recorded)
    const scoped = await rpc("history", { providerID, accountKey: key })
    requireCondition(Object.keys(scoped).length === 0 && Object.keys(await rpc("history", { providerID })).length === 0,
      "Contributed telemetry survived the restart or was attributed to a current account")
  }
  const used = phase === "upgrade" ? 61 : 37
  const { accepted } = await rpc("publish", {
    contract: 1, contributor: "fixture", providerID,
    account: { key: "release-fixture", label: "Release fixture" },
    windows: [{ id: "quota", kind: "weekly", basis: "reported", usedPercent: used, resetsAt: Date.now() + 604800000 }],
  })
  requireCondition(accepted, "The Status Bar telemetry RPC refused a fictional package-smoke sample")
  const row = (await rpc("state")).providers.find(item => item.providerID === providerID)
  const key = row?.account?.key
  requireCondition(key, "The accepted sample did not appear in the telemetry state")
  const series = await rpc("history", phase === "seed" && previous === "1.1.1" ? { providerID } : { providerID, accountKey: key })
  requireCondition(series["fixture:quota"]?.samples.at(-1)?.used === used, "The sample did not reach the history RPC")
  if (phase === "seed") await writeFile(recorded, JSON.stringify({ key }), { flag: "wx" })
  return phase === "upgrade" ? "contribution isolation and fresh scoped history" : "telemetry RPC and scoped read contract"
}

async function main() {
  validate()
  const consumer = env[phase === "install" ? "RELEASE_CANDIDATE_DIR" : "RELEASE_UPGRADE_DIR"]
  requireCondition(consumer, "Missing isolated release consumer directory")
  const installed = await consumerPackage(consumer)
  const disposable = phase === "install"
  const root = disposable ? await mkdtemp(join(await realpath(tmpdir()), "opencode-release-smoke-")) :
    join(await realpath(consumer), "release-host-smoke", hostId)
  if (phase === "seed") await mkdir(root, { recursive: true })
  try {
    const child = await childEnvironment(root)
    const binary = await pinnedBinary(root, child)
    const config = join(root, "config", "opencode")
    const filename = join(config, "opencode.json")
    const selected = JSON.stringify({ plugins: [pathToFileURL(installed).href] }) + "\n"
    const project = join(root, "project")
    if (phase !== "upgrade") {
      await mkdir(config)
      await mkdir(project)
      await writeFile(filename, selected, { flag: "wx" })
    } else {
      requireCondition(await readFile(filename, "utf8") === selected, "Seed configuration or installed package path changed")
    }
    const emptyBin = join(root, "empty-bin")
    await mkdir(emptyBin, { recursive: true })
    for (const key of Object.keys(child)) if (key.toUpperCase() === "PATH") delete child[key]
    Object.assign(child, {
      PATH: emptyBin,
      OPENCODE_CONFIG: filename, OPENCODE_CONFIG_DIR: config, OPENCODE_PASSWORD: randomBytes(24).toString("hex"),
      NPM_CONFIG_OFFLINE: "true", HTTPS_PROXY: "http://127.0.0.1:1", HTTP_PROXY: "http://127.0.0.1:1",
      NO_PROXY: "127.0.0.1,localhost",
    })
    const contract = await hostSmoke(binary, project, child, call =>
      pluginId === "status-bar" ? statusBarSmoke(call, root, phase, previous) : "host registration and installed Desktop entry point",
    )
    requireCondition(await readFile(filename, "utf8") === selected, "OpenCode changed the isolated consumer configuration")
    console.log(JSON.stringify({ package: packageName, version: packageVersion, phase, stage, host: hostId,
      hostVersion, pluginId, contract, desktopRendering: "separate acceptance" }))
  } finally {
    if (disposable) await rm(root, { recursive: true, force: true, maxRetries: 3 })
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main().catch(error => {
  console.error("OpenCode consumer smoke:", error.message)
  process.exitCode = 1
})
