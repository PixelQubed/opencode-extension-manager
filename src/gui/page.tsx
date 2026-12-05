/**
 * The Extensions settings page: installed plugins with their runtime status, then the catalogue.
 *
 * The installed list follows the config and the server by itself (see model.ts); the header's action restarts
 * OpenCode, which main refuses while a session runs.
 *
 * The discover filters, the install confirmation and the one-at-a-time "update all" follow
 * lay-wang/opencode-plugin-market (MIT); see THIRD_PARTY_NOTICES.md.
 */
import { For, Show, createEffect, createSignal, on, onCleanup, onMount } from "solid-js"
import type { Context, UiMenuEntry } from "@opencode/plugin/gui"
import { sameRepository } from "../core/sources"
import type { CatalogueItem, InstalledEntry, SearchInput, SearchResult, SourceStatus } from "../types"
import { confirmChange } from "./confirm"
import { openIntelligence } from "./intelligence"
import { openDetail } from "./detail"
import { compactNumber, fileName, isDisabled, pinTarget, relativeTime } from "./format"
import type { Model } from "./model"
import { openOptions } from "./options"
import { openPolicy } from "./policy"
import { listedBy, onlyAdded, openGitInstall, openSources } from "./sources"

type Generation = "v2" | "desktop" | "any"
type Sort = NonNullable<SearchInput["sort"]>

export function ExtensionsPage(props: { ctx: Context; model: Model }) {
  const { ctx, model } = props
  const ui = ctx.ui
  const t = ctx.t
  const locale = () => ctx.locale.locale()

  onMount(() => {
    model.follow()
    void model.refresh().then(() => model.checkUpdates(false))
  })

  async function confirmRestart() {
    const choice = await confirmChange(ctx, { title: t("restart.title"), description: t("restart.description"), confirm: t("restart.confirm"), offerServer: true })
    if (choice) await model.restart(false, "requested", choice.server)
  }

  const entries = () => model.state()?.entries ?? []
  const outdated = () => entries().filter((entry) => model.updates().get(entry.key)?.outdated && entry.kind === "npm")
  /** Whether a catalogue item is configured: npm by name, Git by repository whatever its ref. */
  const isInstalled = (item: CatalogueItem) =>
    item.git
      ? entries().some((entry) => entry.kind === "git" && sameRepository(entry.spec, item.git!))
      : entries().some((entry) => entry.kind === "npm" && entry.name.toLowerCase() === item.name.toLowerCase())

  return (
    <ui.SettingsLayout
      title={t("title")}
      description={t("description")}
      actions={
        <ui.Button size="small" variant="ghost" icon="refresh" disabled={model.state()?.restart.state === "relaunching"} onClick={() => void confirmRestart()}>
          {t("restart.button")}
        </ui.Button>
      }
    >
      <Banners ctx={ctx} model={model} />
      <ui.SettingsSection
        title={t("installed.title")}
        footer={<UpdateFooter ctx={ctx} model={model} outdated={outdated()} />}
      >
        <Show when={model.projects().length > 0}>
          <div class="oxm-toolbar">
            <ui.Select
              label={t("scope.label")}
              value={model.scope() || "*"}
              options={[{ value: "*", label: t("scope.global") }, ...model.projects().map((project) => ({ value: project.directory, label: t("scope.withProject", { name: fileName(project.directory) }) }))]}
              onChange={(value) => model.setScope(value === "*" ? "" : value)}
              placement="bottom-start"
            />
          </div>
        </Show>
        <Show when={model.state()} fallback={<div class="oxm-empty">{model.error() || t("loading")}</div>}>
          <Show when={entries().length > 0} fallback={<div class="oxm-empty">{t("installed.empty")}</div>}>
            <For each={entries()}>{(entry) => <InstalledRow ctx={ctx} model={model} entry={entry} />}</For>
          </Show>
        </Show>
      </ui.SettingsSection>
      <Discover ctx={ctx} model={model} installed={isInstalled} locale={locale()} />
    </ui.SettingsLayout>
  )
}

function Banners(props: { ctx: Context; model: Model }) {
  const t = props.ctx.t
  const state = () => props.model.state()
  const stale = () => state()?.entries.filter((entry) => entry.restartReason === "stale") ?? []
  const terminal = () => state()?.entries.filter((entry) => entry.restartReason === "terminal") ?? []
  return (
    <>
      <For each={state()?.files.filter((file) => file.parseError) ?? []}>
        {(file) => <div class="oxm-banner" data-tone="danger">{t("banner.parse", { file: file.path, error: file.parseError })}</div>}
      </For>
      <Show when={state() && !state()!.runtime.available}>
        <div class="oxm-banner" data-tone="warn">{t("banner.runtime", { error: state()!.runtime.error })}</div>
      </Show>
      <Show when={state() && !state()!.cli.available}>
        <div class="oxm-banner" data-tone="warn">{t("banner.cli")}</div>
      </Show>
      <Show when={state()?.restart.state === "waiting"}>
        <div class="oxm-banner oxm-banner-row" data-tone="info">
          <span>{t("restart.waiting", { count: state()!.restart.running })}</span>
          <props.ctx.ui.Button size="small" variant="ghost" onClick={() => void props.model.cancelRestart()}>
            {t("restart.cancel")}
          </props.ctx.ui.Button>
        </div>
      </Show>
      <Show when={state()?.restart.state === "relaunching"}>
        <div class="oxm-banner" data-tone="info">{t("restart.relaunching")}</div>
      </Show>
      <Show when={state()?.restart.state === "failed"}>
        <div class="oxm-banner" data-tone="danger">{state()!.restart.error}</div>
      </Show>
      <Show when={stale().length > 0 && state()?.restart.state !== "waiting"}>
        <div class="oxm-banner oxm-banner-row" data-tone="warn">
          <span>{t("restart.stale", { list: stale().map((entry) => `${entry.name} ${entry.runtimeVersion} → ${entry.installedVersion}`).join(", ") })}</span>
          <props.ctx.ui.Button size="small" variant="neutral" onClick={() => void props.model.restart(true, "stale plugin")}>
            {t("restart.whenIdle")}
          </props.ctx.ui.Button>
        </div>
      </Show>
      <Show when={terminal().length > 0}>
        <div class="oxm-banner">{t("restart.terminal", { list: terminal().map((entry) => entry.name).join(", ") })}</div>
      </Show>
    </>
  )
}

function UpdateFooter(props: { ctx: Context; model: Model; outdated: InstalledEntry[] }) {
  const { ctx, model } = props
  const ui = ctx.ui
  const t = ctx.t
  const summary = () => {
    if (model.checking()) return t("installed.checking")
    if (model.checkError()) return t("installed.checkFailed", { error: model.checkError() })
    if (!model.checkedAt()) return ""
    const when = t("installed.checkedAt", { when: relativeTime(model.checkedAt(), Date.now(), ctx.locale.locale()) })
    return props.outdated.length === 0 ? `${when}. ${t("installed.upToDate")}` : when
  }

  async function updateAll() {
    const targets = props.outdated
      .map((entry) => ({ entry, latest: model.updates().get(entry.key)?.latest ?? "" }))
      .filter((target) => target.latest)
    if (targets.length === 0) return
    const choice = await confirmChange(ctx, {
      title: t("updateAll.title", { count: targets.length }),
      description: t("updateAll.description", { list: targets.map((target) => `${target.entry.name} → ${target.latest}`).join(", ") }),
      confirm: t("update.confirm"),
      offerRestart: true,
    })
    if (!choice) return
    // One at a time, in the order shown; each reports its own outcome.
    let succeeded = 0
    for (const target of targets) {
      const current = model.state()?.entries.find((entry) => entry.key === target.entry.key && entry.spec === target.entry.spec)
      if (!current) continue
      const result = await model.mutate(t("entry.update", { version: target.latest }), (bridge) => bridge.update({ key: current.key, spec: current.spec, version: target.latest }))
      if (result?.ok) succeeded++
    }
    if (choice.restart && succeeded > 0) await model.restart(true, "after updates")
  }

  return (
    <div class="oxm-footer">
      <span class="oxm-muted">{summary()}</span>
      <div class="oxm-actions">
        <Show when={props.outdated.length > 0}>
          <ui.Button size="small" variant="neutral" icon="arrow-down-to-line" disabled={Boolean(model.busy())} onClick={() => void updateAll()}>
            {t("installed.updateAll", { count: props.outdated.length })}
          </ui.Button>
        </Show>
        <ui.Button size="small" variant="ghost" busy={model.checking()} onClick={() => void model.checkUpdates(true)}>
          {t("installed.checkUpdates")}
        </ui.Button>
      </div>
    </div>
  )
}

function StatusPill(props: { ctx: Context; entry: InstalledEntry }) {
  const ui = props.ctx.ui
  return (
    <span class="oxm-pill" data-status={props.entry.status} title={props.entry.error || undefined}>
      <Show when={props.entry.status === "loading"} fallback={<span class="oxm-dot" />}>
        <ui.Loader size="small" />
      </Show>
      {props.ctx.t(`status.${props.entry.status}`)}
    </span>
  )
}

function InstalledRow(props: { ctx: Context; model: Model; entry: InstalledEntry }) {
  const { ctx, model } = props
  const ui = ctx.ui
  const t = ctx.t
  const entry = () => props.entry
  const update = () => model.updates().get(entry().key)
  const latest = () => (update()?.outdated ? update()!.latest : "")
  const pin = () => pinTarget(entry())
  const busy = () => Boolean(model.busy())
  const label = () => (entry().kind === "local" ? fileName(entry().name.replace(/[\\/]+$/, "")) : entry().name)

  async function confirmUpdate() {
    const version = latest()
    if (!version) return
    const choice = await confirmChange(ctx, {
      title: t("update.title", { name: entry().name, version }),
      description: [t("update.description"), entry().pin === "exact" ? t("update.pinned", { version }) : ""].filter(Boolean).join(" "),
      confirm: t("update.confirm"),
      offerRestart: true,
    })
    if (!choice) return
    await model.mutate(t("entry.update", { version }), (bridge) => bridge.update({ key: entry().key, spec: entry().spec, version }), false, choice.restart)
  }

  async function confirmPin() {
    const version = pin()
    if (!version) return
    const confirmed = await ctx.dialogs.confirm({
      title: t("pin.title", { name: entry().name, version }),
      description: t("pin.description", { spec: entry().spec, name: entry().name, version }),
      confirm: t("pin.confirm"),
    })
    if (confirmed) await model.mutate(t("menu.pin", { version }), (bridge) => bridge.setVersion({ key: entry().key, spec: entry().spec, version }))
  }

  async function confirmRemove() {
    const local = entry().kind === "local"
    const confirmed = await ctx.dialogs.confirm({
      title: t("remove.title", { name: label() }),
      description: local ? t("remove.local", { file: entry().file }) : t("remove.description", { spec: entry().spec, file: entry().file }),
      confirm: t("remove.confirm"),
      danger: true,
    })
    if (confirmed) await model.mutate(t("menu.remove"), (bridge) => bridge.remove({ key: entry().key, spec: entry().spec }))
  }

  const toggle = (enabled: boolean) =>
    void model.mutate(t("entry.enable"), (bridge) => bridge.setEnabled({ id: entry().id, enabled }))

  const menu = (): UiMenuEntry[] => {
    const items: UiMenuEntry[] = []
    if (entry().kind === "npm") {
      items.push({ label: t("menu.details"), icon: "eye", onSelect: () => openDetail(ctx, model, entry().name, entry()) })
      items.push({ label: t("menu.changeVersion"), icon: "branch", disabled: busy(), onSelect: () => openDetail(ctx, model, entry().name, entry()) })
      if (pin()) items.push({ label: t("menu.pin", { version: pin() }), icon: "pin", disabled: busy(), onSelect: () => void confirmPin() })
      if (!entry().self) items.push({ label: t("menu.policy"), icon: "settings-gear", disabled: busy(), onSelect: () => openPolicy(ctx, model, entry()) })
      items.push({ label: t("menu.open"), icon: "square-arrow-top-right", onSelect: () => ctx.system.openExternal(`https://www.npmjs.com/package/${entry().name}`) })
    }
    items.push({ label: t("intelligence.button"), icon: "eye", onSelect: () => openIntelligence(ctx, model, { name: entry().name, key: entry().key }) })
    items.push({ label: t("menu.options"), icon: "sliders", disabled: busy(), onSelect: () => openOptions(ctx, model, entry()) })
    if (ctx.desktop) items.push({ label: t("menu.reveal"), icon: "folder", onSelect: () => void ctx.desktop?.reveal(entry().file) })
    if (!entry().self) {
      items.push({ type: "separator" })
      items.push({ label: t("menu.remove"), icon: "trash", disabled: busy(), onSelect: () => void confirmRemove() })
    }
    return items
  }

  const meta = () => {
    const parts: string[] = []
    if (entry().kind !== "local") parts.push(entry().spec)
    else parts.push(entry().name)
    parts.push(...versionFacts(t, entry()))
    if (entry().autoUpdate !== "off") parts.push(t(`entry.auto.${entry().autoUpdate}`))
    if (entry().scope) parts.push(t("entry.project", { name: fileName(entry().scope) }))
    if (entry().hasOptions) parts.push(t("entry.options"))
    if (entry().rule) parts.push(t("entry.rule", { rule: entry().rule }))
    return parts.join(" · ")
  }

  return (
    <ui.SettingsRow
      title={
        <span class="oxm-title">
          <span class="oxm-name" title={entry().spec}>{label()}</span>
          <StatusPill ctx={ctx} entry={entry()} />
          <span class="oxm-badge" data-pin={entry().pin} title={entry().pin === "auto" ? t("pin.auto.hint") : entry().pin === "bare" ? t("pin.bare.hint") : entry().kind === "local" ? t("entry.local") : undefined}>
            {t(`pin.${entry().pin}`)}
          </span>
          <Show when={latest()}>
            <span class="oxm-badge" data-tone="info">{t("entry.updateAvailable", { version: latest() })}</span>
          </Show>
        </span>
      }
      description={
        <span class="oxm-meta">
          <span class="oxm-mono">{meta()}</span>
          <Show when={entry().error}>
            <span class="oxm-error">{entry().error}</span>
          </Show>
          <Show when={entry().self}>
            <span class="oxm-muted">{t("entry.self")}</span>
          </Show>
        </span>
      }
    >
      <div class="oxm-actions">
        <Show when={latest() && entry().kind === "npm"}>
          <ui.Button size="small" variant="neutral" disabled={busy()} onClick={() => void confirmUpdate()}>
            {t("entry.update", { version: latest() })}
          </ui.Button>
        </Show>
        <Show
          when={!entry().self && entry().id}
          fallback={
            <Show when={!entry().self}>
              <ui.Tooltip value={t("entry.noId")}>
                <ui.Switch checked={!isDisabled(entry())} label={t("entry.enable")} hideLabel disabled onChange={() => undefined} />
              </ui.Tooltip>
            </Show>
          }
        >
          <ui.Switch checked={!isDisabled(entry())} label={t("entry.enable")} hideLabel disabled={busy()} onChange={toggle} />
        </Show>
        <ui.Menu label={t("more")} items={menu()} />
      </div>
    </ui.SettingsRow>
  )
}

/**
 * Which versions are configured, on disk and loaded, saying only what differs: one version when all agree.
 * The configured version is the spec itself, shown first.
 */
function versionFacts(t: Context["t"], entry: InstalledEntry): string[] {
  if (entry.kind !== "npm") return []
  const loaded = entry.runtimeVersion
  const installed = entry.installedVersion
  if (loaded && installed && loaded !== installed) return [t("entry.loaded", { version: loaded }), t("entry.installed", { version: installed })]
  const version = loaded || installed
  if (!version || version === entry.configured) return []
  return [loaded ? t("entry.runs", { version }) : t("entry.installed", { version })]
}

function Discover(props: { ctx: Context; model: Model; installed: (item: CatalogueItem) => boolean; locale: string }) {
  const { ctx, model } = props
  const ui = ctx.ui
  const t = ctx.t
  const [query, setQuery] = createSignal("")
  const [debounced, setDebounced] = createSignal("")
  const [source, setSource] = createSignal("opendock")
  const [sources, setSources] = createSignal<readonly SourceStatus[]>([])
  const [generation, setGeneration] = createSignal<Generation>("v2")
  const [category, setCategory] = createSignal("")
  const [sort, setSort] = createSignal<Sort>("score")
  const [result, setResult] = createSignal<SearchResult>()
  const [error, setError] = createSignal("")
  const [searching, setSearching] = createSignal(false)
  let sequence = 0
  let timer: ReturnType<typeof setTimeout> | undefined

  createEffect(
    on(query, (value) => {
      clearTimeout(timer)
      timer = setTimeout(() => setDebounced(value), 300)
    }),
  )
  onCleanup(() => clearTimeout(timer))

  async function search(refresh = false) {
    const id = ++sequence
    setSearching(true)
    try {
      const input = {
        query: debounced(),
        source: source(),
        category: (source() === "opendock" || source() === "all") && category() ? category() : undefined,
        generation: generation() === "any" ? undefined : (generation() as "v2" | "desktop"),
        sort: sort(),
        refresh,
      }
      const next = (await model.bridge.search(input)) as unknown as SearchResult
      if (id !== sequence) return
      setResult(next)
      setError("")
    } catch (cause) {
      if (id !== sequence) return
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      if (id === sequence) setSearching(false)
    }
  }

  createEffect(on([debounced, source, generation, category, sort], () => void search()))

  onMount(() => {
    void model.bridge.sources().then(
      (next) => setSources(next as unknown as SourceStatus[]),
      () => setSources([]),
    )
  })

  /** After the sources change: a removed or disabled source in use falls back to OpenDock (or all), and the list reloads. */
  function sourcesChanged(next: readonly SourceStatus[]) {
    setSources(next)
    const current = source()
    if (current !== "all" && !next.some((item) => item.id === current && item.enabled)) {
      setSource(next.some((item) => item.id === "opendock" && item.enabled) ? "opendock" : "all")
    } else void search()
  }

  const sourceOptions = () => [
    ...sources()
      .filter((item) => item.enabled)
      .map((item) => ({ value: item.id, label: item.label })),
    ...(sources().filter((item) => item.enabled).length > 1 ? [{ value: "all", label: t("discover.source.all") }] : []),
  ]
  const sourceLabel = (id: string) => (id === "all" ? t("discover.source.all") : (sources().find((item) => item.id === id)?.label ?? id))
  /** Only OpenDock (and the merged view, which includes it) sorts by stars and trending. */
  const npmLike = () => source() !== "opendock" && source() !== "all"

  const sorts = (): { value: Sort; label: string }[] =>
    (npmLike() ? (["score", "downloads", "updated"] as const) : (["score", "downloads", "stars", "trending", "updated"] as const)).map((value) => ({
      value,
      label: t(`discover.sort.${value}`),
    }))

  const provenance = () => {
    const current = result()
    if (!current) return ""
    const p = current.provenance
    const when = relativeTime(p.fetchedAt, Date.now(), props.locale)
    if (p.fallback) return t("discover.fallback", { error: p.error })
    if (p.stale) return t("discover.stale", { when, error: p.error })
    if (p.error) return t("discover.partial", { error: p.error })
    return t("discover.from", { source: sourceLabel(p.source), when })
  }

  return (
    <ui.SettingsSection
      title={t("discover.title")}
      footer={
        <div class="oxm-footer">
          <span class="oxm-muted" data-tone={result()?.provenance.fallback || result()?.provenance.stale || result()?.provenance.error ? "warn" : undefined}>
            {provenance()}
            <Show when={result()}>
              {" · "}
              {t("discover.shown", { shown: result()!.items.length, total: result()!.total })}
            </Show>
          </span>
          <div class="oxm-actions">
            <ui.Button size="small" variant="ghost" icon="globe" onClick={() => openSources(ctx, model, sourcesChanged)}>
              {t("sources.button")}
            </ui.Button>
            <ui.Button size="small" variant="ghost" busy={searching()} onClick={() => void search(true)}>
              {t("refresh")}
            </ui.Button>
          </div>
        </div>
      }
    >
      <div class="oxm-toolbar">
        <ui.TextInput type="search" value={query()} onInput={setQuery} onSubmit={(value) => setDebounced(value)} label={t("discover.search")} placeholder={t("discover.search")} class="oxm-search" />
        <ui.Select
          label={t("discover.source")}
          value={source()}
          options={sourceOptions().length > 0 ? sourceOptions() : [{ value: "opendock", label: t("discover.source.opendock") }]}
          onChange={(value) => {
            setSource(value)
            if (value !== "opendock" && value !== "all" && !["score", "downloads", "updated"].includes(sort())) setSort("score")
            if (value !== "opendock" && value !== "all") setCategory("")
          }}
        />
        <ui.Select
          label={t("discover.compat")}
          value={generation()}
          options={[
            { value: "v2", label: t("discover.compat.v2") },
            { value: "desktop", label: t("discover.compat.desktop") },
            { value: "any", label: t("discover.compat.any") },
          ]}
          onChange={setGeneration}
        />
        <Show when={(source() === "opendock" || source() === "all") && (result()?.categories.length ?? 0) > 0}>
          <ui.Select
            label={t("discover.category")}
            value={category() || "*"}
            options={[{ value: "*", label: t("discover.category.all") }, ...(result()?.categories ?? []).map((item) => ({ value: item.id, label: `${item.label} (${item.count})` }))]}
            onChange={(value) => setCategory(value === "*" ? "" : value)}
          />
        </Show>
        <ui.Select label={t("discover.sort")} value={sort()} options={sorts()} onChange={setSort} />
      </div>
      <Show when={!error()} fallback={<div class="oxm-empty" data-tone="danger">{t("discover.failed", { error: error() })}</div>}>
        <Show when={result()} fallback={<div class="oxm-empty"><ui.Loader size="small" /></div>}>
          <Show when={result()!.items.length > 0} fallback={<div class="oxm-empty">{t("discover.empty")}</div>}>
            <For each={result()!.items}>
              {(item) => <CatalogueRow ctx={ctx} model={model} item={item} installed={props.installed(item)} locale={props.locale} />}
            </For>
          </Show>
        </Show>
      </Show>
    </ui.SettingsSection>
  )
}

function CatalogueRow(props: { ctx: Context; model: Model; item: CatalogueItem; installed: boolean; locale: string }) {
  const { ctx, model } = props
  const ui = ctx.ui
  const t = ctx.t
  const item = () => props.item
  const stats = () => {
    const parts: string[] = []
    if (item().version) parts.push(item().version!)
    if (item().downloadsMonth !== undefined) parts.push(t("stat.downloads", { count: compactNumber(item().downloadsMonth!, props.locale) }))
    if (item().stars) parts.push(t("stat.stars", { count: compactNumber(item().stars!, props.locale) }))
    if (item().categoryLabel) parts.push(item().categoryLabel)
    return parts.join(" · ")
  }
  return (
    <ui.SettingsRow
      title={
        <span class="oxm-title">
          <span class="oxm-name" title={item().name}>{item().title}</span>
          <span class="oxm-badge" data-gen={item().generation}>{t(`gen.${item().generation}`)}</span>
          <Show when={item().desktop}>
            <span class="oxm-badge">{t("desktop")}</span>
          </Show>
          <Show when={item().health !== "unknown"}>
            <span class="oxm-badge" data-health={item().health}>{t(`health.${item().health}`)}</span>
          </Show>
          <Show when={item().git}>
            <span class="oxm-badge" data-tone="info">{t("sources.kind.git")}</span>
          </Show>
        </span>
      }
      description={
        <span class="oxm-meta">
          <span class="oxm-desc">{item().description}</span>
          <span class="oxm-muted oxm-mono">
            {item().name !== item().title ? `${item().name} · ` : ""}
            {stats()}
          </span>
          <Show when={(item().sources?.length ?? 0) > 1 || onlyAdded(item())}>
            <span class="oxm-muted" data-tone={onlyAdded(item()) ? "warn" : undefined}>{t("discover.listedBy", { sources: listedBy(item()) })}</span>
          </Show>
        </span>
      }
    >
      <div class="oxm-actions">
        <Show when={props.installed}>
          <span class="oxm-badge" data-tone="success">{t("discover.installed")}</span>
        </Show>
        <ui.Button
          size="small"
          variant={props.installed ? "ghost" : "neutral"}
          onClick={() =>
            item().git
              ? openGitInstall(ctx, model, item())
              : openDetail(ctx, model, item().name, model.state()?.entries.find((entry) => entry.kind === "npm" && entry.name.toLowerCase() === item().name.toLowerCase()), item())
          }
        >
          {t("details")}
        </ui.Button>
      </div>
    </ui.SettingsRow>
  )
}
