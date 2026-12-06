/**
 * The main-process entry: wires the manager to the Desktop app's own CLI, server endpoint, storage and log, and
 * tells open windows when anything they show may have changed:
 * - the server's event stream (plugin and config events), followed for its event types only;
 * - the global config directory, watched, for edits made outside OpenCode;
 * - restart and idle-update status changes.
 * Windows re-read the state on `changed`, at most every 400 ms, so no manual refresh is needed.
 */
import { type FSWatcher, watch } from "node:fs"
import { mkdir, readFile, rename, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { join } from "node:path"
import type { MainContext } from "@opencode/plugin/gui/main"
import { Schema } from "effect"
import { Catalogue, type CacheRecord, type CacheStore } from "../core/catalogue"
import { NPM_REGISTRY, NpmClient } from "../core/npm"
import { OpenDockClient, readAvatar } from "../core/opendock"
import { isPackageName } from "../core/spec"
import { type SourceConfig, addSource, pinGitSpec, removeSource, resolveCommit, updateSource, withBuiltins } from "../core/sources"
import type { SearchInput, SourceEdited } from "../types"
import { Manager as ManagerIpc } from "../contract"
import { Intelligence } from "./intelligence"
import { guardedFetch } from "./guarded-fetch"
import { Cli } from "./cli"
import { configDir, defaultConfigDir } from "./config"
import { IdleUpdater } from "./idle-update"
import { Icons } from "./icons"
import { type SelfSettings, readSelfSettings } from "./self-settings"
import { Manager } from "./manager"
import { SchemaStore } from "./plugin-settings"
import { Restart, relaunchElectron } from "./restart"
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

/** Whether `opencode service status` names the server at `endpoint`; loopback names are treated as one host. */
export function sameServer(statusOutput: string, endpoint: string | undefined): { ok: boolean; message: string } {
  const found = statusOutput.match(/https?:\/\/[^\s"']+/)?.[0]
  if (!endpoint) return { ok: false, message: "the app's own server address is not known" }
  if (!found) return { ok: false, message: "`opencode service status` reports no running background server for this app" }
  const key = (url: string) => {
    const parsed = new URL(url)
    const host = ["localhost", "127.0.0.1", "[::1]", "0.0.0.0"].includes(parsed.hostname) ? "loopback" : parsed.hostname
    return `${parsed.protocol}//${host}:${parsed.port}`
  }
  try {
    if (key(found) === key(endpoint)) return { ok: true, message: "" }
  } catch {
    // An unreadable address is not the same server.
  }
  return { ok: false, message: `the CLI's background server (${found}) is not the one this app uses (${endpoint}), so it was left alone` }
}

const json = <T>(value: T) => JSON.parse(JSON.stringify(value)) as Schema.Json

export function main(ctx: MainContext): void {
  // The manager's own options (declared in its package.json): read at start, then again whenever its entry changes.
  let settings: SelfSettings = readSelfSettings(ctx.options)
  const publicFetch = guardedFetch()
  const npm = new NpmClient(publicFetch, settings.registry || NPM_REGISTRY)
  const catalogue = new Catalogue(new OpenDockClient(publicFetch), npm, fileStore(join(cacheDir(), "catalogue.json")), { fetch: publicFetch, localFetch: guardedFetch(true) })
  catalogue.setFreshHours(settings.catalogueHours)
  const icons = new Icons({ dir: join(cacheDir(), "icons"), fetch: publicFetch, declared: (name, version) => npm.declaredIcon(name, version), avatar: (name) => readAvatar(publicFetch, name), enabled: () => settings.icons })
  const ids = ctx.storage.store("ids", { schema: Schema.Record(Schema.String, Schema.String), initial: {} })
  const history = ctx.storage.store("optionsHistory", {
    schema: Schema.Record(Schema.String, Schema.Array(Schema.Struct({ at: Schema.Number, options: Schema.Json }))),
    initial: {},
  })
  const flags = ctx.storage.store("autoUpdate", { schema: Schema.Record(Schema.String, Schema.Boolean), initial: {} })
  // Only the list is stored: an address, a label and whether it is on. No credentials, no listing.
  const stored = ctx.storage.store("sources", {
    schema: Schema.Array(
      Schema.Struct({
        id: Schema.String,
        kind: Schema.Literals(["opendock", "npm", "manifest", "git"]),
        label: Schema.String,
        url: Schema.String,
        enabled: Schema.Boolean,
        builtin: Schema.Boolean,
        addedAt: Schema.Number,
        local: Schema.optional(Schema.Boolean),
      }),
    ),
    initial: [],
  })
  const sources = (): SourceConfig[] => withBuiltins(stored.value as readonly SourceConfig[])
  const editSources = async (name: string, edit: ReturnType<typeof addSource>, forget?: SourceConfig): Promise<SourceEdited> => {
    if (!edit.ok) {
      ctx.log.write("warn", "extension manager source change refused", { method: name, error: edit.error })
      return { ok: false, error: edit.error, sources: catalogue.status(sources()) }
    }
    if (forget) await catalogue.forget(forget)
    stored.set(edit.sources)
    ctx.log.write("info", "extension manager source change", { method: name, id: edit.source.id, kind: edit.source.kind })
    return { ok: true, error: "", sources: catalogue.status(sources()) }
  }
  const runtime = new Runtime(() => ctx.serverEndpoints.get("sidecar"))
  const events = new Map<string, number>()
  const log = (level: "info" | "warn" | "error", message: string, data?: Record<string, unknown>) => ctx.log.write(level, message, data ?? {})

  // Windows learn about changes through one debounced event.
  let provider: { emit(name: "changed", data: { at: number }): void } | undefined
  let pendingEmit: ReturnType<typeof setTimeout> | undefined
  let selfTimer: ReturnType<typeof setTimeout> | undefined
  /** Applies the manager's own options after its entry may have changed; each takes effect at once. */
  const reloadSelf = () => {
    if (selfTimer) return
    selfTimer = setTimeout(async () => {
      selfTimer = undefined
      try {
        const state = await manager.state("")
        const self = state.entries.find((entry) => entry.self && !entry.scope)
        const info = self ? await manager.optionsInfo(self.key, self.spec) : undefined
        const next = readSelfSettings((info?.options ?? {}) as Record<string, unknown>)
        if (JSON.stringify(next) === JSON.stringify(settings)) return
        settings = next
        npm.setRegistry(settings.registry || NPM_REGISTRY)
        catalogue.setFreshHours(settings.catalogueHours)
        log("info", "extension manager settings applied", { ...settings })
      } catch {
        // Unreadable now: the settings in force stay until the next change.
      }
    }, 1000)
  }
  const changed = () => {
    reloadSelf()
    if (pendingEmit) return
    pendingEmit = setTimeout(() => {
      pendingEmit = undefined
      provider?.emit("changed", { at: Date.now() })
    }, 400)
  }

  let restart: Restart | undefined
  let updater: IdleUpdater | undefined
  const cli = new Cli(ctx.cli.command)
  const manager = new Manager({
    configDir: configDir(),
    defaultConfigDir: defaultConfigDir(),
    envConfigDir: process.env.OPENCODE_CONFIG_DIR ?? "",
    opencodeVersion: ctx.cli.version,
    cli,
    runtime,
    catalogue,
    ids: { get: () => ids.value, set: (next) => ids.set(next) },
    history: { get: () => history.value, set: (next) => history.set(next) },
    schemas: new SchemaStore({ dir: join(cacheDir(), "schemas"), fetch: publicFetch }),
    autoUpdate: { get: () => flags.value, set: (next) => flags.set(next) },
    lastEvent: (type) => events.get(type) ?? 0,
    status: () => ({
      restart: restart?.status ?? { state: "idle", requestedAt: 0, running: 0, reason: "", server: false, error: "" },
      autoUpdate: updater?.status ?? { lastRun: 0, lastResult: "" },
    }),
  })
  const intelligence = new Intelligence(npm, manager, publicFetch)
  restart = new Restart({
    running: () => runtime.running(),
    changing: () => manager.changing,
    updating: async () => (await runtime.list()).some((plugin) => plugin.source.type === "package" && Boolean(plugin.source.updating)),
    relaunch: relaunchElectron,
    restartServer: async () => {
      // Restart only the server this app talks to: the CLI must report the same address as the app's endpoint.
      const status = await cli.run(["service", "status"], 30_000)
      const target = sameServer(status.output, ctx.serverEndpoints.get("sidecar")?.url)
      if (!target.ok) return { ok: false, message: target.message }
      const result = await cli.run(["service", "restart"], 120_000)
      return { ok: result.ok, message: result.message }
    },
    changed,
    log,
  })
  updater = new IdleUpdater({ manager, running: () => runtime.running(), changed, log, enabled: () => settings.idleUpdates })
  updater.start()

  const stop = new AbortController()
  void runtime.follow((type) => {
    events.set(type, Date.now())
    if (type === "stream.connected" || type.startsWith("plugin.") || type.startsWith("config.")) changed()
  }, stop.signal)
  let watcher: FSWatcher | undefined
  try {
    watcher = watch(configDir(), (_, name) => {
      if (name && /^opencode\.jsonc?$/.test(String(name))) changed()
    })
    watcher.on("error", () => watcher?.close())
  } catch {
    // No config directory yet: the event stream still reports the server's view.
  }
  ctx.onCleanup(() => {
    stop.abort()
    watcher?.close()
    updater?.stop()
    restart?.cancel()
    if (pendingEmit) clearTimeout(pendingEmit)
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

  provider = ctx.provide(ManagerIpc, {
    snapshot: (input) => logged("snapshot", async () => json(await manager.state(input.scope ?? ""))),
    projects: () => logged("projects", async () => json(await runtime.projects())),
    checkUpdates: (input) => logged("checkUpdates", async () => json(await manager.checkUpdates(input.refresh))),
    search: (input) => logged("search", async () => json(await catalogue.search(input as SearchInput, ctx.cli.version, sources()))),
    detail: (input) => logged("detail", async () => json(await catalogue.detail(input.name, ctx.cli.version, input.refresh))),
    intelligence: (input) => logged("intelligence", async () => json(await intelligence.report(input))),
    install: (input) => mutation("install", () => manager.install(input.name, input.version)),
    remove: (input) => mutation("remove", () => manager.remove(input.key, input.spec, input.self === true)),
    setVersion: (input) => mutation("setVersion", () => manager.setVersion(input.key, input.spec, input.version)),
    revert: (input) => mutation("revert", () => manager.revert(input.key, input.spec, input.previous)),
    update: (input) => mutation("update", () => manager.update(input.key, input.spec, input.version)),
    setEnabled: (input) => mutation("setEnabled", () => manager.setEnabled(input.id, input.enabled, input.self === true)),
    clearCache: () => logged("clearCache", async () => (await catalogue.clear(), true)),
    setPolicy: (input) => mutation("setPolicy", () => manager.setPolicy(input.key, input.spec, input.policy)),
    previewPolicy: (input) => logged("previewPolicy", async () => json(await manager.previewPolicy(input.key, input.spec, input.policy))),
    setAutoUpdate: (input) => mutation("setAutoUpdate", () => manager.setAutoUpdate(input.key, input.spec, input.enabled)),
    optionsInfo: (input) => logged("optionsInfo", async () => json(await manager.optionsInfo(input.key, input.spec))),
    // The values are returned to the window that asked; they are never logged.
    revealOptions: (input) => logged("revealOptions", async () => json((await manager.revealOptions(input.key, input.spec)) ?? null)),
    setOptions: (input) => mutation("setOptions", () => manager.setOptions(input.key, input.spec, input.value, input.base)),
    settings: (input) => logged("settings", async () => json(await manager.settings(input.key, input.spec))),
    // The values are returned to the window that asked; they are never logged.
    revealSettings: (input) => logged("revealSettings", async () => json((await manager.revealSettings(input.key, input.spec, input.target, input.scope)) ?? null)),
    setSettings: (input) => mutation("setSettings", () => manager.setSettings(input.key, input.spec, input.target, input.scope, input.value, input.base)),
    restart: (input) => logged("restart", async () => json(await restart.request(input.reason, input.whenIdle, input.server))),
    cancelRestart: () => logged("cancelRestart", async () => json(restart.cancel())),
    sources: () => logged("sources", async () => json(catalogue.status(sources()))),
    addSource: (input) => logged("addSource", async () => json(await editSources("addSource", addSource(stored.value as readonly SourceConfig[], input, Date.now())))),
    updateSource: (input) =>
      logged("updateSource", async () => {
        const before = sources().find((source) => source.id === input.id)
        const edit = updateSource(stored.value as readonly SourceConfig[], input.id, input)
        // A new address must never serve the old address's listing.
        const forget = edit.ok && before && (before.url !== edit.source.url || before.local !== edit.source.local) ? before : undefined
        return json(await editSources("updateSource", edit, forget))
      }),
    removeSource: (input) =>
      logged("removeSource", async () => {
        const edit = removeSource(stored.value as readonly SourceConfig[], input.id)
        return json(await editSources("removeSource", edit, edit.ok ? edit.source : undefined))
      }),
    refreshSource: (input) =>
      logged("refreshSource", async () => {
        const source = sources().find((candidate) => candidate.id === input.id)
        if (!source) throw new Error("That source no longer exists.")
        return json(await catalogue.refreshSource(source))
      }),
    pinGit: (input) =>
      logged("pinGit", async () => {
        const commit = await resolveCommit(input.spec, publicFetch)
        return json({ spec: input.spec, commit, pinned: commit ? pinGitSpec(input.spec, commit) : "" })
      }),
    installGit: (input) => mutation("installGit", () => manager.installGit(input.spec)),
    icon: (input) => logged("icon", async () => (await icons.get(input.name, input.version)) || null),
    signals: (input) => logged("signals", async () => json(isPackageName(input.name) ? await catalogue.signals(input.name) : { deprecated: "", installScripts: [], published: "", archived: false })),
  })
}
