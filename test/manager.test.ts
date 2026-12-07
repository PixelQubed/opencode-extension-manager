/**
 * The manager against a fake CLI and a fake server that both work on a real config directory, so every decision is
 * checked against what lands on disk.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { CONFIG_DIR_SCOPE } from "../src/core/descriptor"
import { evaluateRules, isControlSpec } from "../src/core/rules"
import { parseSpec } from "../src/core/spec"
import type { CliResult } from "../src/main/cli"
import { readConfig } from "../src/main/config"
import { Manager } from "../src/main/manager"
import type { RuntimePlugin } from "../src/main/runtime"

let dir = ""
let pluginDir = ""

const ok = (output: string): CliResult => ({ ok: true, started: true, timedOut: false, code: 0, output, message: output })

class FakeCli {
  readonly calls: string[][] = []
  readonly available = true
  constructor(private readonly path: () => string) {}
  private async edit(change: (plugins: unknown[]) => unknown[]) {
    let doc: { plugins?: unknown[] } = {}
    try {
      doc = JSON.parse(await readFile(this.path(), "utf8"))
    } catch {}
    doc.plugins = change(doc.plugins ?? [])
    await writeFile(this.path(), JSON.stringify(doc, null, 2))
  }
  async run(args: string[]) {
    this.calls.push(args)
    return ok("")
  }
  async add(target: string) {
    this.calls.push(["plugin", "add", target])
    await this.edit((plugins) => [...plugins, target])
    return ok(`${target} added to ${this.path()}`)
  }
  async remove(target: string) {
    this.calls.push(["plugin", "remove", target])
    await this.edit((plugins) => plugins.filter((entry) => entry !== target && (entry as { package?: string }).package !== target))
    return ok(`${target} removed from ${this.path()}`)
  }
}

/** Loads every configured package that no directive disables; ids are the package name without `opencode-`. */
class FakeRuntime {
  failing = new Set<string>()
  updates: string[][] = []
  async list(directory?: string): Promise<RuntimePlugin[]> {
    const global = await readConfig(dir)
    const project = directory ? await readConfig(directory) : undefined
    const set = { entries: [...global.entries, ...(project?.entries ?? [])], sequence: [...global.sequence, ...(project?.sequence ?? [])] }
    const out: RuntimePlugin[] = []
    for (const entry of set.entries) {
      // Directives, and bare ids such as a re-enabling "a", are not packages in this fake.
      if (isControlSpec(entry.spec) || /^[a-z.]+$/.test(entry.spec)) continue
      const spec = parseSpec(entry.spec)
      const id = spec.kind === "local" ? "local-plugin" : spec.name.replace(/^opencode-/, "")
      if (evaluateRules(set.sequence, id).disabled) continue
      out.push({
        id,
        source: spec.kind === "local" ? { type: "local", path: pluginDir } : { type: "package", target: entry.spec, version: spec.version || "9.9.9" },
        features: { server: true, gui: true },
        state: this.failing.has(entry.spec) ? { status: "failed", error: "boom" } : { status: "active" },
      })
    }
    return out
  }
  async check() {
    return []
  }
  async gui() {
    return undefined
  }
  async update(targets: string[]) {
    this.updates.push(targets)
  }
  projectList: string[] = []
  /** The configuration folders the fake server reports; undefined makes the call fail. */
  configFolderList: string[] | undefined = undefined
  async configFolders() {
    if (!this.configFolderList) throw new Error("not reachable")
    return this.configFolderList
  }
  async projects() {
    return this.projectList.map((directory, index) => ({ id: `p${index}`, directory }))
  }
}

const catalogue = {
  detail: async (name: string) => ({ name, error: "", versions: ["1.0.0", "1.1.0", "2.0.0"].map((version) => ({ version })) }),
  latest: async () => "2.0.0",
}

let cli: FakeCli
let runtime: FakeRuntime
let ids: Record<string, string>
let manager: Manager
let cache = ""
let history: Record<string, { at: number; options: unknown }[]>
let flags: Record<string, boolean>
/** When the fake server's event stream last connected; other events read as just now. */
let connectedAt = 0
const configPath = () => join(dir, "opencode.json")
const plugins = async () => (JSON.parse(await readFile(configPath(), "utf8")) as { plugins: unknown[] }).plugins

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "extension-manager-"))
  pluginDir = join(dir, "local-plugin")
  await mkdir(pluginDir)
  await writeFile(join(pluginDir, "index.ts"), "export default {}")
  cli = new FakeCli(configPath)
  runtime = new FakeRuntime()
  ids = {}
  history = {}
  flags = {}
  connectedAt = 0
  cache = join(dir, "cache")
  manager = new Manager({
    configDir: dir,
    opencodeVersion: "2.4.4",
    cli: cli as never,
    runtime: runtime as never,
    catalogue: catalogue as never,
    ids: { get: () => ids, set: (next) => void (ids = next) },
    cache,
    history: { get: () => history as never, set: (next) => void (history = next) },
    autoUpdate: { get: () => flags, set: (next) => void (flags = next) },
    lastEvent: (type) => (type === "stream.connected" ? connectedAt : Date.now()),
    pollMs: 5,
    settleMs: 300,
  })
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

const keyOf = async (spec: string) => (await manager.state()).entries.find((entry) => entry.spec === spec)!.key

describe("install", () => {
  test("adds an exact pin through the CLI and waits for the server", async () => {
    await writeFile(configPath(), JSON.stringify({ plugins: [] }))
    const result = await manager.install("opencode-a", "1.1.0")
    expect(result).toMatchObject({ ok: true, stages: { command: "succeeded", config: "succeeded", runtime: "succeeded" } })
    expect(cli.calls).toContainEqual(["plugin", "add", "opencode-a@1.1.0"])
    expect(await plugins()).toEqual(["opencode-a@1.1.0"])
    expect(result.state.entries[0]).toMatchObject({ pin: "exact", configured: "1.1.0", status: "active", id: "a" })
  })

  test("refuses ranges, invalid names and duplicates without running the CLI", async () => {
    await writeFile(configPath(), JSON.stringify({ plugins: ["opencode-a@1.0.0"] }))
    expect((await manager.install("opencode-b", "^1.0.0")).ok).toBe(false)
    expect((await manager.install("Not A Name", "1.0.0")).ok).toBe(false)
    const duplicate = await manager.install("opencode-a", "1.1.0")
    expect(duplicate.ok).toBe(false)
    expect(duplicate.message).toContain("already configured")
    expect(cli.calls).toEqual([])
  })

  test("a plugin that fails to load is reported as failed, not installed", async () => {
    await writeFile(configPath(), JSON.stringify({ plugins: [] }))
    runtime.failing.add("opencode-a@1.0.0")
    const result = await manager.install("opencode-a", "1.0.0")
    expect(result.ok).toBe(false)
    expect(result.stages.runtime).toBe("failed")
    expect(result.message).toContain("boom")
  })
})

describe("versions", () => {
  test("changing a version keeps options and position, and offers a revert", async () => {
    await writeFile(configPath(), JSON.stringify({ plugins: ["first", { package: "opencode-a@1.0.0", options: { x: 1 } }, "last"] }))
    const key = await keyOf("opencode-a@1.0.0")
    const result = await manager.setVersion(key, "opencode-a@1.0.0", "2.0.0")
    expect(result).toMatchObject({ ok: true, revert: "opencode-a@1.0.0" })
    expect(await plugins()).toEqual(["first", { package: "opencode-a@2.0.0", options: { x: 1 } }, "last"])
    const back = await manager.revert(key, "opencode-a@2.0.0", "opencode-a@1.0.0")
    expect(back.ok).toBe(true)
    expect(await plugins()).toEqual(["first", { package: "opencode-a@1.0.0", options: { x: 1 } }, "last"])
  })

  test("refuses unpublished versions and local references", async () => {
    await writeFile(configPath(), JSON.stringify({ plugins: ["opencode-a@1.0.0", pluginDir] }))
    expect((await manager.setVersion(await keyOf("opencode-a@1.0.0"), "opencode-a@1.0.0", "3.0.0")).message).toContain("not published")
    expect((await manager.setVersion(await keyOf(pluginDir), pluginDir, "1.0.0")).ok).toBe(false)
    expect(await plugins()).toEqual(["opencode-a@1.0.0", pluginDir])
  })

  test("updating an exact pin moves the pin; other specs go through the server", async () => {
    await writeFile(configPath(), JSON.stringify({ plugins: ["opencode-a@1.0.0", "opencode-b"] }))
    const pinned = await manager.update(await keyOf("opencode-a@1.0.0"), "opencode-a@1.0.0", "2.0.0")
    expect(pinned.ok).toBe(true)
    expect(await plugins()).toEqual(["opencode-a@2.0.0", "opencode-b"])
    await manager.update(await keyOf("opencode-b"), "opencode-b", "2.0.0")
    expect(runtime.updates).toEqual([["opencode-b"]])
    expect(await plugins()).toEqual(["opencode-a@2.0.0", "opencode-b"])
  })

  test("a stale key is refused", async () => {
    await writeFile(configPath(), JSON.stringify({ plugins: ["opencode-a@1.0.0"] }))
    const key = await keyOf("opencode-a@1.0.0")
    await writeFile(configPath(), JSON.stringify({ plugins: ["opencode-b@1.0.0"] }))
    const result = await manager.setVersion(key, "opencode-a@1.0.0", "2.0.0")
    expect(result.message).toContain("no longer in the config")
  })
})

describe("remove", () => {
  test("a local reference leaves the config, its directory stays", async () => {
    await writeFile(configPath(), JSON.stringify({ plugins: [pluginDir, "opencode-a@1.0.0"] }))
    const result = await manager.remove(await keyOf(pluginDir), pluginDir)
    expect(result.ok).toBe(true)
    expect(cli.calls.filter((call) => call[1] === "remove")).toEqual([])
    expect(await plugins()).toEqual(["opencode-a@1.0.0"])
    expect((await stat(join(pluginDir, "index.ts"))).isFile()).toBe(true)
  })

  test("a registry package is removed by the CLI", async () => {
    await writeFile(configPath(), JSON.stringify({ plugins: ["opencode-a@1.0.0"] }))
    const result = await manager.remove(await keyOf("opencode-a@1.0.0"), "opencode-a@1.0.0")
    expect(result).toMatchObject({ ok: true, stages: { command: "succeeded", config: "succeeded", runtime: "succeeded" } })
    expect(await plugins()).toEqual([])
  })

  test("the manager does not remove itself", async () => {
    await writeFile(configPath(), JSON.stringify({ plugins: ["@pixelqubed/opencode-extension-manager@0.2.0-rc.1"] }))
    const result = await manager.remove(await keyOf("@pixelqubed/opencode-extension-manager@0.2.0-rc.1"), "@pixelqubed/opencode-extension-manager@0.2.0-rc.1")
    expect(result.ok).toBe(false)
    expect(await plugins()).toEqual(["@pixelqubed/opencode-extension-manager@0.2.0-rc.1"])
  })
})

describe("enable and disable", () => {
  test("disable appends -id; enable deletes only that rule", async () => {
    await writeFile(configPath(), JSON.stringify({ plugins: ["opencode-a@1.0.0", "-other"] }))
    const off = await manager.setEnabled("a", false)
    expect(off.ok).toBe(true)
    expect(await plugins()).toEqual(["opencode-a@1.0.0", "-other", "-a"])
    expect(off.state.entries[0]).toMatchObject({ status: "disabled", rule: "-a", id: "a" })
    const on = await manager.setEnabled("a", true)
    expect(on.ok).toBe(true)
    expect(await plugins()).toEqual(["opencode-a@1.0.0", "-other"])
  })

  test("enable under a wildcard appends the documented re-enabling id", async () => {
    ids = { "npm:opencode-a": "a" }
    await writeFile(configPath(), JSON.stringify({ plugins: ["opencode-a@1.0.0", "-a.*"] }))
    const on = await manager.setEnabled("a", true)
    expect(on.ok).toBe(true)
    expect(await plugins()).toEqual(["opencode-a@1.0.0", "-a.*", "a"])
  })

  test("the id is remembered after the plugin was seen once", async () => {
    await writeFile(configPath(), JSON.stringify({ plugins: ["opencode-a@1.0.0"] }))
    await manager.state()
    expect(ids).toEqual({ "npm:opencode-a": "a" })
  })

  test("the manager does not disable itself, and an unknown id is refused", async () => {
    await writeFile(configPath(), JSON.stringify({ plugins: [] }))
    expect((await manager.setEnabled("extension-manager", false)).ok).toBe(false)
    expect((await manager.setEnabled("", false)).ok).toBe(false)
    expect(await plugins()).toEqual([])
  })
})

test("only one change runs at a time", async () => {
  await writeFile(configPath(), JSON.stringify({ plugins: [] }))
  const [first, second] = await Promise.all([manager.install("opencode-a", "1.0.0"), manager.install("opencode-b", "1.0.0")])
  expect(first.ok).toBe(true)
  expect(second.message).toContain("Another change")
})

test("update checks are read-only", async () => {
  await writeFile(configPath(), JSON.stringify({ plugins: ["opencode-a@1.0.0", "opencode-b@2.0.0"] }))
  const before = await readFile(configPath(), "utf8")
  const check = await manager.checkUpdates(false)
  expect(Object.fromEntries(check.items.map((item) => [item.key.split("#")[1], item.outdated]))).toEqual({ "0": true, "1": false })
  expect(await readFile(configPath(), "utf8")).toBe(before)
  expect(cli.calls).toEqual([])
})

test("an unpinned entry the server reports current is not updated", async () => {
  await writeFile(configPath(), JSON.stringify({ plugins: ["opencode-b"] }))
  runtime.check = async () => [{ id: "b", source: { type: "package", target: "opencode-b", version: "9.9.9" }, features: {}, state: { status: "active" } }] as never
  const result = await manager.update(await keyOf("opencode-b"), "opencode-b", "")
  expect(result).toMatchObject({ ok: true, stages: { command: "skipped", runtime: "unchanged" } })
  expect(runtime.updates).toEqual([])
})

/** Puts a package where OpenCode installs it for a spec: `<cache>/npm/<name>@<range or latest>/<stamp>/node_modules/<name>`. */
async function installCopy(name: string, range: string, version: string, extra: Record<string, unknown> = {}) {
  const root = join(cache, "npm", `${name}@${range}`, "1700000000000", "node_modules", name)
  await mkdir(root, { recursive: true })
  await writeFile(join(root, "package.json"), JSON.stringify({ name, version, ...extra }))
}

describe("version policy", () => {
  test("unpinning writes the bare name, keeps options, and turns nothing automatic on", async () => {
    await writeFile(configPath(), JSON.stringify({ plugins: [{ package: "opencode-a@1.0.0", options: { x: 1 } }] }))
    const result = await manager.setPolicy(await keyOf("opencode-a@1.0.0"), "opencode-a@1.0.0", { kind: "installed" })
    expect(result).toMatchObject({ ok: true, revert: "opencode-a@1.0.0" })
    expect(result.message).toContain("keeps this version")
    expect(await plugins()).toEqual([{ package: "opencode-a", options: { x: 1 } }])
    expect(result.state.entries[0]).toMatchObject({ pin: "bare", autoUpdate: "off" })
  })

  test("latest and ranges are marked as updated by OpenCode", async () => {
    await writeFile(configPath(), JSON.stringify({ plugins: ["opencode-a@1.0.0", "opencode-b@1.0.0"] }))
    const latest = await manager.setPolicy(await keyOf("opencode-a@1.0.0"), "opencode-a@1.0.0", { kind: "latest" })
    expect(latest.message).toContain("about once a day")
    const range = await manager.setPolicy(await keyOf("opencode-b@1.0.0"), "opencode-b@1.0.0", { kind: "range", range: "^1.0.0" })
    expect(range.ok).toBe(true)
    expect(await plugins()).toEqual(["opencode-a@latest", "opencode-b@^1.0.0"])
    expect(range.state.entries.map((entry) => entry.autoUpdate)).toEqual(["opencode", "opencode"])
  })

  test("a range or version nothing published matches is refused without writing", async () => {
    await writeFile(configPath(), JSON.stringify({ plugins: ["opencode-a@1.0.0"] }))
    const key = await keyOf("opencode-a@1.0.0")
    expect((await manager.setPolicy(key, "opencode-a@1.0.0", { kind: "range", range: "^3.0.0" })).message).toContain("No published version")
    expect((await manager.setPolicy(key, "opencode-a@1.0.0", { kind: "exact", version: "1.5.0" })).message).toContain("not published")
    expect((await manager.setPolicy(key, "opencode-a@1.0.0", { kind: "range", range: "latest-ish" })).ok).toBe(false)
    expect(await plugins()).toEqual(["opencode-a@1.0.0"])
  })

  test("the preview predicts the installed copy for unpinning, npm's latest when none is installed", async () => {
    await writeFile(configPath(), JSON.stringify({ plugins: ["opencode-a@1.0.0", "opencode-b@1.0.0"] }))
    await installCopy("opencode-a", "latest", "1.1.0")
    const a = await manager.previewPolicy(await keyOf("opencode-a@1.0.0"), "opencode-a@1.0.0", { kind: "installed" })
    expect(a).toMatchObject({ spec: "opencode-a", predicted: "1.1.0", basis: "installed", error: "" })
    const b = await manager.previewPolicy(await keyOf("opencode-b@1.0.0"), "opencode-b@1.0.0", { kind: "installed" })
    expect(b).toMatchObject({ predicted: "2.0.0", basis: "npm" })
    const range = await manager.previewPolicy(await keyOf("opencode-b@1.0.0"), "opencode-b@1.0.0", { kind: "range", range: "~1.0.0" })
    expect(range).toMatchObject({ spec: "opencode-b@~1.0.0", predicted: "1.0.0", basis: "range" })
  })

  test("the idle-update switch applies to bare entries only and changes no config", async () => {
    await writeFile(configPath(), JSON.stringify({ plugins: ["opencode-a@1.0.0", "opencode-b"] }))
    expect((await manager.setAutoUpdate(await keyOf("opencode-a@1.0.0"), "opencode-a@1.0.0", true)).ok).toBe(false)
    const on = await manager.setAutoUpdate(await keyOf("opencode-b"), "opencode-b", true)
    expect(on.ok).toBe(true)
    expect(on.state.entries.find((entry) => entry.spec === "opencode-b")?.autoUpdate).toBe("manager")
    expect(await plugins()).toEqual(["opencode-a@1.0.0", "opencode-b"])
    await manager.setAutoUpdate(await keyOf("opencode-b"), "opencode-b", false)
    expect(flags).toEqual({})
  })

  test("pinning turns the idle-update switch off, so unpinning again leaves it off", async () => {
    await writeFile(configPath(), JSON.stringify({ plugins: ["opencode-b"] }))
    await manager.setAutoUpdate(await keyOf("opencode-b"), "opencode-b", true)
    await manager.setPolicy(await keyOf("opencode-b"), "opencode-b", { kind: "exact", version: "1.0.0" })
    expect(flags).toEqual({})
    const again = await manager.setPolicy(await keyOf("opencode-b@1.0.0"), "opencode-b@1.0.0", { kind: "installed" })
    expect(again.state.entries[0]).toMatchObject({ pin: "bare", autoUpdate: "off" })
  })

  test("a pin written by hand also turns the switch off for good", async () => {
    await writeFile(configPath(), JSON.stringify({ plugins: ["opencode-b"] }))
    await manager.setAutoUpdate(await keyOf("opencode-b"), "opencode-b", true)
    await writeFile(configPath(), JSON.stringify({ plugins: ["opencode-b@1.0.0"] }))
    await manager.state()
    await writeFile(configPath(), JSON.stringify({ plugins: ["opencode-b"] }))
    expect((await manager.state()).entries[0]).toMatchObject({ autoUpdate: "off" })
  })
})

describe("options", () => {
  test("secrets are masked, kept on save, and never copied into the history", async () => {
    await writeFile(configPath(), JSON.stringify({ plugins: [{ package: "opencode-a@1.0.0", options: { apiKey: "sk-secret", level: 1 } }] }))
    const key = await keyOf("opencode-a@1.0.0")
    const info = await manager.optionsInfo(key, "opencode-a@1.0.0")
    expect(info.options).toEqual({ apiKey: "«hidden»", level: 1 })
    expect(info.secrets).toBe(1)
    const saved = await manager.setOptions(key, "opencode-a@1.0.0", { apiKey: "«hidden»", level: 2 }, info.options as never)
    expect(saved.ok).toBe(true)
    expect(await plugins()).toEqual([{ package: "opencode-a@1.0.0", options: { apiKey: "sk-secret", level: 2 } }])
    expect(JSON.stringify(history)).not.toContain("sk-secret")
    expect(Object.values(history)[0]?.[0]?.options).toEqual({ apiKey: "«hidden»", level: 1 })
    expect(await manager.revealOptions(key, "opencode-a@1.0.0")).toEqual({ apiKey: "sk-secret", level: 2 })
    // Rolling back puts the earlier masked value in the editor; the save restores the real secret, never the mask.
    const rolledBack = await manager.setOptions(key, "opencode-a@1.0.0", Object.values(history)[0]![0]!.options as never, { apiKey: "«hidden»", level: 2 })
    expect(rolledBack.ok).toBe(true)
    expect(await plugins()).toEqual([{ package: "opencode-a@1.0.0", options: { apiKey: "sk-secret", level: 1 } }])
  })

  test("a moved secret, a stale editor and an invalid value are refused", async () => {
    await writeFile(configPath(), JSON.stringify({ plugins: [{ package: "opencode-a@1.0.0", options: { token: "t-1" } }] }))
    const key = await keyOf("opencode-a@1.0.0")
    const base = (await manager.optionsInfo(key, "opencode-a@1.0.0")).options as never
    expect((await manager.setOptions(key, "opencode-a@1.0.0", { renamed: "«hidden»" }, base)).message).toContain("type it again")
    expect((await manager.setOptions(key, "opencode-a@1.0.0", { token: "«hidden»", x: 1 }, { token: "other" })).message).toContain("changed in the config")
    expect((await manager.setOptions(key, "opencode-a@1.0.0", [1] as never, base)).ok).toBe(false)
    expect(await plugins()).toEqual([{ package: "opencode-a@1.0.0", options: { token: "t-1" } }])
  })

  test("a declared schema is enforced, and removing options restores the plain string", async () => {
    await writeFile(join(pluginDir, "package.json"), JSON.stringify({
      name: "local-plugin",
      version: "0.1.0",
      opencode: { options: { type: "object", properties: { level: { type: "integer", minimum: 1 } }, additionalProperties: false } },
    }))
    await writeFile(configPath(), JSON.stringify({ plugins: [pluginDir] }))
    const key = await keyOf(pluginDir)
    const info = await manager.optionsInfo(key, pluginDir)
    expect(info).toMatchObject({ schemaSource: "package.json", installedVersion: "0.1.0", options: undefined })
    const bad = await manager.setOptions(key, pluginDir, { level: 0, other: true }, null)
    expect(bad.message).toContain("/level must be at least 1")
    expect(bad.message).toContain("/other")
    expect((await manager.setOptions(key, pluginDir, { level: 2 }, null)).ok).toBe(true)
    expect(await plugins()).toEqual([{ package: pluginDir, options: { level: 2 } }])
    expect((await manager.setOptions(key, pluginDir, null, { level: 2 })).ok).toBe(true)
    expect(await plugins()).toEqual([pluginDir])
  })
})

describe("status and scope", () => {
  test("a newer installed copy than the loaded one asks for a restart", async () => {
    await writeFile(configPath(), JSON.stringify({ plugins: ["opencode-a@1.0.0"] }))
    await installCopy("opencode-a", "1.0.0", "1.0.0")
    const ok = (await manager.state()).entries[0]!
    expect(ok).toMatchObject({ installedVersion: "1.0.0", runtimeVersion: "1.0.0", restartReason: "" })
    await writeFile(configPath(), JSON.stringify({ plugins: ["opencode-b"] }))
    await installCopy("opencode-b", "latest", "10.0.0")
    expect((await manager.state()).entries[0]).toMatchObject({ installedVersion: "10.0.0", runtimeVersion: "9.9.9", restartReason: "stale" })
  })

  test("a project's entries are listed with their scope and removed from the project file only", async () => {
    const project = join(dir, "project")
    await mkdir(project)
    await writeFile(join(project, "opencode.json"), JSON.stringify({ plugins: ["opencode-p@1.0.0"] }))
    await writeFile(configPath(), JSON.stringify({ plugins: ["opencode-a@1.0.0"] }))
    runtime.projectList = [project]
    const state = await manager.state(project)
    expect(state.scope).toBe(project)
    const entry = state.entries.find((candidate) => candidate.spec === "opencode-p@1.0.0")!
    expect(entry).toMatchObject({ scope: project, status: "active" })
    expect((await manager.state()).entries.map((candidate) => candidate.spec)).toEqual(["opencode-a@1.0.0"])
    const removed = await manager.remove(entry.key, entry.spec)
    expect(removed.ok).toBe(true)
    expect(cli.calls).toEqual([])
    expect(JSON.parse(await readFile(join(project, "opencode.json"), "utf8")).plugins).toEqual([])
    expect(await plugins()).toEqual(["opencode-a@1.0.0"])
  })

  test("a key naming a file outside the global config and reported projects is refused without reading or writing", async () => {
    const elsewhere = join(dir, "elsewhere")
    await mkdir(elsewhere)
    const foreign = join(elsewhere, "opencode.json")
    const text = JSON.stringify({ plugins: [{ package: "opencode-x@1.0.0", options: { apiKey: "secret" } }] })
    await writeFile(foreign, text)
    await writeFile(configPath(), JSON.stringify({ plugins: ["opencode-a@1.0.0"] }))
    const key = `${foreign}#0`
    for (const outcome of [
      await manager.remove(key, "opencode-x@1.0.0"),
      await manager.setVersion(key, "opencode-x@1.0.0", "1.1.0"),
      await manager.setPolicy(key, "opencode-x@1.0.0", { kind: "latest" }),
      await manager.revert(key, "opencode-x@1.0.0", "opencode-x@1.1.0"),
      await manager.update(key, "opencode-x", ""),
      await manager.setAutoUpdate(key, "opencode-x@1.0.0", true),
      await manager.setOptions(key, "opencode-x@1.0.0", {}, null),
    ]) {
      expect(outcome.ok).toBe(false)
      expect(outcome.message).toContain("not in a configuration this manager edits")
    }
    await expect(manager.revealOptions(key, "opencode-x@1.0.0")).rejects.toThrow("not in a configuration this manager edits")
    await expect(manager.optionsInfo(key, "opencode-x@1.0.0")).rejects.toThrow("not in a configuration this manager edits")
    expect((await manager.previewPolicy(key, "opencode-x@1.0.0", { kind: "latest" })).error).toContain("not in a configuration")
    // Another file name in the global folder is refused too.
    expect((await manager.remove(`${join(dir, "other.json")}#0`, "opencode-a@1.0.0")).message).toContain("not in a configuration")
    expect(await readFile(foreign, "utf8")).toBe(text)
    expect(cli.calls).toEqual([])
    // Once the server reports that folder as a project, its entries can be changed.
    runtime.projectList = [elsewhere]
    expect((await manager.remove(key, "opencode-x@1.0.0")).ok).toBe(true)
  })
})

describe("install from Git", () => {
  const SHA = "0123456789abcdef0123456789abcdef01234567"
  test("installs the confirmed spec and refuses the same repository twice", async () => {
    await writeFile(configPath(), JSON.stringify({ plugins: [] }))
    const result = await manager.installGit(`github:o/r#${SHA}`)
    expect(result).toMatchObject({ ok: true, stages: { command: "succeeded", config: "succeeded", runtime: "succeeded" } })
    expect(result.message).toMatch(/pinned to a commit/)
    expect(await plugins()).toEqual([`github:o/r#${SHA}`])
    const again = await manager.installGit("https://github.com/O/R#main")
    expect(again).toMatchObject({ ok: false, stages: { command: "skipped" } })
    expect(cli.calls.filter((call) => call[1] === "add")).toHaveLength(1)
  })

  test("says when the install follows a branch", async () => {
    await writeFile(configPath(), JSON.stringify({ plugins: [] }))
    expect((await manager.installGit("github:o/r#main")).message).toMatch(/may update it by itself/)
  })

  test("does not claim a bare Git spec updates itself", async () => {
    await writeFile(configPath(), JSON.stringify({ plugins: [] }))
    const result = await manager.installGit("github:o/r")
    expect(result.message).toMatch(/without a commit pin/)
    expect(result.message).not.toMatch(/update it by itself/)
  })

  test("refuses anything but a GitHub or GitLab spec", async () => {
    await writeFile(configPath(), JSON.stringify({ plugins: [] }))
    for (const spec of ["opencode-a", "https://example.com/o/r", "git+ssh://host/o/r"]) expect((await manager.installGit(spec)).ok).toBe(false)
    expect(cli.calls).toHaveLength(0)
  })
})

describe("plugin settings files", () => {
  const configuration = {
    format: 1,
    targets: [{
      kind: "file", id: "main", label: "Main settings", names: ["lp.jsonc", "lp.json"], project: "nearest", applies: "restart",
      initial: { $schema: "https://example.com/lp.schema.json" },
      schema: { inline: {
        type: "object", additionalProperties: false,
        properties: {
          $schema: { type: "string" },
          debug: { type: "boolean", default: false },
          token: { type: "string" },
          limits: { type: "object", properties: { turns: { type: "integer", default: 4, minimum: 1 } } },
        },
      } },
    }],
  }
  const file = () => join(dir, "lp.jsonc")
  const original = `{
  // owner's note
  "debug": false,
  "token": "s3cr3t",
  "legacy": 1, // older versions read this
}
`
  async function setup(withFile = true) {
    await writeFile(join(pluginDir, "package.json"), JSON.stringify({ name: "local-plugin", version: "0.1.0", opencode: { configuration } }))
    await writeFile(configPath(), JSON.stringify({ plugins: [pluginDir] }))
    if (withFile) await writeFile(file(), original)
    return keyOf(pluginDir)
  }

  test("reads each scope masked, with defaults and the global file inherited by projects", async () => {
    const project = join(dir, "proj")
    await mkdir(project)
    runtime.projectList = [project]
    const key = await setup()
    const info = await manager.settings(key, pluginDir)
    expect(info.descriptor.source).toBe("package")
    const main = info.files[0]!
    expect(main.scopes.map((scope) => scope.scope)).toEqual(["", project])
    expect(main.scopes[0]).toMatchObject({ file: file(), exists: true, secrets: 1, value: { debug: false, token: "«hidden»", legacy: 1 } })
    expect(main.scopes[1]).toMatchObject({ file: join(project, ".opencode", "lp.jsonc"), exists: false, value: undefined })
    // A secret in the global file is inherited as hidden: it never reaches the window through a project scope.
    expect(main.scopes[1]!.inherited).toMatchObject({ debug: false, token: "«hidden»", limits: { turns: 4 } })
    expect(JSON.stringify(info)).not.toContain("s3cr3t")
  })

  test("a save changes only what was edited: comments, unknown settings and hidden values stay", async () => {
    const key = await setup()
    const base = (await manager.settings(key, pluginDir)).files[0]!.scopes[0]!.value
    const saved = await manager.setSettings(key, pluginDir, "main", "", { debug: true, token: "«hidden»", legacy: 1, limits: { turns: 2 } }, base as never)
    expect(saved).toMatchObject({ ok: true, stages: { config: "succeeded" } })
    expect(saved.message).toContain("Restart the server")
    const text = await readFile(file(), "utf8")
    expect(text).toContain("// owner's note")
    expect(text).toContain('"token": "s3cr3t"')
    expect(text).toContain('"legacy": 1, // older versions read this')
    expect(text).toContain('"debug": true')
    expect(saved.state.entries[0]!.restartReason).toBe("settings")
    expect(Object.keys(history)).toEqual([expect.stringContaining("#main@")])
    connectedAt = Date.now() + 1
    expect((await manager.state()).entries[0]!.restartReason).toBe("")
  })

  test("keys reordered in the JSON editor save the edit, not a refusal", async () => {
    const key = await setup()
    const base = (await manager.settings(key, pluginDir)).files[0]!.scopes[0]!.value
    // Same values in another key order, with one setting added.
    const saved = await manager.setSettings(key, pluginDir, "main", "", { legacy: 1, token: "«hidden»", debug: false, limits: { turns: 3 } }, base as never)
    expect(saved).toMatchObject({ ok: true, stages: { config: "succeeded" } })
    const text = await readFile(file(), "utf8")
    expect(text).toContain("// owner's note")
    expect(text).toContain('"token": "s3cr3t"')
    expect(text).toContain('"turns": 3')
  })

  test("restoring an earlier value from the history keeps the actual secret in the file", async () => {
    const key = await setup()
    const base = (await manager.settings(key, pluginDir)).files[0]!.scopes[0]!.value
    expect((await manager.setSettings(key, pluginDir, "main", "", { debug: true, token: "«hidden»", legacy: 1 }, base as never)).ok).toBe(true)
    const after = (await manager.settings(key, pluginDir)).files[0]!.scopes[0]!
    const earlier = after.history[0]!.value
    expect(earlier).toEqual({ debug: false, token: "«hidden»", legacy: 1 })
    expect(JSON.stringify(history)).not.toContain("s3cr3t")
    expect((await manager.setSettings(key, pluginDir, "main", "", earlier as never, after.value as never)).ok).toBe(true)
    expect(await readFile(file(), "utf8")).toBe(original)
  })

  test("invalid values, stale editors, broken files and unknown projects are refused without writing", async () => {
    const key = await setup()
    const base = (await manager.settings(key, pluginDir)).files[0]!.scopes[0]!.value
    expect((await manager.setSettings(key, pluginDir, "main", "", { limits: { turns: 0 } }, base as never)).message).toContain("/limits/turns must be at least 1")
    expect((await manager.setSettings(key, pluginDir, "main", "", { debug: true }, { debug: true })).message).toContain("changed since the editor opened")
    expect((await manager.setSettings(key, pluginDir, "main", join(dir, "elsewhere"), { debug: true }, null)).message).toContain("the server does not report it")
    expect(await readFile(file(), "utf8")).toBe(original)
    await writeFile(file(), "{ broken")
    expect((await manager.setSettings(key, pluginDir, "main", "", { debug: true }, null)).message).toContain("does not parse")
    expect(await readFile(file(), "utf8")).toBe("{ broken")
  })

  test("a new project file is created with its initial lines, and its earlier state can be restored", async () => {
    const project = join(dir, "proj")
    await mkdir(project)
    runtime.projectList = [project]
    const key = await setup()
    const saved = await manager.setSettings(key, pluginDir, "main", project, { debug: true }, null)
    expect(saved.ok).toBe(true)
    const created = join(project, ".opencode", "lp.jsonc")
    expect(JSON.parse(await readFile(created, "utf8"))).toEqual({ $schema: "https://example.com/lp.schema.json", debug: true })
    const after = (await manager.settings(key, pluginDir)).files[0]!.scopes[1]!
    expect(after.history).toEqual([{ at: expect.any(Number), value: undefined }])
    // Clearing keeps the $schema line, so the plugin falls back to the global file and its defaults.
    expect((await manager.setSettings(key, pluginDir, "main", project, { $schema: "https://example.com/lp.schema.json" }, after.value as never)).ok).toBe(true)
    expect(JSON.parse(await readFile(created, "utf8"))).toEqual({ $schema: "https://example.com/lp.schema.json" })
  })

  test("the OPENCODE_CONFIG_DIR layer comes from the server, and values set again later are marked, not shown as used", async () => {
    const project = join(dir, "proj")
    const extra = join(dir, "extra")
    await mkdir(project)
    await mkdir(extra)
    runtime.projectList = [project]
    const layered = {
      format: 1,
      targets: [{
        kind: "file", id: "main", label: "Main settings", names: ["lp.jsonc"], project: "nearest", configDir: true, applies: "restart",
        combine: { "/tools": "union", "/limits": "replace" },
        schema: { inline: { type: "object", properties: { debug: { type: "boolean", default: false }, tools: { type: "array", items: { type: "string" } }, limits: { type: "object", additionalProperties: { type: "number" } } } } },
      }],
    }
    await writeFile(join(pluginDir, "package.json"), JSON.stringify({ name: "local-plugin", version: "0.1.0", opencode: { configuration: layered } }))
    await writeFile(configPath(), JSON.stringify({ plugins: [pluginDir] }))
    await writeFile(join(dir, "lp.jsonc"), JSON.stringify({ debug: false, tools: ["a"], limits: { x: 1, y: 2 } }))
    await writeFile(join(extra, "lp.jsonc"), JSON.stringify({ debug: true, tools: ["b"], limits: { x: 5 } }))
    const key = await keyOf(pluginDir)

    // The server cannot be asked and Desktop has no OPENCODE_CONFIG_DIR: the layer is unknown, and said to be.
    let main = (await manager.settings(key, pluginDir)).files[0]!
    expect(main.folderNote).toBe("unknown")
    expect(main.scopes.map((scope) => scope.scope)).toEqual(["", project])

    // The server reads its default folder: no such layer, nothing to doubt.
    runtime.configFolderList = [dir]
    main = (await manager.settings(key, pluginDir)).files[0]!
    expect(main.folderNote).toBe("")
    expect(main.scopes.map((scope) => scope.layer)).toEqual(["global", "project"])

    // The server reads another folder: that is OPENCODE_CONFIG_DIR, read after the global file and before projects.
    runtime.configFolderList = [extra, join(project, ".opencode")]
    main = (await manager.settings(key, pluginDir)).files[0]!
    expect(main).toMatchObject({ folderNote: "server", configDir: extra })
    expect(main.scopes.map((scope) => scope.scope)).toEqual(["", CONFIG_DIR_SCOPE, project])
    const [global, env, own] = main.scopes
    expect(global!.overriddenBy).toEqual([
      { pointer: "/debug", scope: CONFIG_DIR_SCOPE, adds: false },
      { pointer: "/tools", scope: CONFIG_DIR_SCOPE, adds: true },
      { pointer: "/limits", scope: CONFIG_DIR_SCOPE, adds: false },
    ])
    expect(env!.inherited).toEqual({ debug: false, tools: ["a"], limits: { x: 1, y: 2 } })
    // A project inherits both, with the list added to and the map replaced whole, as the plugin merges them.
    expect(own!.inherited).toEqual({ debug: true, tools: ["a", "b"], limits: { x: 5 } })
    expect(own!.overriddenBy).toEqual([])

    // Saving there edits that folder's file only.
    const saved = await manager.setSettings(key, pluginDir, "main", CONFIG_DIR_SCOPE, { debug: false, tools: ["b"], limits: { x: 5 } }, env!.value as never)
    expect(saved.ok).toBe(true)
    expect(JSON.parse(await readFile(join(extra, "lp.jsonc"), "utf8"))).toMatchObject({ debug: false })
    expect(JSON.parse(await readFile(join(dir, "lp.jsonc"), "utf8"))).toMatchObject({ debug: false, tools: ["a"] })

    // Desktop's own OPENCODE_CONFIG_DIR is used only while the server cannot be asked, and said to be unconfirmed.
    runtime.configFolderList = undefined
    const desktop = new Manager({ configDir: extra, defaultConfigDir: dir, envConfigDir: extra, opencodeVersion: "2.4.5", cli: cli as never, runtime: runtime as never, catalogue: {} as never, ids: { get: () => ids, set: () => undefined }, cache })
    // With OPENCODE_CONFIG_DIR set, the entry lives in that folder's config, and that is the key the window holds.
    await writeFile(join(extra, "opencode.json"), JSON.stringify({ plugins: [pluginDir] }))
    const desktopKey = (await desktop.state()).entries.find((entry) => entry.spec === pluginDir)!.key
    const viaWindow = (await desktop.settings(desktopKey, pluginDir)).files[0]!
    expect(viaWindow).toMatchObject({ folderNote: "window", configDir: extra })
    // A scope the plugin does not read is refused.
    runtime.configFolderList = [dir]
    expect((await manager.setSettings(key, pluginDir, "main", CONFIG_DIR_SCOPE, { debug: true }, null)).message).toContain("does not read settings for that scope")
  })

  test("a plugin without a covering description gets no settings files", async () => {
    await writeFile(configPath(), JSON.stringify({ plugins: [pluginDir] }))
    const key = await keyOf(pluginDir)
    const info = await manager.settings(key, pluginDir)
    expect(info).toMatchObject({ files: [], none: "", descriptor: { source: "" } })
    expect((await manager.setSettings(key, pluginDir, "main", "", {}, null)).message).toContain("No verified settings description")
  })
})
