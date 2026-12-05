/**
 * The Extension manager settings page switches between installed plugins and catalogue discovery.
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
import { filterInstalled, preferredSource } from "./filters"
import { Choices, PluginIcon, StateMessage, categoryTone, type BrowsePrefs } from "./browse"
import { confirmChange } from "./confirm"
import { openIntelligence } from "./intelligence"
import { openDetail } from "./detail"
import { fileName, isDisabled, pinTarget, relativeTime } from "./format"
import type { Model } from "./model"
import { openOptions } from "./options"
import { openPolicy } from "./policy"
import { listedBy, onlyAdded, openGitInstall, openSources } from "./sources"

const installedStatuses = ["all", "active", "failed", "loading", "disabled", "missing", "unknown", "updates"] as const
type Sort = NonNullable<SearchInput["sort"]>

export function ExtensionsPage(props: { ctx: Context; model: Model; prefs: BrowsePrefs; target?: string }) {
  const { ctx, model } = props
  const ui = ctx.ui
  const t = ctx.t
  const locale = () => ctx.locale.locale()

  const prefs = props.prefs
  const section = () => prefs.value.section
  const [query, setQuery] = createSignal("")
  createEffect(on(() => props.target, target => {
    if (target === "installed" || target === "discover") prefs.update(p => { p.section = target })
  }))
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
  const visibleEntries = () => filterInstalled(entries(), query(), prefs.value.status, prefs.value.installedSort, locale(),
    entry => Boolean(model.updates().get(entry.key)?.outdated))
  /** Whether a catalogue item is configured: npm by name, Git by repository whatever its ref. */
  const isInstalled = (item: CatalogueItem) =>
    item.git
      ? entries().some((entry) => entry.kind === "git" && sameRepository(entry.spec, item.git!))
      : entries().some((entry) => entry.kind === "npm" && entry.name.toLowerCase() === item.name.toLowerCase())

  return (
    <ui.SettingsLayout
      title={t("title")}
      actions={
        <ui.Button size="small" variant="ghost" icon="refresh" disabled={model.state()?.restart.state === "relaunching"} onClick={() => void confirmRestart()}>
          {t("restart.button")}
        </ui.Button>
      }
    >
      <Banners ctx={ctx} model={model} />
      <div class="oxm-nav">
        <Choices ctx={ctx} label={t("browse.section")} value={section()} change={value => prefs.update(p => { p.section = value })}
          items={[{ value: "installed", label: t("installed.title") }, { value: "discover", label: t("discover.title") }]} />
        <Choices ctx={ctx} label={t("browse.layout")} value={prefs.value.layout} change={value => prefs.update(p => { p.layout = value })}
          items={[{ value: "list", label: t("browse.list"), icon: "menu" }, { value: "grid", label: t("browse.grid"), icon: "dot-grid" }]} />
      </div>
      <Show when={section() === "installed"} fallback={<Discover ctx={ctx} model={model} prefs={prefs} installed={isInstalled} locale={locale()} />}>
        <ui.SettingsSection
          title={t("installed.entry")}
          footer={<UpdateFooter ctx={ctx} model={model} outdated={outdated()} />}
        >
          <div class="oxm-toolbar">
            <ui.TextInput type="search" label={t("browse.findInstalled")} placeholder={t("browse.findInstalled")} value={query()} onInput={setQuery} class="oxm-search" />
            <ui.Select label={t("browse.runtime")} value={prefs.value.status}
              options={installedStatuses.map(value => ({ value, label: t(value === "all" ? "browse.allStatuses" : value === "updates" ? "browse.updates" : 'status.' + value) }))}
              onChange={value => prefs.update(p => { p.status = value })} />
            <ui.Select label={t("discover.sort")} value={prefs.value.installedSort}
              options={[{ value: "configured", label: t("browse.configOrder") }, { value: "name", label: t("browse.nameOrder") }]}
              onChange={value => prefs.update(p => { p.installedSort = value })} />
            <Show when={model.projects().length > 0}>
              <ui.Select
                label={t("scope.label")}
                value={model.scope() || "*"}
                options={[{ value: "*", label: t("scope.global") }, ...model.projects().map((project) => ({ value: project.directory, label: t("scope.withProject", { name: fileName(project.directory) }) }))]}
                onChange={(value) => model.setScope(value === "*" ? "" : value)}
                placement="bottom-start"
              />
            </Show>
          </div>
          <Show when={model.error()}><StateMessage ctx={ctx} error text={model.error()} action={t("retry")} run={() => void model.refresh()} /></Show>
          <Show when={model.state()} fallback={<Show when={!model.error()}><StateMessage ctx={ctx} busy text={t("loading")} /></Show>}>
            <Show when={visibleEntries().length} fallback={<StateMessage ctx={ctx} text={t(entries().length ? "discover.empty" : "installed.empty")}
              action={t("browse.reset")} run={entries().length ? () => { setQuery(""); prefs.update(p => { p.status = "all" }) } : undefined} />}>
              <div class="oxm-results" data-layout={prefs.value.layout}>
                <For each={visibleEntries()}>{entry => <InstalledRow ctx={ctx} model={model} entry={entry} />}</For>
              </div>
            </Show>
          </Show>
        </ui.SettingsSection>
      </Show>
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

  const configuredVersion = () => entry().configured || (entry().kind === "npm" ? entry().spec.slice(entry().name.length + 1) : "")
  const inspect = () => entry().kind === "npm" ? openDetail(ctx, model, entry().name, entry()) :
    openIntelligence(ctx, model, { name: entry().name, key: entry().key })
  return (
    <article class="oxm-item">
      <PluginIcon ctx={ctx} name={label()} />
      <div class="oxm-item-body">
        <button type="button" class="oxm-item-name" title={entry().spec} onClick={inspect}>{label()}</button>
        <div class="oxm-facts">
          <StatusPill ctx={ctx} entry={entry()} />
          <span>{t(`pin.${entry().pin}`)} {configuredVersion()}</span>
          <For each={versionFacts(t, entry())}>{fact => <span>{fact}</span>}</For>
          <Show when={entry().autoUpdate !== "off"}><span>{t(`entry.auto.${entry().autoUpdate}`)}</span></Show>
        </div>
      </div>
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
    </article>
  )
}

/**
 * Which versions are configured, on disk and loaded, saying only what differs: one version when all agree.
 * The configured version is the spec itself, shown first.
 */
function versionFacts(t: Context["t"], entry: InstalledEntry): string[] {
  if (entry.kind !== "npm") return entry.installedVersion ? [t("entry.installed", { version: entry.installedVersion })] : []
  const loaded = entry.runtimeVersion
  const installed = entry.installedVersion
  if (loaded && installed && loaded !== installed) return [t("entry.loaded", { version: loaded }), t("entry.installed", { version: installed })]
  const version = loaded || installed
  if (!version || version === entry.configured) return []
  return [loaded ? t("entry.runs", { version }) : t("entry.installed", { version })]
}

function Discover(props: { prefs: BrowsePrefs; ctx: Context; model: Model; installed: (item: CatalogueItem) => boolean; locale: string }) {
  const { ctx, model } = props
  const ui = ctx.ui
  const t = ctx.t
  const [query, setQuery] = createSignal("")
  const [debounced, setDebounced] = createSignal("")
  const prefs = props.prefs
  const source = () => prefs.value.source
  const category = () => prefs.value.category
  const generation = () => prefs.value.generation
  const sort = () => prefs.value.sort
  const [sources, setSources] = createSignal<readonly SourceStatus[]>([])
  const [sourcesReady, setSourcesReady] = createSignal(false)
  const [sourceError, setSourceError] = createSignal("")
  function chooseSource(value: string) {
    prefs.update(p => {
      p.source = value
      if (value !== "opendock" && value !== "all") {
        p.category = ""
        if (p.sort === "stars" || p.sort === "trending") p.sort = "score"
      }
    })
  }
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
    setError("")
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

  createEffect(on([sourcesReady, debounced, source, generation, category, sort], () => {
    if (sourcesReady() && sources().some(s => s.enabled)) void search()
  }))
  onCleanup(() => { sequence++ })
  async function loadSources() {
    setSourceError("")
    try {
      sourcesChanged(await model.bridge.sources() as unknown as SourceStatus[])
      setSourcesReady(true)
    } catch (cause) {
      setSourceError(cause instanceof Error ? cause.message : String(cause))
    }
  }
  onMount(() => void loadSources())

  function sourcesChanged(next: readonly SourceStatus[]) {
    setSources(next)
    const enabled = next.filter(item => item.enabled)
    if (enabled.length === 0) {
      sequence++
      setResult(undefined)
      setSearching(false)
    } else {
      const current = preferredSource(source(), enabled)
      if (current !== source()) chooseSource(current)
      else if (sourcesReady()) void search()
    }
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
    <ui.SettingsSection title={t("search.entry")}>
      <div class="oxm-toolbar">
        <ui.TextInput type="search" value={query()} onInput={setQuery} onSubmit={(value) => setDebounced(value)} label={t("discover.search")} placeholder={t("discover.search")} class="oxm-search" />
        <ui.Select
          label={t("discover.source")}
          value={source()}
          options={sourceOptions().length > 0 ? sourceOptions() : [{ value: "opendock", label: t("discover.source.opendock") }]}
          onChange={chooseSource}
        />
        <ui.Select
          label={t("discover.compat")}
          value={generation()}
          options={[
            { value: "v2", label: t("discover.compat.v2") },
            { value: "desktop", label: t("discover.compat.desktop") },
            { value: "any", label: t("discover.compat.any") },
          ]}
          onChange={value => prefs.update(p => { p.generation = value })}
        />
        <Show when={!npmLike() && (category() || (result()?.categories.length ?? 0) > 0)}>
          <ui.Select
            label={t("discover.category")}
            value={category() || "*"}
            options={[{ value: "*", label: t("discover.category.all") }, ...(result()?.categories ?? []).map((item) => ({ value: item.id, label: `${item.label} (${item.count})` }))]}
            onChange={value => prefs.update(p => { p.category = value === "*" ? "" : value })}
          />
        </Show>
        <ui.Select label={t("discover.sort")} value={sort()} options={sorts()} onChange={value => prefs.update(p => { p.sort = value })} />
      </div>
      <div class="oxm-catalogue-info">
        <span class="oxm-muted" data-tone={result()?.provenance.fallback || result()?.provenance.stale || result()?.provenance.error ? "warn" : undefined}>
          <Show when={result() && !searching() && !error()}>
            {provenance()}
            {" · "}
            {t("discover.shown", { shown: result()!.items.length, total: result()!.total })}
          </Show>
        </span>
        <div class="oxm-actions">
          <ui.Button size="small" variant="ghost" icon="globe" onClick={() => openSources(ctx, model, sourcesChanged)}>
            {t("sources.button")}
          </ui.Button>
          <ui.Button size="small" variant="ghost" busy={searching()} disabled={!sources().some(s => s.enabled)} onClick={() => void search(true)}>
            {t("refresh")}
          </ui.Button>
        </div>
      </div>
      <Show when={!sourceError() && !error()} fallback={<StateMessage ctx={ctx} error text={sourceError() || t("discover.failed", { error: error() })} action={t("retry")} run={() => sourceError() ? void loadSources() : void search(true)} />}>
        <Show when={!sourcesReady() || sources().some(s => s.enabled)} fallback={<StateMessage ctx={ctx} text={t("browse.noSources")} action={t("sources.button")} run={() => openSources(ctx, model, sourcesChanged)} />}>
          <Show when={result() && !searching()} fallback={<StateMessage ctx={ctx} busy text={t("loading")} />}>
            <Show when={result()!.items.length} fallback={<StateMessage ctx={ctx} text={t("discover.empty")} action={t("browse.reset")} run={() => {
              setQuery(""); setDebounced(""); prefs.update(p => { p.category = ""; p.generation = "any" })
            }} />}>
              <div class="oxm-results" data-layout={prefs.value.layout}>
                <For each={result()!.items}>{item => <CatalogueRow ctx={ctx} model={model} item={item} installed={props.installed(item)} />}</For>
              </div>
            </Show>
          </Show>
        </Show>
      </Show>
    </ui.SettingsSection>
  )
}

function CatalogueRow(props: { ctx: Context; model: Model; item: CatalogueItem; installed: boolean }) {
  const { ctx, model } = props
  const t = ctx.t
  const item = () => props.item
  const inspect = () => item().git ? openGitInstall(ctx, model, item()) :
    openDetail(ctx, model, item().name, model.state()?.entries.find(entry => entry.kind === "npm" && entry.name.toLowerCase() === item().name.toLowerCase()), item())
  return <article class="oxm-item">
    <PluginIcon ctx={ctx} name={item().name} />
    <div class="oxm-item-body">
      <button type="button" class="oxm-item-name" title={item().name} onClick={inspect}>{item().title || item().name}</button>
      <Show when={item().description}><p class="oxm-desc">{item().description}</p></Show>
      <div class="oxm-facts">
        <Show when={item().version}><span>{item().version}</span></Show>
        <Show when={item().categoryLabel}><span data-category={categoryTone(item())}>{item().categoryLabel}</span></Show>
        <span data-warning={item().generation === "v1"}>{t("browse.declared", { value: t("gen." + item().generation) })}</span>
        <Show when={props.installed}><span>{t("discover.installed")}</span></Show>
        <Show when={onlyAdded(item())}><span>{t("discover.listedBy", { sources: listedBy(item()) })}</span></Show>
      </div>
    </div>
  </article>
}
