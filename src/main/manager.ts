/**
 * Plugin management for the Desktop app's main process.
 *
 * Official mechanisms only:
 * - install: `opencode plugin add <name>@<exact version>`, so the new entry is pinned and never updates itself;
 * - remove: `opencode plugin remove <configured spec>` for registry and Git packages; a local reference is removed
 *   from the config only, and its directory is never touched;
 * - update: the server's `/api/plugin/update` for entries OpenCode updates by itself or by name, and an explicit
 *   version change for exact pins, which stay exact;
 * - enable and disable: the documented `-<id>` directive, appended last; enabling deletes only exact `-<id>`
 *   directives and, when a wildcard still disables the plugin, appends the documented re-enabling `<id>`.
 *
 * - version policy: an exact pin, the installed version (the bare name), `latest` or a range, written only after the
 *   owner saw what each one means; nothing turns automatic updates on unless the owner chose a policy that does;
 * - options: the entry's `options` object, validated against the schema the package declares, with secrets masked
 *   and previous values kept (masked) for rollback.
 *
 * Every mutation reports the command, the config and the runtime separately (staged reporting adapted from
 * meiyx7/opencode-plugin-hub, MIT). A runtime that has not confirmed the change is `unconfirmed`, never success.
 * Nothing here installs, updates or loads a package unless the owner asked for that exact action.
 *
 * Scope: the global config directory always; a project directory's `opencode.json(c)` as well when the window asks
 * for that project. OpenCode concatenates the two lists. Entries are addressed by `<file>#<index>`, so a change is
 * written to the file the entry lives in. Install and enable/disable write the global config only.
 */
import { tmpdir } from "node:os"
import { basename, dirname, resolve } from "node:path"
import type { Catalogue } from "../core/catalogue"
import { describe } from "../core/http"
import { CONFIG_DIR_SCOPE, type FileTarget, combineLayers, deepDefaults, setPointers } from "../core/descriptor"
import { applyChanges, changes, parseJsonc } from "../core/jsonc-edit"
import { type Json, type JsonObject, type JsonSchema, hasPlaceholder, mask, sameJson, unmask, validate } from "../core/options"
import { disableRule, enableRule, evaluateRules, exactDisableRules, isControlSpec, parseControl } from "../core/rules"
import { parseGitLocation, sameRepository } from "../core/sources"
import { type VersionPolicy, isExactVersion, isGitSpec, isPackageName, maxSatisfying, newer, parseSpec, policyOf, specFor } from "../core/spec"
import type { InstalledEntry, ManagerState, Mutation, OptionsInfo, PolicyPreview, RestartStatus, SettingsFile, SettingsInfo, SettingsScope, Stage, UpdateCheck } from "../types"
import { type Cli, classify } from "./cli"
import { type ConfigSet, type Edit, type Entry, FILE_NAMES, arrayKey, arrayLength, atomicWrite, editConfig, optionsEdit, readConfig, readFileState, serialise, specPath, targetFile } from "./config"
import { type PackageOnDisk, onDisk, openCodeCache, schemaOf } from "./packages"
import { type Folders, type FoundDescriptor, SchemaStore, descriptorFor, locate, resolveSchema } from "./plugin-settings"
import { type Runtime, type RuntimePlugin, matchRuntime, normalisePath } from "./runtime"

export const SELF_ID = "extension-manager"
export const SELF_PACKAGE = "@pixelqubed/opencode-extension-manager"

export interface IdStore {
  get(): Readonly<Record<string, string>>
  set(next: Record<string, string>): void
}

/** Earlier options per plugin identity, newest first. Stored masked: secrets are never copied out of the config. */
export interface HistoryStore {
  get(): Readonly<Record<string, readonly { readonly at: number; readonly options: Json }[]>>
  set(next: Record<string, { at: number; options: Json }[]>): void
}

/** Plugins the owner asked this manager to update when nothing is running, by identity. */
export interface FlagStore {
  get(): Readonly<Record<string, boolean>>
  set(next: Record<string, boolean>): void
}

export interface ManagerOptions {
  /** The folder OpenCode reads its global configuration from (`OPENCODE_CONFIG_DIR` when set). */
  readonly configDir: string
  /** OpenCode's default config folder, where plugins that compute it themselves look; defaults to `configDir`. */
  readonly defaultConfigDir?: string
  /** `OPENCODE_CONFIG_DIR` as OpenCode Desktop sees it; "" when unset. */
  readonly envConfigDir?: string
  readonly opencodeVersion: string
  readonly cli: Cli
  readonly runtime: Runtime
  readonly catalogue: Catalogue
  readonly ids: IdStore
  /** OpenCode's cache directory, where it installs registry plugins; defaults to the server's own. */
  readonly cache?: string
  readonly history?: HistoryStore
  /** Published settings schemas, fetched once and checked against the descriptor's hash. */
  readonly schemas?: SchemaStore
  readonly autoUpdate?: FlagStore
  /** When the server last sent an event of this type (epoch ms); 0 when never. */
  readonly lastEvent?: (type: string) => number
  /** The restart and idle-update status to include in each state; supplied by the main entry. */
  readonly status?: () => { restart: RestartStatus; autoUpdate: ManagerState["autoUpdate"] }
  /** Polling interval and deadlines, shortened by tests. */
  readonly pollMs?: number
  readonly settleMs?: number
}

type Snapshot = {
  /** The global config. */
  set: ConfigSet
  /** The project config, when a project scope was asked for. */
  project: ConfigSet | undefined
  scope: string
  /** What OpenCode has on disk per entry, keyed by diskKey. */
  disk: ReadonlyMap<string, PackageOnDisk>
  runtime: readonly RuntimePlugin[] | undefined
  runtimeError: string
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const diskKey = (entry: { file: string; spec: string }) => `${entry.file}\n${entry.spec}`
const comparable = (path: string) => (process.platform === "win32" ? resolve(path).toLowerCase() : resolve(path))
const fileOf = (key: string) => key.slice(0, key.lastIndexOf("#"))
const same = (a: unknown, b: unknown) => sameJson(a ?? null, b ?? null)
const SKIPPED: Mutation["stages"] = { command: "skipped", config: "unchanged", runtime: "skipped" }
const HISTORY_LIMIT = 10
const OUTSIDE = "That entry is not in a configuration this manager edits: only the global config and projects the server reports are. Nothing was changed."
const MOVED = (spec: string) => `${spec} is no longer in the config as shown. It changed outside this window; the list now shows the current config.`

export class Manager {
  private busy = false
  /** Identities changed here whose new state the server has not reported yet, with when. */
  private readonly pending = new Map<string, number>()
  /** Identities changed here since the app started: terminal sessions may still run the code they began with. */
  private readonly touched = new Set<string>()
  /** Identities whose own settings file was saved here and which read it only when loaded, with when. */
  private readonly settingsSaved = new Map<string, number>()
  private readonly cache: string
  private readonly poll: number
  private readonly settle: number
  /** The shorter deadline for changes that only unload: removal and disable. */
  private readonly quick: number

  constructor(private readonly options: ManagerOptions) {
    this.poll = options.pollMs ?? 750
    // A new version is downloaded and installed by the server before it loads: 40-50 s in qualification.
    this.settle = options.settleMs ?? 150_000
    this.quick = Math.min(30_000, this.settle)
    this.cache = options.cache ?? openCodeCache()
  }

  /** True while a change is running; the restart and the idle updater wait for it. */
  get changing(): boolean {
    return this.busy
  }

  private isGlobal(dir: string): boolean {
    return comparable(dir) === comparable(this.options.configDir)
  }

  /** The project directory an entry's file belongs to, or "" for the global config. */
  private scopeOf(file: string): string {
    return this.isGlobal(dirname(file)) ? "" : dirname(file)
  }

  /**
   * The directory to read and edit for an entry key, or undefined when the key names a file this manager does not edit.
   * A key is `<file>#<index>`; `<file>` must be `opencode.json` or `opencode.jsonc` in the global config directory or in
   * a project the server reports, so a key can never point the manager at another file on disk.
   */
  private async dirOf(key: string): Promise<string | undefined> {
    const file = fileOf(key)
    const name = process.platform === "win32" ? basename(file).toLowerCase() : basename(file)
    if (!(FILE_NAMES as readonly string[]).includes(name)) return undefined
    const dir = dirname(file)
    if (this.isGlobal(dir)) return dir
    return (await this.projectDirs()).some((project) => comparable(project) === comparable(dir)) ? dir : undefined
  }

  private touch(entry: { spec: string; file: string }): void {
    const identity = this.identity(entry)
    this.pending.set(identity, Date.now())
    this.touched.add(identity)
  }

  private identity(entry: { spec: string; file: string }): string {
    const spec = parseSpec(entry.spec)
    return spec.kind === "npm" ? `npm:${spec.name.toLowerCase()}` : `${spec.kind}:${normalisePath(spec.name, dirname(entry.file))}`
  }

  private async snapshot(scope = ""): Promise<Snapshot> {
    const project = scope && !this.isGlobal(scope) ? await readConfig(scope) : undefined
    const set = await readConfig(this.options.configDir)
    const disk = new Map<string, PackageOnDisk>()
    const plugins = [...set.entries, ...(project?.entries ?? [])].filter((entry) => entry.spec && !isControlSpec(entry.spec))
    await Promise.all(plugins.map(async (entry) => disk.set(diskKey(entry), await onDisk(entry.spec, entry.file, this.cache))))
    const base = { set, project, scope: project ? scope : "", disk }
    try {
      return { ...base, runtime: await this.options.runtime.list(project ? scope : undefined), runtimeError: "" }
    } catch (error) {
      return { ...base, runtime: undefined, runtimeError: describe(error) }
    }
  }

  private entriesOf(snapshot: Snapshot): readonly Entry[] {
    return [...snapshot.set.entries, ...(snapshot.project?.entries ?? [])]
  }

  private describeEntry(snapshot: Snapshot, entry: Entry, known: Record<string, string>, sequence: readonly unknown[]): InstalledEntry {
    const spec = parseSpec(entry.spec)
    const runtime = snapshot.runtime ? matchRuntime(entry.spec, spec.kind, dirname(entry.file), snapshot.runtime) : undefined
    const identity = this.identity(entry)
    const id = runtime?.id ?? known[identity] ?? ""
    if (runtime?.id) known[identity] = runtime.id
    const verdict = id ? evaluateRules(sequence, id) : undefined
    const source = runtime?.source
    const updating = source?.type === "package" && Boolean(source.updating)
    const changedAt = this.pending.get(identity)
    const awaited = changedAt !== undefined && Date.now() - changedAt < this.settle
    if (runtime && !updating) this.pending.delete(identity)
    const status = !snapshot.runtime
      ? "unknown"
      : updating || (!runtime && awaited && !verdict?.disabled)
        ? "loading"
        : runtime
          ? runtime.state.status
          : verdict?.disabled
            ? "disabled"
            : "missing"
    const runtimeVersion = source?.type === "package" ? (source.version ?? "") : source?.type === "local" ? "local" : ""
    const installedVersion = snapshot.disk.get(diskKey(entry))?.version ?? ""
    const features = Object.entries(runtime?.features ?? {}).filter(([, on]) => on).map(([name]) => name)
    const stale = status === "active" && spec.kind === "npm" && installedVersion !== "" && runtimeVersion !== "" && newer(installedVersion, runtimeVersion)
    const policy = policyOf(entry.spec)
    const autoUpdate = policy?.kind === "latest" || policy?.kind === "range" ? "opencode" : policy?.kind === "installed" && this.options.autoUpdate?.get()[identity] ? "manager" : "off"
    return {
      key: `${entry.file}#${entry.index}`,
      file: entry.file,
      scope: this.scopeOf(entry.file),
      spec: entry.spec,
      kind: spec.kind,
      name: spec.name,
      pin: spec.pin,
      configured: spec.version,
      hasOptions: entry.hasOptions,
      id,
      status,
      runtimeVersion,
      installedVersion,
      restartReason: stale ? "stale" : this.settingsPending(identity) ? "settings" : this.touched.has(identity) && features.includes("tui") ? "terminal" : "",
      autoUpdate,
      error: runtime?.state.status === "failed" ? runtime.state.error : "",
      rule: verdict?.rule?.raw ?? "",
      features,
      outdated: source?.type === "package" ? Boolean(source.outdated) : false,
      latest: "",
      self: id === SELF_ID || (spec.kind === "npm" && spec.name === SELF_PACKAGE),
    }
  }

  private build(snapshot: Snapshot): ManagerState {
    const known = { ...this.options.ids.get() }
    const before = JSON.stringify(known)
    const sequence = [...snapshot.set.sequence, ...(snapshot.project?.sequence ?? [])]
    const all = this.entriesOf(snapshot)
    const entries = all.filter((entry) => entry.spec && !isControlSpec(entry.spec)).map((entry) => this.describeEntry(snapshot, entry, known, sequence))
    if (JSON.stringify(known) !== before) this.options.ids.set(known)
    this.pruneAutoUpdate(snapshot)
    const rules = all
      .map((entry) => ({ entry, rule: parseControl(entry.spec, entry.order) }))
      .filter((row) => row.rule)
      .map(({ entry, rule }) => ({ file: entry.file, raw: rule!.raw, target: rule!.target, negate: rule!.negate }))
    const status = this.options.status?.() ?? { restart: { state: "idle", requestedAt: 0, running: 0, reason: "", server: false, error: "" }, autoUpdate: { lastRun: 0, lastResult: "" } }
    return {
      scope: snapshot.scope,
      restart: status.restart,
      autoUpdate: status.autoUpdate,
      files: [...snapshot.set.files, ...(snapshot.project?.files ?? [])].map((file) => ({ path: file.path, exists: file.exists, hasPlugins: file.hasPlugins, parseError: file.parseError })),
      entries,
      rules,
      target: targetFile(snapshot.set),
      runtime: { available: Boolean(snapshot.runtime), error: snapshot.runtimeError },
      cli: { available: this.options.cli.available, version: this.options.opencodeVersion },
      opencodeVersion: this.options.opencodeVersion,
    }
  }

  async state(scope = ""): Promise<ManagerState> {
    return this.build(await this.snapshot(scope))
  }

  /**
   * Waits for the server to report what the change should produce; returns the last snapshot either way.
   *
   * It only watches. The server reloads by itself when its config directory changes. Qualification showed that
   * `opencode reload` sent while the server was installing a package ended the server process (see
   * docs/qualification.md); in Desktop that server is the app's own, so the manager never sends it.
   */
  private async waitFor(test: (snapshot: Snapshot) => boolean | undefined, deadline = this.settle, scope = ""): Promise<{ snapshot: Snapshot; met: boolean }> {
    const end = Date.now() + deadline
    let snapshot = await this.snapshot(scope)
    while (Date.now() < end) {
      if (snapshot.runtime && test(snapshot)) return { snapshot, met: true }
      await sleep(this.poll)
      snapshot = await this.snapshot(scope)
    }
    return { snapshot, met: Boolean(snapshot.runtime && test(snapshot)) }
  }

  private async exclusive(run: () => Promise<Mutation>): Promise<Mutation> {
    if (this.busy) return this.result(false, "Another change is still running. Wait for it to finish.", { command: "skipped", config: "unchanged", runtime: "skipped" })
    this.busy = true
    try {
      return await run()
    } catch (error) {
      return this.result(false, describe(error), { command: "failed", config: "unchanged", runtime: "skipped" })
    } finally {
      this.busy = false
    }
  }

  private async result(ok: boolean, message: string, stages: Mutation["stages"], detail = "", revert = "", snapshot?: Snapshot): Promise<Mutation> {
    return { ok, message, stages, detail, revert, state: this.build(snapshot ?? (await this.snapshot())) }
  }

  private find(set: ConfigSet, key: string, spec: string): Entry | undefined {
    const entry = set.entries.find((candidate) => `${candidate.file}#${candidate.index}` === key)
    return entry && entry.spec === spec ? entry : undefined
  }

  private runtimeOf(snapshot: Snapshot, spec: string, file: string): RuntimePlugin | undefined {
    return snapshot.runtime ? matchRuntime(spec, parseSpec(spec).kind, dirname(file), snapshot.runtime) : undefined
  }

  private runtimeStage(plugin: RuntimePlugin | undefined, met: boolean): { stage: Stage; error: string } {
    if (!met || !plugin) return { stage: "unconfirmed", error: "" }
    return plugin.state.status === "active" ? { stage: "succeeded", error: "" } : { stage: "failed", error: plugin.state.error }
  }

  install(name: string, version: string): Promise<Mutation> {
    return this.exclusive(async () => {
      if (!isPackageName(name)) return this.result(false, `"${name}" is not a valid npm package name.`, { command: "skipped", config: "unchanged", runtime: "skipped" })
      if (!isExactVersion(version)) return this.result(false, `Install needs an exact version, not "${version}".`, { command: "skipped", config: "unchanged", runtime: "skipped" })
      const before = await readConfig(this.options.configDir)
      const existing = before.entries.find((entry) => parseSpec(entry.spec).kind === "npm" && parseSpec(entry.spec).name === name)
      if (existing) return this.result(false, `${name} is already configured as ${existing.spec}. Use Change version instead.`, { command: "skipped", config: "unchanged", runtime: "skipped" })
      const target = `${name}@${version}`
      const cli = await serialise(() => this.options.cli.add(target, tmpdir()))
      const status = classify(cli)
      const after = await readConfig(this.options.configDir)
      const entry = after.entries.find((candidate) => parseSpec(candidate.spec).kind === "npm" && parseSpec(candidate.spec).name === name)
      const command: Stage = cli.ok ? "succeeded" : "failed"
      if (!entry) {
        const why = cli.message || (status === "already" ? "the CLI reports it is already configured" : "the CLI did not add it")
        return this.result(false, `Installing ${target} failed: ${why}. The config is unchanged.`, { command, config: "unchanged", runtime: "skipped" }, cli.output)
      }
      const pinned = entry.spec === target
      this.touch(entry)
      const waited = await this.waitFor((snapshot) => {
        const plugin = this.runtimeOf(snapshot, entry.spec, entry.file)
        return plugin !== undefined
      })
      const plugin = this.runtimeOf(waited.snapshot, entry.spec, entry.file)
      const runtime = this.runtimeStage(plugin, waited.met)
      const ok = cli.ok && pinned && runtime.stage === "succeeded"
      const message =
        runtime.stage === "succeeded"
          ? pinned
            ? `${target} is installed, pinned and active.`
            : `${name} is active, but the config names it as ${entry.spec} rather than the exact pin ${target}.`
          : runtime.stage === "failed"
            ? `${target} is installed but failed to load: ${runtime.error}`
            : `${target} is in the config, but the server has not reported loading it yet.`
      return this.result(ok, message, { command, config: "succeeded", runtime: runtime.stage }, cli.output, "", waited.snapshot)
    })
  }

  /**
   * Installs a plugin from a Git repository, given the exact spec the owner confirmed (normally pinned to a commit).
   * Only GitHub and GitLab repositories are accepted, the same ones a source can list.
   */
  installGit(spec: string): Promise<Mutation> {
    return this.exclusive(async () => {
      const target = spec.trim()
      if (!isGitSpec(target) || !parseGitLocation(target)) {
        return this.result(false, `"${target}" is not a GitHub or GitLab repository spec.`, { command: "skipped", config: "unchanged", runtime: "skipped" })
      }
      const before = await readConfig(this.options.configDir)
      const existing = before.entries.find((entry) => parseSpec(entry.spec).kind === "git" && sameRepository(entry.spec, target))
      if (existing) return this.result(false, `That repository is already configured as ${existing.spec}.`, { command: "skipped", config: "unchanged", runtime: "skipped" })
      const cli = await serialise(() => this.options.cli.add(target, tmpdir()))
      const after = await readConfig(this.options.configDir)
      const entry = after.entries.find((candidate) => parseSpec(candidate.spec).kind === "git" && sameRepository(candidate.spec, target))
      const command: Stage = cli.ok ? "succeeded" : "failed"
      if (!entry) {
        return this.result(false, `Installing ${target} failed: ${cli.message || "the CLI did not add it"}. The config is unchanged.`, { command, config: "unchanged", runtime: "skipped" }, cli.output)
      }
      this.touch(entry)
      const waited = await this.waitFor((snapshot) => this.runtimeOf(snapshot, entry.spec, entry.file) !== undefined)
      const plugin = this.runtimeOf(waited.snapshot, entry.spec, entry.file)
      const runtime = this.runtimeStage(plugin, waited.met)
      const pinned = parseSpec(entry.spec).pin === "exact"
      const message =
        runtime.stage === "succeeded"
          ? pinned
            ? `${entry.spec} is installed, pinned to a commit, and active.`
            : parseSpec(entry.spec).pin === "auto"
              ? `${entry.spec} is installed and active. It follows ${parseSpec(entry.spec).range}, so OpenCode may update it by itself.`
              : `${entry.spec} is installed and active without a commit pin. A later install or update may select a different commit.`
          : runtime.stage === "failed"
            ? `${entry.spec} is installed but failed to load: ${runtime.error}`
            : `${entry.spec} is in the config, but the server has not reported loading it yet.`
      return this.result(cli.ok && runtime.stage === "succeeded", message, { command, config: "succeeded", runtime: runtime.stage }, cli.output, "", waited.snapshot)
    })
  }

  /** `self` is set only after the owner confirmed removing the manager itself, with its recovery shown. */
  remove(key: string, spec: string, self = false): Promise<Mutation> {
    return this.exclusive(async () => {
      const dir = await this.dirOf(key)
      if (!dir) return this.result(false, OUTSIDE, SKIPPED)
      const set = await readConfig(dir)
      const entry = this.find(set, key, spec)
      if (!entry) return this.result(false, MOVED(spec), SKIPPED)
      const parsed = parseSpec(entry.spec)
      const scope = this.scopeOf(entry.file)
      const before = await this.snapshot(scope)
      if (!self && this.build(before).entries.find((candidate) => candidate.key === key)?.self) {
        return this.result(false, "The extension manager does not remove itself. Remove it with `opencode plugin remove` or by editing the config.", { command: "skipped", config: "unchanged", runtime: "skipped" })
      }
      const wasLoaded = Boolean(this.runtimeOf(before, entry.spec, entry.file))
      let command: Stage = "skipped"
      let detail = ""
      // `opencode plugin remove` edits the global config only, so a project entry is removed from its own file.
      if (parsed.kind === "local" || scope) {
        const outcome = await editConfig((current) => {
          const now = this.find(current, key, spec)
          if (!now) return { refuse: `${spec} moved in the config meanwhile; nothing was removed` }
          return [{ file: now.file, path: [arrayKey(current, now.file), now.index], value: undefined }]
        }, dir)
        if (!outcome.ok) return this.result(false, outcome.error, { command, config: "failed", runtime: "skipped" })
      } else {
        const cli = await serialise(() => this.options.cli.remove(entry.spec, tmpdir()))
        command = cli.ok ? "succeeded" : "failed"
        detail = cli.output
        if (!cli.ok) {
          const still = (await readConfig(dir)).entries.some((candidate) => candidate.spec === entry.spec)
          return this.result(false, `Removing ${entry.spec} failed: ${cli.message || "the CLI reported an error"}.`, { command, config: still ? "unchanged" : "succeeded", runtime: "skipped" }, detail)
        }
      }
      const gone = !(await readConfig(dir)).entries.some((candidate) => candidate.file === entry.file && candidate.spec === entry.spec)
      if (!gone) return this.result(false, `${entry.spec} is still in the config after the CLI reported success.`, { command, config: "failed", runtime: "skipped" }, detail)
      const waited = wasLoaded ? await this.waitFor((snapshot) => !this.runtimeOf(snapshot, entry.spec, entry.file), this.quick, scope) : undefined
      const runtime: Stage = !wasLoaded ? "skipped" : waited?.met ? "succeeded" : "unconfirmed"
      const where = parsed.kind === "local" ? " Its directory was not touched." : scope ? " It was removed from the project's config; OpenCode's package cache was left as it is." : ""
      const message = runtime === "unconfirmed" ? `${entry.spec} is removed from the config; the server still reports it loaded.` : `${entry.spec} is removed.${where}`
      return this.result(runtime !== "unconfirmed", message, { command, config: "succeeded", runtime }, detail, "", waited?.snapshot)
    })
  }

  /** Points a registry entry at an exact version, keeping its options and its place in the config. */
  setVersion(key: string, spec: string, version: string): Promise<Mutation> {
    return this.exclusive(() => this.changeVersion(key, spec, version))
  }

  private async changeVersion(key: string, spec: string, version: string): Promise<Mutation> {
    const dir = await this.dirOf(key)
    if (!dir) return this.result(false, OUTSIDE, SKIPPED)
    const set = await readConfig(dir)
    const entry = this.find(set, key, spec)
    if (!entry) return this.result(false, MOVED(spec), SKIPPED)
    const parsed = parseSpec(entry.spec)
    if (parsed.kind !== "npm") return this.result(false, "Only registry packages have selectable versions; local and Git references are left as written.", { command: "skipped", config: "unchanged", runtime: "skipped" })
    if (!isExactVersion(version)) return this.result(false, `"${version}" is not an exact version.`, { command: "skipped", config: "unchanged", runtime: "skipped" })
    const detail = await this.options.catalogue.detail(parsed.name, this.options.opencodeVersion)
    if (detail.error) return this.result(false, `The versions of ${parsed.name} could not be read: ${detail.error}`, { command: "skipped", config: "unchanged", runtime: "skipped" })
    if (!detail.versions.some((candidate) => candidate.version === version)) {
      return this.result(false, `${parsed.name}@${version} is not published on npm.`, { command: "skipped", config: "unchanged", runtime: "skipped" })
    }
    const next = `${parsed.name}@${version}`
    if (next === entry.spec) return this.result(true, `${next} is already configured.`, { command: "skipped", config: "unchanged", runtime: "skipped" })
    const outcome = await editConfig((current) => {
      const now = this.find(current, key, spec)
      if (!now) return { refuse: `${spec} moved in the config meanwhile; nothing was changed` }
      return [{ file: now.file, path: specPath(current, now), value: next }]
    }, dir)
    if (!outcome.ok) return this.result(false, outcome.error, { command: "skipped", config: "failed", runtime: "skipped" })
    this.touch(entry)
    this.forgetAutoUpdate(this.identity(entry))
    const waited = await this.waitFor((snapshot) => {
      const plugin = this.runtimeOf(snapshot, next, entry.file)
      if (!plugin) return false
      return plugin.state.status === "failed" || (plugin.source.type === "package" && plugin.source.version === version)
    }, this.settle, this.scopeOf(entry.file))
    const plugin = this.runtimeOf(waited.snapshot, next, entry.file)
    const runtime = this.runtimeStage(plugin, waited.met)
    const message =
      runtime.stage === "succeeded"
        ? `${parsed.name} now runs ${version}, pinned.`
        : runtime.stage === "failed"
          ? `${next} failed to load: ${runtime.error}. Revert to ${entry.spec} to restore the previous version.`
          : `The config names ${next}; the server has not confirmed loading it yet.`
    return this.result(runtime.stage === "succeeded", message, { command: "skipped", config: "succeeded", runtime: runtime.stage }, "", entry.spec, waited.snapshot)
  }

  /** Restores a previous spec after a failed change. Only the exact spec this manager wrote is replaced. */
  revert(key: string, spec: string, previous: string): Promise<Mutation> {
    return this.exclusive(async () => {
      if (parseSpec(previous).kind !== parseSpec(spec).kind || (parseSpec(previous).kind === "npm" && parseSpec(previous).name !== parseSpec(spec).name)) {
        return this.result(false, `${previous} is not an earlier spec of ${spec}; nothing was reverted.`, SKIPPED)
      }
      const dir = await this.dirOf(key)
      if (!dir) return this.result(false, OUTSIDE, SKIPPED)
      const outcome = await editConfig((current) => {
        const now = this.find(current, key, spec)
        if (!now) return { refuse: `${spec} moved in the config meanwhile; nothing was reverted` }
        return [{ file: now.file, path: specPath(current, now), value: previous }]
      }, dir)
      if (!outcome.ok) return this.result(false, outcome.error, { command: "skipped", config: "failed", runtime: "skipped" })
      const entry = outcome.set.entries.find((candidate) => `${candidate.file}#${candidate.index}` === key)
      if (entry) this.touch(entry)
      const waited = await this.waitFor((snapshot) => Boolean(entry && this.runtimeOf(snapshot, previous, entry.file)), this.settle, entry ? this.scopeOf(entry.file) : "")
      const plugin = entry ? this.runtimeOf(waited.snapshot, previous, entry.file) : undefined
      const runtime = this.runtimeStage(plugin, waited.met)
      return this.result(runtime.stage === "succeeded", runtime.stage === "succeeded" ? `Reverted to ${previous}.` : `The config names ${previous} again; the server has not confirmed it yet.`, { command: "skipped", config: "succeeded", runtime: runtime.stage }, "", "", waited.snapshot)
    })
  }

  /**
   * Updates one entry the owner chose. An exact pin moves to the given exact version and stays pinned; any other
   * registry or Git entry is updated by the server's own update route.
   */
  update(key: string, spec: string, version: string): Promise<Mutation> {
    return this.exclusive(async () => {
      const parsed = parseSpec(spec)
      if (parsed.pin === "exact" && parsed.kind === "npm") return this.changeVersion(key, spec, version)
      if (parsed.kind === "local") return this.result(false, "Local plugins are not updated by OpenCode.", { command: "skipped", config: "unchanged", runtime: "skipped" })
      const dir = await this.dirOf(key)
      if (!dir) return this.result(false, OUTSIDE, SKIPPED)
      const set = await readConfig(dir)
      const entry = this.find(set, key, spec)
      if (!entry) return this.result(false, MOVED(spec), SKIPPED)
      if (this.scopeOf(entry.file)) return this.result(false, "OpenCode's update route serves the global config. Choose a version for this project entry instead.", SKIPPED)
      const before = this.runtimeOf(await this.snapshot(), spec, entry.file)
      const previous = before?.source.type === "package" ? (before.source.version ?? "") : ""
      // Ask the server first: when it reports nothing newer there is nothing to wait for.
      const checked = await this.options.runtime.check(spec).catch(() => [] as RuntimePlugin[])
      const reported = checked.find((plugin) => plugin.source.type === "package" && plugin.source.target === spec)
      if (reported?.source.type === "package" && !reported.source.outdated) {
        return this.result(true, `${parsed.name} already runs the newest version${reported.source.version ? ` (${reported.source.version})` : ""}.`, { command: "skipped", config: "unchanged", runtime: "unchanged" })
      }
      try {
        await this.options.runtime.update([spec])
      } catch (error) {
        return this.result(false, `Updating ${spec} failed: ${describe(error)}`, { command: "failed", config: "unchanged", runtime: "skipped" })
      }
      this.touch(entry)
      const waited = await this.waitFor((snapshot) => {
        const plugin = this.runtimeOf(snapshot, spec, entry.file)
        return plugin?.state.status === "failed" || (plugin?.source.type === "package" && plugin.source.version !== previous && !plugin.source.updating)
      }, this.settle)
      const plugin = this.runtimeOf(waited.snapshot, spec, entry.file)
      const runtime = this.runtimeStage(plugin, waited.met)
      const now = plugin?.source.type === "package" ? (plugin.source.version ?? "") : ""
      const message =
        runtime.stage === "succeeded"
          ? `${parsed.name} updated from ${previous || "?"} to ${now}.`
          : runtime.stage === "failed"
            ? `${parsed.name} failed to load after the update: ${runtime.error}`
            : `The update finished but the server still reports ${now || previous || "the previous version"}.`
      return this.result(runtime.stage === "succeeded", message, { command: "succeeded", config: "unchanged", runtime: runtime.stage }, "", "", waited.snapshot)
    })
  }

  /** `self` is set only after the owner confirmed disabling the manager itself, with its recovery shown. */
  setEnabled(id: string, enabled: boolean, self = false): Promise<Mutation> {
    return this.exclusive(async () => {
      if (!id) return this.result(false, "The plugin's id is not known yet: it has to load once before it can be disabled here.", { command: "skipped", config: "unchanged", runtime: "skipped" })
      if (id === SELF_ID && !self) return this.result(false, "The extension manager does not disable itself.", { command: "skipped", config: "unchanged", runtime: "skipped" })
      // Record which entry carries this id while it is still loaded: once disabled, the server no longer reports it.
      this.build(await this.snapshot())
      const outcome = await editConfig((set) => {
        const verdict = evaluateRules(set.sequence, id)
        if (verdict.disabled === !enabled) return []
        const target = targetFile(set)
        const file = set.files.find((candidate) => candidate.path === target)
        const append = (value: string): Edit =>
          file?.hasPlugins ? { file: target, path: [arrayKey(set, target), arrayLength(set, target)], value } : { file: target, path: ["plugins"], value: [value] }
        if (!enabled) return [append(disableRule(id))]
        const removals = exactDisableRules(set.sequence, id)
        const edits: Edit[] = removals.map((rule) => {
          const entry = set.entries.find((candidate) => candidate.order === rule.index)!
          return { file: entry.file, path: [arrayKey(set, entry.file), entry.index], value: undefined }
        })
        const remaining = set.sequence.filter((_, index) => !removals.some((rule) => rule.index === index))
        if (evaluateRules(remaining, id).disabled) {
          // A wildcard still disables it; the documented "a later ID re-enables a plugin" form overrides it.
          const lengthAfter = arrayLength(set, target) - removals.filter((rule) => set.entries.find((e) => e.order === rule.index)?.file === target).length
          edits.push(file?.hasPlugins ? { file: target, path: [arrayKey(set, target), lengthAfter], value: enableRule(id) } : { file: target, path: ["plugins"], value: [enableRule(id)] })
        }
        return edits
      }, this.options.configDir)
      if (!outcome.ok) return this.result(false, outcome.error, { command: "skipped", config: "failed", runtime: "skipped" })
      if (!outcome.changed) return this.result(true, enabled ? `${id} is already enabled.` : `${id} is already disabled.`, { command: "skipped", config: "unchanged", runtime: "skipped" })
      const waited = await this.waitFor((snapshot) => {
        const loaded = snapshot.runtime?.find((plugin) => plugin.id === id)
        return enabled ? Boolean(loaded) : !loaded
      }, enabled ? this.settle : this.quick)
      const plugin = waited.snapshot.runtime?.find((candidate) => candidate.id === id)
      const runtime: Stage = !waited.met ? "unconfirmed" : enabled && plugin?.state.status === "failed" ? "failed" : "succeeded"
      const message =
        runtime === "succeeded"
          ? enabled
            ? `${id} is enabled and active.`
            : `${id} is disabled and unloaded.`
          : runtime === "failed"
            ? `${id} is enabled but failed to load: ${plugin?.state.status === "failed" ? plugin.state.error : ""}`
            : `The config ${enabled ? "enables" : "disables"} ${id}; the server has not confirmed it yet.`
      return this.result(runtime === "succeeded", message, { command: "skipped", config: "succeeded", runtime }, "", "", waited.snapshot)
    })
  }

  /**
   * Writes a version policy for a registry entry. An exact version or a range must match a published version
   * before anything is written; the change is confirmed when the server reports the new spec loaded.
   */
  setPolicy(key: string, spec: string, policy: VersionPolicy): Promise<Mutation> {
    return this.exclusive(async () => {
      const dir = await this.dirOf(key)
      if (!dir) return this.result(false, OUTSIDE, SKIPPED)
      const entry = this.find(await readConfig(dir), key, spec)
      if (!entry) return this.result(false, MOVED(spec), SKIPPED)
      const parsed = parseSpec(entry.spec)
      if (parsed.kind !== "npm") return this.result(false, "Only registry packages have a version policy; local and Git references are left as written.", SKIPPED)
      const written = specFor(parsed.name, policy)
      if (written.error) return this.result(false, `${written.error}.`, SKIPPED)
      const next = written.spec
      if (next === entry.spec) return this.result(true, `${next} is already configured.`, SKIPPED)
      let expected = ""
      if (policy.kind === "exact" || policy.kind === "range") {
        const detail = await this.options.catalogue.detail(parsed.name, this.options.opencodeVersion)
        if (detail.error) return this.result(false, `The versions of ${parsed.name} could not be read: ${detail.error}`, SKIPPED)
        const published = detail.versions.map((candidate) => candidate.version)
        expected = policy.kind === "exact" ? (published.includes(parseSpec(next).version) ? parseSpec(next).version : "") : maxSatisfying(published, policy.range)
        if (!expected) {
          const what = policy.kind === "exact" ? `${next} is not published on npm` : `No published version of ${parsed.name} matches ${policy.range}`
          return this.result(false, `${what}. Nothing was changed.`, SKIPPED)
        }
      }
      const outcome = await editConfig((current) => {
        const now = this.find(current, key, spec)
        if (!now) return { refuse: `${spec} moved in the config meanwhile; nothing was changed` }
        return [{ file: now.file, path: specPath(current, now), value: next }]
      }, dir)
      if (!outcome.ok) return this.result(false, outcome.error, { command: "skipped", config: "failed", runtime: "skipped" })
      this.touch(entry)
      // The idle-update switch belongs to the unpinned policy: leaving that policy turns it off, so pinning and
      // unpinning again never brings automatic updates back without the owner choosing them again.
      if (policy.kind !== "installed") this.forgetAutoUpdate(this.identity(entry))
      const waited = await this.waitFor((snapshot) => {
        const plugin = this.runtimeOf(snapshot, next, entry.file)
        if (!plugin) return false
        if (plugin.state.status === "failed") return true
        if (plugin.source.type !== "package" || plugin.source.updating) return false
        return policy.kind !== "exact" || plugin.source.version === expected
      }, this.settle, this.scopeOf(entry.file))
      const plugin = this.runtimeOf(waited.snapshot, next, entry.file)
      const runtime = this.runtimeStage(plugin, waited.met)
      const now = plugin?.source.type === "package" ? (plugin.source.version ?? "") : ""
      const running = now ? ` and runs ${now}` : ""
      const message =
        runtime.stage === "failed"
          ? `${next} failed to load: ${runtime.error}. Revert to ${entry.spec} to restore the previous setting.`
          : runtime.stage === "unconfirmed"
            ? `The config names ${next}; the server has not confirmed loading it yet.`
            : policy.kind === "exact"
              ? `${parsed.name} is pinned to ${expected}${running}.`
              : policy.kind === "installed"
                ? `${parsed.name} is unpinned${running}. OpenCode keeps this version until you change it.`
                : policy.kind === "latest"
                  ? `${parsed.name} follows the latest release${running}. OpenCode checks for a newer one about once a day.`
                  : `${parsed.name} follows ${policy.range}${running}. OpenCode checks for a newer matching release about once a day.`
      return this.result(runtime.stage === "succeeded", message, { command: "skipped", config: "succeeded", runtime: runtime.stage }, "", entry.spec, waited.snapshot)
    })
  }

  /** What a policy would write and which version OpenCode is expected to run, without changing anything. */
  async previewPolicy(key: string, spec: string, policy: VersionPolicy): Promise<PolicyPreview> {
    const none = (error: string): PolicyPreview => ({ spec: "", policy, predicted: "", basis: "", error })
    const dir = await this.dirOf(key)
    if (!dir) return none(OUTSIDE)
    const entry = this.find(await readConfig(dir), key, spec)
    if (!entry) return none(MOVED(spec))
    const parsed = parseSpec(entry.spec)
    if (parsed.kind !== "npm") return none("Only registry packages have a version policy.")
    const written = specFor(parsed.name, policy)
    if (written.error) return none(`${written.error}.`)
    try {
      if (policy.kind === "exact") return { spec: written.spec, policy, predicted: parseSpec(written.spec).version, basis: "exact", error: "" }
      if (policy.kind === "installed") {
        const found = await onDisk(written.spec, entry.file, this.cache)
        if (found.version) return { spec: written.spec, policy, predicted: found.version, basis: "installed", error: "" }
        return { spec: written.spec, policy, predicted: await this.options.catalogue.latest(parsed.name), basis: "npm", error: "" }
      }
      if (policy.kind === "latest") return { spec: written.spec, policy, predicted: await this.options.catalogue.latest(parsed.name), basis: "npm", error: "" }
      const detail = await this.options.catalogue.detail(parsed.name, this.options.opencodeVersion)
      if (detail.error) return none(`The versions of ${parsed.name} could not be read: ${detail.error}`)
      const predicted = maxSatisfying(detail.versions.map((candidate) => candidate.version), policy.range)
      return predicted ? { spec: written.spec, policy, predicted, basis: "range", error: "" } : none(`No published version of ${parsed.name} matches ${policy.range}.`)
    } catch (error) {
      return none(describe(error))
    }
  }

  /** Lets this manager update a bare (unpinned) entry when no session runs. Off by default; changes no config. */
  async setAutoUpdate(key: string, spec: string, enabled: boolean): Promise<Mutation> {
    const store = this.options.autoUpdate
    if (!store) return this.result(false, "Automatic updates by this manager are not available here.", SKIPPED)
    const dir = await this.dirOf(key)
    if (!dir) return this.result(false, OUTSIDE, SKIPPED)
    const entry = this.find(await readConfig(dir), key, spec)
    if (!entry) return this.result(false, MOVED(spec), SKIPPED)
    if (policyOf(entry.spec)?.kind !== "installed" || this.scopeOf(entry.file)) {
      return this.result(false, "Only an unpinned (bare) entry in the global config can be updated by this manager.", SKIPPED)
    }
    const identity = this.identity(entry)
    const next = { ...store.get() }
    if (enabled) next[identity] = true
    else delete next[identity]
    store.set(next)
    const name = parseSpec(entry.spec).name
    return this.result(
      true,
      enabled
        ? `${name} will be updated by this manager when no session is running, while OpenCode Desktop is open.`
        : `${name} stays on its installed version until you update it.`,
      SKIPPED,
    )
  }

  /**
   * Drops the idle-update switch of any plugin that is no longer an unpinned global entry, however that came about
   * (pinned here, edited by hand, removed), so it can never come back on by itself later.
   */
  private pruneAutoUpdate(snapshot: Snapshot): void {
    const store = this.options.autoUpdate
    const flags = store?.get()
    if (!store || !flags || Object.keys(flags).length === 0) return
    const eligible = new Set(
      snapshot.set.entries.filter((entry) => entry.spec && policyOf(entry.spec)?.kind === "installed").map((entry) => this.identity(entry)),
    )
    const stale = Object.keys(flags).filter((identity) => !eligible.has(identity))
    if (stale.length === 0) return
    const next = { ...flags }
    for (const identity of stale) delete next[identity]
    store.set(next)
  }

  private forgetAutoUpdate(identity: string): void {
    const store = this.options.autoUpdate
    if (!store?.get()[identity]) return
    const next = { ...store.get() }
    delete next[identity]
    store.set(next)
  }

  private async optionsContext(key: string, spec: string) {
    const dir = await this.dirOf(key)
    if (!dir) throw new Error(OUTSIDE)
    const set = await readConfig(dir)
    const entry = this.find(set, key, spec)
    if (!entry) return undefined
    const found = await onDisk(entry.spec, entry.file, this.cache)
    const declared = await this.optionsSchema(entry.spec, found)
    const current = entry.options as JsonObject | undefined
    const { masked, secrets } = current ? mask(current, declared.schema) : { masked: undefined, secrets: new Map<string, string>() }
    return { dir, entry, found, declared, current, masked, secrets, identity: this.identity(entry) }
  }

  /** The entry's options for the editor, secrets masked, with the declared schema and earlier values. */
  async optionsInfo(key: string, spec: string): Promise<OptionsInfo> {
    const context = await this.optionsContext(key, spec)
    if (!context) throw new Error(MOVED(spec))
    const { entry, found, declared, masked, secrets, identity } = context
    const id = this.options.ids.get()[identity] ?? ""
    const gui = id ? Boolean(await this.options.runtime.gui(id).catch(() => undefined)) : false
    const history = (this.options.history?.get()[identity] ?? []).map((item) => ({ at: item.at, options: item.options === null ? undefined : item.options }))
    return {
      key,
      spec: entry.spec,
      file: entry.file,
      scope: this.scopeOf(entry.file),
      id,
      options: masked,
      secrets: secrets.size,
      ...(declared.schema ? { schema: declared.schema } : {}),
      schemaSource: declared.source,
      schemaError: declared.error,
      installedVersion: found.version,
      history,
      gui,
    }
  }

  /** The entry's options as written, secrets included. Only for an explicit "show hidden values". */
  async revealOptions(key: string, spec: string): Promise<Json | undefined> {
    const context = await this.optionsContext(key, spec)
    if (!context) throw new Error(MOVED(spec))
    return context.current
  }

  /**
   * Saves an entry's options, or removes them (null). `value` is what the editor holds, secrets still masked;
   * `base` is what it opened with, so a change made elsewhere meanwhile is never overwritten. The value is
   * validated against the declared schema; the previous options are kept, masked, for rollback.
   */
  setOptions(key: string, spec: string, value: Json | null, base: Json | null): Promise<Mutation> {
    return this.exclusive(async () => {
      const context = await this.optionsContext(key, spec)
      if (!context) return this.result(false, MOVED(spec), SKIPPED)
      const { dir, entry, declared, current, masked, secrets, identity } = context
      if (!same(masked, base)) return this.result(false, "The options changed in the config since the editor opened. Nothing was saved; reopen the editor to see them.", SKIPPED)
      let next: JsonObject | undefined
      if (value !== null) {
        const restored = unmask(value, secrets)
        if (hasPlaceholder(restored)) return this.result(false, "A hidden value was moved or renamed, so it cannot be restored. Show hidden values and type it again. Nothing was saved.", SKIPPED)
        const check = validate(restored, declared.schema)
        if (check.issues.length > 0) {
          const issues = check.issues.slice(0, 5).map((issue) => `${issue.path} ${issue.message}`).join("; ")
          return this.result(false, `The options do not match the plugin's schema: ${issues}. Nothing was saved.`, SKIPPED)
        }
        next = restored as JsonObject
      }
      if (same(next, current)) return this.result(true, "The options are unchanged.", SKIPPED)
      const outcome = await editConfig((now) => {
        const at = this.find(now, key, spec)
        if (!at) return { refuse: `${spec} moved in the config meanwhile; nothing was saved` }
        if (!same(at.options, current)) return { refuse: "the options changed in the config meanwhile; nothing was saved" }
        return [optionsEdit(now, at, next)]
      }, dir)
      if (!outcome.ok) return this.result(false, outcome.error, { command: "skipped", config: "failed", runtime: "skipped" })
      this.remember(identity, current === undefined ? null : masked ?? null)
      this.touched.add(identity)
      const written = Date.now()
      const name = parseSpec(entry.spec).name
      const id = this.options.ids.get()[identity] ?? ""
      // A GUI plugin's options can be read back from the server; for others, the server's config reload is the
      // last thing this manager can observe.
      const gui = id ? await this.options.runtime.gui(id).catch(() => undefined) : undefined
      if (gui) {
        const end = Date.now() + this.quick
        let served = gui.options
        while (!same(served, next ?? {}) && Date.now() < end) {
          await sleep(this.poll)
          served = (await this.options.runtime.gui(id).catch(() => undefined))?.options ?? served
        }
        const met = same(served, next ?? {})
        return this.result(met, met ? `${name}'s options are saved, and the server now serves them to its Desktop part.` : `${name}'s options are saved; the server has not served them yet.`, { command: "skipped", config: "succeeded", runtime: met ? "succeeded" : "unconfirmed" }, "", "", undefined)
      }
      const reloaded = this.options.lastEvent
      const waited = reloaded
        ? await this.waitFor((snapshot) => reloaded("config.updated") >= written && Boolean(this.runtimeOf(snapshot, entry.spec, entry.file)), this.quick, this.scopeOf(entry.file))
        : undefined
      const plugin = waited ? this.runtimeOf(waited.snapshot, entry.spec, entry.file) : undefined
      const runtime = waited ? this.runtimeStage(plugin, waited.met) : { stage: "unconfirmed" as Stage, error: "" }
      const message =
        runtime.stage === "succeeded"
          ? `${name}'s options are saved and the server reloaded its config. This plugin has no Desktop part, so the options it runs with cannot be read back.`
          : runtime.stage === "failed"
            ? `${name}'s options are saved, but the plugin failed to load: ${runtime.error}`
            : `${name}'s options are saved; the server has not reported reloading its config yet.`
      return this.result(runtime.stage !== "failed", message, { command: "skipped", config: "succeeded", runtime: runtime.stage }, "", "", waited?.snapshot)
    })
  }

  private remember(identity: string, options: Json): void {
    const store = this.options.history
    if (!store) return
    const all = { ...store.get() } as Record<string, { at: number; options: Json }[]>
    const list = [{ at: Date.now(), options }, ...(all[identity] ?? [])].slice(0, HISTORY_LIMIT)
    all[identity] = list
    store.set(all)
  }

  /** A package's own options schema, else the one a covering descriptor documents for its inline options. */
  private async optionsSchema(spec: string, found: PackageOnDisk): Promise<{ schema?: JsonSchema; source: string; error: string }> {
    const declared = await schemaOf(found)
    if (declared.schema || declared.error) return declared
    const { descriptor, covered } = this.describe(spec, found)
    const target = covered ? descriptor?.targets.find((item) => item.kind === "options") : undefined
    if (!target) return declared
    return resolveSchema(target.schema, target.overrides, found, this.schemas())
  }

  private describe(spec: string, found: PackageOnDisk): FoundDescriptor {
    const parsed = parseSpec(spec)
    const name = parsed.kind === "npm" ? parsed.name : typeof found.manifest?.name === "string" ? found.manifest.name : ""
    return name ? descriptorFor(name, found) : { source: "", covered: undefined, errors: [] }
  }

  private schemas(): SchemaStore {
    return this.options.schemas ?? new SchemaStore({ dir: resolve(tmpdir(), "extension-manager-schemas") })
  }

  /** A saved settings file the plugin has not loaded yet: cleared once the server's event stream reconnects. */
  private settingsPending(identity: string): boolean {
    const at = this.settingsSaved.get(identity)
    if (at === undefined) return false
    if ((this.options.lastEvent?.("stream.connected") ?? 0) > at) {
      this.settingsSaved.delete(identity)
      return false
    }
    return true
  }

  private async settingsContext(key: string, spec: string) {
    const dir = await this.dirOf(key)
    if (!dir) throw new Error(OUTSIDE)
    const set = await readConfig(dir)
    const entry = this.find(set, key, spec)
    if (!entry) return undefined
    const found = await onDisk(entry.spec, entry.file, this.cache)
    const described = this.describe(entry.spec, found)
    return { entry, found, described, identity: this.identity(entry) }
  }

  /**
   * The folders outside projects a plugin's settings file can be in. The server is asked which configuration folder
   * it reads: `OPENCODE_CONFIG_DIR` replaces OpenCode's default folder there, so any other folder is the one that
   * variable names in the server's environment. `note` says how sure that is: "" when the server confirmed it.
   */
  private async settingsFolders(): Promise<Folders & { note: SettingsFile["folderNote"] }> {
    const global = this.options.defaultConfigDir ?? this.options.configDir
    const window = this.options.envConfigDir?.trim() ? resolve(this.options.envConfigDir.trim()) : ""
    let server: string | undefined
    try {
      server = (await this.options.runtime.configFolders())[0]
    } catch {
      server = undefined
    }
    if (server === undefined) return { global, configDir: window, note: window ? "window" : "unknown" }
    if (comparable(server) === comparable(global)) return { global, configDir: "", note: "" }
    return { global, configDir: server, note: window && comparable(window) === comparable(server) ? "" : "server" }
  }

  /** Reads one scope of a settings file, secrets masked. */
  private async readScope(target: FileTarget, schema: JsonSchema | undefined, scope: string, folders: Folders) {
    const location = await locate(target, folders, scope)
    if (!location) return undefined
    const file = await readFileState(location.file)
    const parsed = file.exists ? parseJsonc(file.text) : { value: undefined, error: "" }
    const current = parsed.value
    const { masked, secrets } = current ? mask(current, schema) : { masked: undefined, secrets: new Map<string, string>() }
    return { location, file, current, masked, secrets, parseError: parsed.error }
  }

  /**
   * How the plugin is configured: its descriptor, each settings file with its global and project scopes, its
   * environment variables, and whether it documents its inline options. Read-only.
   */
  async settings(key: string, spec: string): Promise<SettingsInfo> {
    const context = await this.settingsContext(key, spec)
    if (!context) throw new Error(MOVED(spec))
    const { entry, found, described, identity } = context
    const descriptor = described.descriptor
    const usable = descriptor && described.covered === true ? descriptor : undefined
    const projects = await this.projectDirs()
    const folders = await this.settingsFolders()
    const files: SettingsFile[] = []
    for (const target of usable?.targets ?? []) {
      if (target.kind !== "file") continue
      const resolved = await resolveSchema(target.schema, target.overrides, found, this.schemas())
      const defaults = deepDefaults(resolved.schema)
      // The plugin's own order: the global file, the OPENCODE_CONFIG_DIR one, then a project's.
      const order = ["", ...(target.configDir && folders.configDir && comparable(folders.configDir) !== comparable(folders.global) ? [CONFIG_DIR_SCOPE] : []), ...(target.project ? projects : [])]
      const read = (
        await Promise.all(order.map(async (scope) => {
          const one = await this.readScope(target, resolved.schema, scope, folders)
          return one ? { scope, ...one } : undefined
        }))
      ).filter((item): item is NonNullable<typeof item> => item !== undefined)
      const project = (scope: string) => scope !== "" && scope !== CONFIG_DIR_SCOPE
      /** Layers read before this one: every non-project layer earlier in the order. */
      const earlier = (index: number) => read.slice(0, index).filter((item) => !project(item.scope))
      /** Layers read after this one: a project is last, so it has none; other projects are not its layers. */
      const later = (index: number) => (project(read[index]!.scope) ? [] : read.slice(index + 1))
      const scopes: SettingsScope[] = read.map((item, index) => {
        // Built from the masked layers: an inherited secret is shown as hidden, never sent to the window.
        const inherited = earlier(index).reduce<Json | undefined>((sum, layer) => combineLayers(sum, layer.masked, target), defaults)
        const overriddenBy = later(index)
          .filter((layer) => layer.current !== undefined && !layer.parseError)
          .flatMap((layer) => setPointers(layer.current, target).map((set) => ({ pointer: set.pointer, scope: layer.scope, adds: set.adds })))
        const history = (this.options.history?.get()[`${identity}#${target.id}@${item.scope}`] ?? []).map((entry) => ({ at: entry.at, value: entry.options === null ? undefined : entry.options }))
        return {
          scope: item.scope,
          layer: item.scope === "" ? "global" : item.scope === CONFIG_DIR_SCOPE ? "configDir" : "project",
          file: item.location.file,
          exists: item.location.exists,
          shared: item.location.shared,
          value: item.masked,
          secrets: item.secrets.size,
          parseError: item.parseError,
          inherited: inherited ?? {},
          overriddenBy,
          unreadable: later(index).filter((layer) => layer.parseError).map((layer) => layer.scope),
          history,
        }
      })
      files.push({
        id: target.id,
        label: target.label,
        description: target.description,
        names: target.names,
        merge: target.merge,
        applies: target.applies,
        appliesNote: target.appliesNote,
        ...(resolved.schema ? { schema: resolved.schema } : {}),
        schemaSource: resolved.source,
        schemaError: resolved.error,
        folderNote: target.configDir ? folders.note : "",
        configDir: target.configDir ? folders.configDir : "",
        scopes,
      })
    }
    const options = usable?.targets.find((item) => item.kind === "options")
    return {
      key,
      spec: entry.spec,
      name: parseSpec(entry.spec).kind === "npm" ? parseSpec(entry.spec).name : typeof found.manifest?.name === "string" ? found.manifest.name : entry.spec,
      installedVersion: found.version,
      descriptor: {
        source: described.source,
        versions: descriptor?.versions ?? "",
        verifiedVersion: descriptor?.verified.version ?? "",
        verifiedOn: descriptor?.verified.on ?? "",
        evidence: descriptor?.verified.evidence ?? [],
        documentation: descriptor?.documentation ?? "",
        covered: described.covered ?? null,
        errors: described.errors,
      },
      none: usable?.none ?? "",
      controls: usable?.controls ?? "",
      environment: usable?.environment ?? [],
      optionsTarget: options ? { label: options.label, description: options.description, applies: options.applies, appliesNote: options.appliesNote } : null,
      files,
    }
  }

  private async settingsTarget(key: string, spec: string, id: string) {
    const context = await this.settingsContext(key, spec)
    if (!context) return { error: MOVED(spec) }
    const { descriptor, covered } = context.described
    if (!descriptor || covered !== true) return { error: "No verified settings description covers the installed version of this plugin, so its settings file is not edited here." }
    const target = descriptor.targets.find((item): item is FileTarget => item.kind === "file" && item.id === id)
    if (!target) return { error: "This plugin has no such settings file." }
    const resolved = await resolveSchema(target.schema, target.overrides, context.found, this.schemas())
    return { ...context, target, resolved, error: "" }
  }

  /** The project directories the server reports; none when it cannot be asked. */
  private async projectDirs(): Promise<string[]> {
    try {
      return (await this.options.runtime.projects()).map((project) => project.directory)
    } catch {
      return []
    }
  }

  /** A scope the manager may read or write: global, a known OPENCODE_CONFIG_DIR folder, or a project the server reports. */
  private async scopeAllowed(target: FileTarget, scope: string, folders: Folders): Promise<boolean> {
    if (scope === "") return target.global
    if (scope === CONFIG_DIR_SCOPE) return target.configDir && folders.configDir !== "" && comparable(folders.configDir) !== comparable(folders.global)
    return target.project !== "" && (await this.projectDirs()).some((directory) => comparable(directory) === comparable(scope))
  }

  /** A settings file's values as written, secrets included. Only for an explicit "show hidden values". */
  async revealSettings(key: string, spec: string, id: string, scope: string): Promise<Json | undefined> {
    const context = await this.settingsTarget(key, spec, id)
    if (context.error || !("target" in context)) throw new Error(context.error)
    const folders = await this.settingsFolders()
    if (!(await this.scopeAllowed(context.target, scope, folders))) throw new Error("This plugin does not read settings for that scope, or the server does not report it.")
    const read = await this.readScope(context.target, context.resolved.schema, scope, folders)
    return read?.current
  }

  /**
   * Saves one scope of a plugin's own settings file. Only the settings that differ from what the editor opened
   * with are changed in the file, so comments, unknown settings and hidden values stay as they are. `base` must
   * still match the file; `value` null empties the file's settings (the plugin then uses its defaults).
   */
  setSettings(key: string, spec: string, id: string, scope: string, value: Json | null, base: Json | null): Promise<Mutation> {
    return this.exclusive(async () => {
      const context = await this.settingsTarget(key, spec, id)
      if (context.error || !("target" in context)) return this.result(false, context.error, SKIPPED)
      const { target, resolved, identity, entry } = context
      const folders = await this.settingsFolders()
      if (!(await this.scopeAllowed(target, scope, folders))) return this.result(false, "This plugin does not read settings for that scope, or the server does not report it. Nothing was saved.", SKIPPED)
      if (resolved.error) return this.result(false, `The settings schema could not be used: ${resolved.error}. Nothing was saved.`, SKIPPED)
      const read = await this.readScope(target, resolved.schema, scope, folders)
      if (!read) return this.result(false, "This plugin does not read settings for that scope. Nothing was saved.", SKIPPED)
      if (read.parseError) return this.result(false, `${read.location.file} does not parse (${read.parseError}), so it is not changed. Fix the file by hand first.`, SKIPPED)
      if (!same(read.masked ?? null, base)) return this.result(false, "The settings file changed since the editor opened. Nothing was saved; reopen the editor to see it.", SKIPPED)
      // Emptying a file keeps its `$schema` pointer: it is the editor's hint, not a setting.
      const kept = Object.fromEntries(Object.entries((read.current ?? {}) as JsonObject).filter(([name]) => name.startsWith("$")))
      const restored = value === null ? kept : unmask(value, read.secrets)
      if (hasPlaceholder(restored)) return this.result(false, "A hidden value was moved or renamed, so it cannot be restored. Show hidden values and type it again. Nothing was saved.", SKIPPED)
      if (!restored || typeof restored !== "object" || Array.isArray(restored)) return this.result(false, "Settings must be a JSON object. Nothing was saved.", SKIPPED)
      const blocking = validate(restored, resolved.schema).issues.filter((issue) => !issue.undeclared)
      if (blocking.length > 0) {
        const issues = blocking.slice(0, 5).map((issue) => `${issue.path} ${issue.message}`).join("; ")
        return this.result(false, `The settings do not match the plugin's schema: ${issues}. Nothing was saved.`, SKIPPED)
      }
      const before = read.current ?? {}
      const wanted = read.location.exists ? (restored as JsonObject) : ({ ...target.initial, ...(restored as JsonObject) } as JsonObject)
      const list = changes(before, wanted)
      if (list.length === 0) return this.result(true, "The settings are unchanged.", SKIPPED)
      const text = applyChanges(read.file.text, list)
      const check = parseJsonc(text)
      if (check.error || !same(check.value, wanted)) return this.result(false, "The edit could not be applied to the file exactly. Nothing was saved.", SKIPPED)
      try {
        await serialise(() => atomicWrite(read.file, text))
      } catch (error) {
        return this.result(false, `${describe(error)}. Nothing was saved.`, { command: "skipped", config: "failed", runtime: "skipped" })
      }
      this.remember(`${identity}#${target.id}@${scope}`, read.location.exists ? (read.masked ?? null) : null)
      if (target.applies !== "live") this.settingsSaved.set(identity, Date.now())
      const name = parseSpec(entry.spec).kind === "npm" ? parseSpec(entry.spec).name : target.label
      const where = read.location.file
      const message =
        target.applies === "live"
          ? `${name}'s settings are saved to ${where}; the plugin applies them as it runs.`
          : target.applies === "reload"
            ? `${name}'s settings are saved to ${where}. They apply when the plugin is next loaded.`
            : `${name}'s settings are saved to ${where}. Restart the server for the plugin to read them.`
      return this.result(true, message, { command: "skipped", config: "succeeded", runtime: "skipped" })
    })
  }

  /** Read-only: the server's own update check, plus the latest npm version of every registry entry. */
  async checkUpdates(refresh: boolean): Promise<UpdateCheck> {
    const state = await this.state()
    let official: RuntimePlugin[] = []
    let error = ""
    try {
      official = await this.options.runtime.check()
    } catch (cause) {
      error = describe(cause)
    }
    const npmEntries = state.entries.filter((entry) => entry.kind === "npm")
    const items: UpdateCheck["items"][number][] = []
    let cursor = 0
    const worker = async () => {
      while (cursor < npmEntries.length) {
        const entry = npmEntries[cursor++]!
        const reported = official.find((plugin) => plugin.source.type === "package" && plugin.source.target === entry.spec)
        try {
          const latest = await this.options.catalogue.latest(entry.name, refresh)
          const current = entry.configured || entry.runtimeVersion
          const outdated = Boolean(reported?.source.type === "package" && reported.source.outdated) || (current !== "" && newer(latest, current))
          items.push({ key: entry.key, latest, outdated, error: "" })
        } catch (cause) {
          items.push({ key: entry.key, latest: "", outdated: Boolean(reported?.source.type === "package" && reported.source.outdated), error: describe(cause) })
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(6, npmEntries.length) }, worker))
    return { checkedAt: Date.now(), items, error }
  }
}
