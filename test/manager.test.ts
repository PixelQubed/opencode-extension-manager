/**
 * The manager against a fake CLI and a fake server that both work on a real config directory, so every decision is
 * checked against what lands on disk.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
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
  async list(): Promise<RuntimePlugin[]> {
    const set = await readConfig(dir)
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
  async update(targets: string[]) {
    this.updates.push(targets)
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
  manager = new Manager({
    configDir: dir,
    opencodeVersion: "2.4.4",
    cli: cli as never,
    runtime: runtime as never,
    catalogue: catalogue as never,
    ids: { get: () => ids, set: (next) => void (ids = next) },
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
    await writeFile(configPath(), JSON.stringify({ plugins: ["opencode-extension-manager@0.1.0"] }))
    const result = await manager.remove(await keyOf("opencode-extension-manager@0.1.0"), "opencode-extension-manager@0.1.0")
    expect(result.ok).toBe(false)
    expect(await plugins()).toEqual(["opencode-extension-manager@0.1.0"])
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
