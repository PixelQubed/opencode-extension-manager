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
 * Every mutation reports the command, the config and the runtime separately (staged reporting adapted from
 * meiyx7/opencode-plugin-hub, MIT). A runtime that has not confirmed the change is `unconfirmed`, never success.
 * Nothing here installs, updates or loads a package unless the owner asked for that exact action.
 */
import { tmpdir } from "node:os"
import { dirname } from "node:path"
import type { Catalogue } from "../core/catalogue"
import { describe } from "../core/http"
import { disableRule, enableRule, evaluateRules, exactDisableRules, isControlSpec, parseControl } from "../core/rules"
import { isExactVersion, isPackageName, newer, parseSpec } from "../core/spec"
import type { InstalledEntry, ManagerState, Mutation, Stage, UpdateCheck } from "../types"
import { type Cli, classify } from "./cli"
import { type ConfigSet, type Edit, type Entry, arrayKey, arrayLength, editConfig, readConfig, serialise, specPath, targetFile } from "./config"
import { type Runtime, type RuntimePlugin, matchRuntime, normalisePath } from "./runtime"

export const SELF_ID = "extension-manager"
export const SELF_PACKAGE = "opencode-extension-manager"

export interface IdStore {
  get(): Readonly<Record<string, string>>
  set(next: Record<string, string>): void
}

export interface ManagerOptions {
  readonly configDir: string
  readonly opencodeVersion: string
  readonly cli: Cli
  readonly runtime: Runtime
  readonly catalogue: Catalogue
  readonly ids: IdStore
  /** Polling interval and deadlines, shortened by tests. */
  readonly pollMs?: number
  readonly settleMs?: number
}

type Snapshot = { set: ConfigSet; runtime: readonly RuntimePlugin[] | undefined; runtimeError: string }

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

export class Manager {
  private busy = false
  private readonly poll: number
  private readonly settle: number
  /** The shorter deadline for changes that only unload: removal and disable. */
  private readonly quick: number

  constructor(private readonly options: ManagerOptions) {
    this.poll = options.pollMs ?? 750
    // A new version is downloaded and installed by the server before it loads: 40-50 s in qualification.
    this.settle = options.settleMs ?? 150_000
    this.quick = Math.min(30_000, this.settle)
  }

  private identity(entry: { spec: string; file: string }): string {
    const spec = parseSpec(entry.spec)
    return spec.kind === "npm" ? `npm:${spec.name.toLowerCase()}` : `${spec.kind}:${normalisePath(spec.name, dirname(entry.file))}`
  }

  private async snapshot(): Promise<Snapshot> {
    const set = await readConfig(this.options.configDir)
    try {
      return { set, runtime: await this.options.runtime.list(), runtimeError: "" }
    } catch (error) {
      return { set, runtime: undefined, runtimeError: describe(error) }
    }
  }

  private describeEntry(snapshot: Snapshot, entry: Entry, known: Record<string, string>): InstalledEntry {
    const spec = parseSpec(entry.spec)
    const runtime = snapshot.runtime ? matchRuntime(entry.spec, spec.kind, dirname(entry.file), snapshot.runtime) : undefined
    const identity = this.identity(entry)
    const id = runtime?.id ?? known[identity] ?? ""
    if (runtime?.id) known[identity] = runtime.id
    const verdict = id ? evaluateRules(snapshot.set.sequence, id) : undefined
    const status = !snapshot.runtime
      ? "unknown"
      : runtime
        ? runtime.state.status
        : verdict?.disabled
          ? "disabled"
          : "missing"
    const source = runtime?.source
    return {
      key: `${entry.file}#${entry.index}`,
      file: entry.file,
      spec: entry.spec,
      kind: spec.kind,
      name: spec.name,
      pin: spec.pin,
      configured: spec.version,
      hasOptions: entry.hasOptions,
      id,
      status,
      runtimeVersion: source?.type === "package" ? (source.version ?? "") : source?.type === "local" ? "local" : "",
      error: runtime?.state.status === "failed" ? runtime.state.error : "",
      rule: verdict?.rule?.raw ?? "",
      features: Object.entries(runtime?.features ?? {}).filter(([, on]) => on).map(([name]) => name),
      outdated: source?.type === "package" ? Boolean(source.outdated) : false,
      latest: "",
      self: id === SELF_ID || (spec.kind === "npm" && spec.name === SELF_PACKAGE),
    }
  }

  private build(snapshot: Snapshot): ManagerState {
    const known = { ...this.options.ids.get() }
    const before = JSON.stringify(known)
    const entries = snapshot.set.entries.filter((entry) => entry.spec && !isControlSpec(entry.spec)).map((entry) => this.describeEntry(snapshot, entry, known))
    if (JSON.stringify(known) !== before) this.options.ids.set(known)
    const rules = snapshot.set.entries
      .map((entry) => ({ entry, rule: parseControl(entry.spec, entry.order) }))
      .filter((row) => row.rule)
      .map(({ entry, rule }) => ({ file: entry.file, raw: rule!.raw, target: rule!.target, negate: rule!.negate }))
    return {
      files: snapshot.set.files.map((file) => ({ path: file.path, exists: file.exists, hasPlugins: file.hasPlugins, parseError: file.parseError })),
      entries,
      rules,
      target: targetFile(snapshot.set),
      runtime: { available: Boolean(snapshot.runtime), error: snapshot.runtimeError },
      cli: { available: this.options.cli.available, version: this.options.opencodeVersion },
      opencodeVersion: this.options.opencodeVersion,
    }
  }

  async state(): Promise<ManagerState> {
    return this.build(await this.snapshot())
  }

  /**
   * Waits for the server to report what the change should produce; returns the last snapshot either way.
   *
   * It only watches. The server reloads by itself when its config directory changes. Qualification showed that
   * `opencode reload` sent while the server was installing a package ended the server process (see
   * docs/qualification.md); in Desktop that server is the app's own, so the manager never sends it.
   */
  private async waitFor(test: (snapshot: Snapshot) => boolean | undefined, deadline = this.settle): Promise<{ snapshot: Snapshot; met: boolean }> {
    const end = Date.now() + deadline
    let snapshot = await this.snapshot()
    while (Date.now() < end) {
      if (snapshot.runtime && test(snapshot)) return { snapshot, met: true }
      await sleep(this.poll)
      snapshot = await this.snapshot()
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

  remove(key: string, spec: string): Promise<Mutation> {
    return this.exclusive(async () => {
      const set = await readConfig(this.options.configDir)
      const entry = this.find(set, key, spec)
      if (!entry) return this.result(false, `${spec} is no longer in the config as shown. Refresh and try again.`, { command: "skipped", config: "unchanged", runtime: "skipped" })
      const parsed = parseSpec(entry.spec)
      const before = await this.snapshot()
      if (this.build(before).entries.find((candidate) => candidate.key === key)?.self) {
        return this.result(false, "The extension manager does not remove itself. Remove it with `opencode plugin remove` or by editing the config.", { command: "skipped", config: "unchanged", runtime: "skipped" })
      }
      const wasLoaded = Boolean(this.runtimeOf(before, entry.spec, entry.file))
      let command: Stage = "skipped"
      let detail = ""
      if (parsed.kind === "local") {
        const outcome = await editConfig((current) => {
          const now = this.find(current, key, spec)
          if (!now) return { refuse: `${spec} moved in the config meanwhile; nothing was removed` }
          return [{ file: now.file, path: [arrayKey(current, now.file), now.index], value: undefined }]
        }, this.options.configDir)
        if (!outcome.ok) return this.result(false, outcome.error, { command, config: "failed", runtime: "skipped" })
      } else {
        const cli = await serialise(() => this.options.cli.remove(entry.spec, tmpdir()))
        command = cli.ok ? "succeeded" : "failed"
        detail = cli.output
        if (!cli.ok) {
          const still = (await readConfig(this.options.configDir)).entries.some((candidate) => candidate.spec === entry.spec)
          return this.result(false, `Removing ${entry.spec} failed: ${cli.message || "the CLI reported an error"}.`, { command, config: still ? "unchanged" : "succeeded", runtime: "skipped" }, detail)
        }
      }
      const gone = !(await readConfig(this.options.configDir)).entries.some((candidate) => candidate.file === entry.file && candidate.spec === entry.spec)
      if (!gone) return this.result(false, `${entry.spec} is still in the config after the CLI reported success.`, { command, config: "failed", runtime: "skipped" }, detail)
      const waited = wasLoaded ? await this.waitFor((snapshot) => !this.runtimeOf(snapshot, entry.spec, entry.file), this.quick) : undefined
      const runtime: Stage = !wasLoaded ? "skipped" : waited?.met ? "succeeded" : "unconfirmed"
      const where = parsed.kind === "local" ? " Its directory was not touched." : ""
      const message = runtime === "unconfirmed" ? `${entry.spec} is removed from the config; the server still reports it loaded.` : `${entry.spec} is removed.${where}`
      return this.result(runtime !== "unconfirmed", message, { command, config: "succeeded", runtime }, detail, "", waited?.snapshot)
    })
  }

  /** Points a registry entry at an exact version, keeping its options and its place in the config. */
  setVersion(key: string, spec: string, version: string): Promise<Mutation> {
    return this.exclusive(() => this.changeVersion(key, spec, version))
  }

  private async changeVersion(key: string, spec: string, version: string): Promise<Mutation> {
    const set = await readConfig(this.options.configDir)
    const entry = this.find(set, key, spec)
    if (!entry) return this.result(false, `${spec} is no longer in the config as shown. Refresh and try again.`, { command: "skipped", config: "unchanged", runtime: "skipped" })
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
    }, this.options.configDir)
    if (!outcome.ok) return this.result(false, outcome.error, { command: "skipped", config: "failed", runtime: "skipped" })
    const waited = await this.waitFor((snapshot) => {
      const plugin = this.runtimeOf(snapshot, next, entry.file)
      if (!plugin) return false
      return plugin.state.status === "failed" || (plugin.source.type === "package" && plugin.source.version === version)
    })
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
      const outcome = await editConfig((current) => {
        const now = this.find(current, key, spec)
        if (!now) return { refuse: `${spec} moved in the config meanwhile; nothing was reverted` }
        return [{ file: now.file, path: specPath(current, now), value: previous }]
      }, this.options.configDir)
      if (!outcome.ok) return this.result(false, outcome.error, { command: "skipped", config: "failed", runtime: "skipped" })
      const entry = outcome.set.entries.find((candidate) => `${candidate.file}#${candidate.index}` === key)
      const waited = await this.waitFor((snapshot) => Boolean(entry && this.runtimeOf(snapshot, previous, entry.file)))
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
      const set = await readConfig(this.options.configDir)
      const entry = this.find(set, key, spec)
      if (!entry) return this.result(false, `${spec} is no longer in the config as shown. Refresh and try again.`, { command: "skipped", config: "unchanged", runtime: "skipped" })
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

  setEnabled(id: string, enabled: boolean): Promise<Mutation> {
    return this.exclusive(async () => {
      if (!id) return this.result(false, "The plugin's id is not known yet: it has to load once before it can be disabled here.", { command: "skipped", config: "unchanged", runtime: "skipped" })
      if (id === SELF_ID) return this.result(false, "The extension manager does not disable itself.", { command: "skipped", config: "unchanged", runtime: "skipped" })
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
