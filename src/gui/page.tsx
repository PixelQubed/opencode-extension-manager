/**
 * The Extensions settings page: installed plugins with their runtime status, then the catalogue.
 *
 * The discover filters, the install confirmation and the one-at-a-time "update all" follow
 * lay-wang/opencode-plugin-market (MIT); see THIRD_PARTY_NOTICES.md.
 */
import { For, Show, createEffect, createSignal, on, onCleanup, onMount } from "solid-js"
import type { Context, UiMenuEntry } from "@opencode/plugin/gui"
import type { CatalogueItem, InstalledEntry, SearchInput, SearchResult } from "../types"
import { openDetail } from "./detail"
import { compactNumber, fileName, isDisabled, pinTarget, relativeTime } from "./format"
import type { Model } from "./model"

type Generation = "v2" | "desktop" | "any"
type Sort = NonNullable<SearchInput["sort"]>

export function ExtensionsPage(props: { ctx: Context; model: Model }) {
  const { ctx, model } = props
  const ui = ctx.ui
  const t = ctx.t
  const locale = () => ctx.locale.locale()

  onMount(() => {
    void model.refresh().then(() => model.checkUpdates(false))
  })

  const entries = () => model.state()?.entries ?? []
  const outdated = () => entries().filter((entry) => model.updates().get(entry.key)?.outdated && entry.kind === "npm")
  const installedNames = () => new Set(entries().filter((entry) => entry.kind === "npm").map((entry) => entry.name.toLowerCase()))

  return (
    <ui.SettingsLayout
      title={t("title")}
      description={t("description")}
      actions={
        <ui.Tooltip value={t("refresh")}>
          <ui.IconButton icon="refresh" label={t("refresh")} busy={model.loading()} onClick={() => void model.refresh()} />
        </ui.Tooltip>
      }
    >
      <Banners ctx={ctx} model={model} />
      <ui.SettingsSection
        title={t("installed.title")}
        footer={<UpdateFooter ctx={ctx} model={model} outdated={outdated()} />}
      >
        <Show when={model.state()} fallback={<div class="oxm-empty">{model.error() || t("loading")}</div>}>
          <Show when={entries().length > 0} fallback={<div class="oxm-empty">{t("installed.empty")}</div>}>
            <For each={entries()}>{(entry) => <InstalledRow ctx={ctx} model={model} entry={entry} />}</For>
          </Show>
        </Show>
      </ui.SettingsSection>
      <Discover ctx={ctx} model={model} installed={installedNames()} locale={locale()} />
    </ui.SettingsLayout>
  )
}

function Banners(props: { ctx: Context; model: Model }) {
  const t = props.ctx.t
  const state = () => props.model.state()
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
    const confirmed = await ctx.dialogs.confirm({
      title: t("updateAll.title", { count: targets.length }),
      description: t("updateAll.description", { list: targets.map((target) => `${target.entry.name} → ${target.latest}`).join(", ") }),
      confirm: t("update.confirm"),
    })
    if (!confirmed) return
    // One at a time, in the order shown; each reports its own outcome.
    for (const target of targets) {
      const current = model.state()?.entries.find((entry) => entry.key === target.entry.key && entry.spec === target.entry.spec)
      if (!current) continue
      await model.mutate(t("entry.update", { version: target.latest }), (bridge) => bridge.update({ key: current.key, spec: current.spec, version: target.latest }))
    }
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
  return (
    <span class="oxm-pill" data-status={props.entry.status} title={props.entry.error || undefined}>
      <span class="oxm-dot" />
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
    const confirmed = await ctx.dialogs.confirm({
      title: t("update.title", { name: entry().name, version }),
      description: [t("update.description"), entry().pin === "exact" ? t("update.pinned", { version }) : ""].filter(Boolean).join(" "),
      confirm: t("update.confirm"),
    })
    if (!confirmed) return
    await model.mutate(t("entry.update", { version }), (bridge) => bridge.update({ key: entry().key, spec: entry().spec, version }))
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
      items.push({ label: t("menu.open"), icon: "square-arrow-top-right", onSelect: () => ctx.system.openExternal(`https://www.npmjs.com/package/${entry().name}`) })
    }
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
    if (entry().runtimeVersion && entry().runtimeVersion !== "local" && entry().runtimeVersion !== entry().configured) parts.push(t("entry.runs", { version: entry().runtimeVersion }))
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

function Discover(props: { ctx: Context; model: Model; installed: ReadonlySet<string>; locale: string }) {
  const { ctx, model } = props
  const ui = ctx.ui
  const t = ctx.t
  const [query, setQuery] = createSignal("")
  const [debounced, setDebounced] = createSignal("")
  const [source, setSource] = createSignal<"opendock" | "npm">("opendock")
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
        category: source() === "opendock" && category() ? category() : undefined,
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

  const sorts = (): { value: Sort; label: string }[] =>
    (source() === "npm" ? (["score", "downloads", "updated"] as const) : (["score", "downloads", "stars", "trending", "updated"] as const)).map((value) => ({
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
    return t("discover.from", { source: t(`discover.source.${p.source}`), when })
  }

  return (
    <ui.SettingsSection
      title={t("discover.title")}
      footer={
        <div class="oxm-footer">
          <span class="oxm-muted" data-tone={result()?.provenance.fallback || result()?.provenance.stale ? "warn" : undefined}>
            {provenance()}
            <Show when={result()}>
              {" · "}
              {t("discover.shown", { shown: result()!.items.length, total: result()!.total })}
            </Show>
          </span>
          <div class="oxm-actions">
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
          options={[
            { value: "opendock", label: t("discover.source.opendock") },
            { value: "npm", label: t("discover.source.npm") },
          ]}
          onChange={(value) => {
            setSource(value)
            if (value === "npm" && !["score", "downloads", "updated"].includes(sort())) setSort("score")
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
        <Show when={source() === "opendock" && (result()?.categories.length ?? 0) > 0}>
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
              {(item) => <CatalogueRow ctx={ctx} model={model} item={item} installed={props.installed.has(item.name.toLowerCase())} locale={props.locale} />}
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
        </span>
      }
      description={
        <span class="oxm-meta">
          <span class="oxm-desc">{item().description}</span>
          <span class="oxm-muted oxm-mono">
            {item().name !== item().title ? `${item().name} · ` : ""}
            {stats()}
          </span>
        </span>
      }
    >
      <div class="oxm-actions">
        <Show when={props.installed}>
          <span class="oxm-badge" data-tone="success">{t("discover.installed")}</span>
        </Show>
        <ui.Button size="small" variant={props.installed ? "ghost" : "neutral"} onClick={() => openDetail(ctx, model, item().name, model.state()?.entries.find((entry) => entry.kind === "npm" && entry.name.toLowerCase() === item().name.toLowerCase()))}>
          {t("details")}
        </ui.Button>
      </div>
    </ui.SettingsRow>
  )
}
