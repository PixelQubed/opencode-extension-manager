/**
 * The main-process entry: wires the manager to the Desktop app's own CLI, server endpoint, storage and log.
 */
import { mkdir, readFile, rename, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { join } from "node:path"
import type { MainContext } from "@opencode/plugin/gui/main"
import { Schema } from "effect"
import { Catalogue, type CacheRecord, type CacheStore } from "../core/catalogue"
import { NPM_REGISTRY, NpmClient } from "../core/npm"
import { OpenDockClient } from "../core/opendock"
import type { SearchInput } from "../types"
import { Manager as ManagerIpc } from "../contract"
import { Cli } from "./cli"
import { configDir } from "./config"
import { Manager } from "./manager"
import { Runtime } from "./runtime"

function cacheDir(): string {
  const xdg = process.env.XDG_CACHE_HOME
  return join(xdg ? xdg : join(homedir(), ".cache"), "opencode", "extension-manager")
}

/** The catalogue cache as one JSON file, written atomically; a damaged file reads as empty. */
function fileStore(path: string): CacheStore {
  return {
    async load() {
      try {
        const parsed = JSON.parse(await readFile(path, "utf8")) as { v?: number; records?: Record<string, CacheRecord> }
        return parsed.v === 1 && parsed.records ? parsed.records : {}
      } catch {
        return {}
      }
    },
    async save(records) {
      await mkdir(join(path, ".."), { recursive: true })
      const tmp = `${path}.${process.pid}.tmp`
      await writeFile(tmp, JSON.stringify({ v: 1, records }))
      await rename(tmp, path)
    },
  }
}

const json = <T>(value: T) => JSON.parse(JSON.stringify(value)) as Schema.Json

export function main(ctx: MainContext): void {
  const registry = typeof ctx.options.registry === "string" && /^https?:\/\//.test(ctx.options.registry) ? ctx.options.registry.replace(/\/+$/, "") : NPM_REGISTRY
  const catalogue = new Catalogue(new OpenDockClient(), new NpmClient(fetch, registry), fileStore(join(cacheDir(), "catalogue.json")))
  const ids = ctx.storage.store("ids", { schema: Schema.Record(Schema.String, Schema.String), initial: {} })
  const manager = new Manager({
    configDir: configDir(),
    opencodeVersion: ctx.cli.version,
    cli: new Cli(ctx.cli.command),
    runtime: new Runtime(() => ctx.serverEndpoints.get("sidecar")),
    catalogue,
    ids: { get: () => ids.value, set: (next) => ids.set(next) },
  })
  const logged = <T>(name: string, run: () => Promise<T>) =>
    run().catch((error: unknown) => {
      ctx.log.write("error", "extension manager call failed", { method: name, error: error instanceof Error ? error.message : String(error) })
      throw error
    })
  const mutation = <T extends { ok: boolean; message: string }>(name: string, run: () => Promise<T>) =>
    logged(name, async () => {
      const result = await run()
      ctx.log.write(result.ok ? "info" : "warn", "extension manager change", { method: name, ok: result.ok, message: result.message })
      return json(result)
    })

  ctx.provide(ManagerIpc, {
    snapshot: () => logged("snapshot", async () => json(await manager.state())),
    checkUpdates: (input) => logged("checkUpdates", async () => json(await manager.checkUpdates(input.refresh))),
    search: (input) => logged("search", async () => json(await catalogue.search(input as SearchInput, ctx.cli.version))),
    detail: (input) => logged("detail", async () => json(await catalogue.detail(input.name, ctx.cli.version, input.refresh))),
    install: (input) => mutation("install", () => manager.install(input.name, input.version)),
    remove: (input) => mutation("remove", () => manager.remove(input.key, input.spec)),
    setVersion: (input) => mutation("setVersion", () => manager.setVersion(input.key, input.spec, input.version)),
    revert: (input) => mutation("revert", () => manager.revert(input.key, input.spec, input.previous)),
    update: (input) => mutation("update", () => manager.update(input.key, input.spec, input.version)),
    setEnabled: (input) => mutation("setEnabled", () => manager.setEnabled(input.id, input.enabled)),
    clearCache: () => logged("clearCache", async () => (await catalogue.clear(), true)),
  })
}
