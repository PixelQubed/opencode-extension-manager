/**
 * The Plugin manager settings page: installed plugins and catalogue discovery, in the layout of the native
 * Settings › Extensions page (pill tabs, a heading with its actions on the right, one bordered card of rows).
 *
 * The installed list follows the config and the server by itself (see model.ts); the header's action restarts
 * OpenCode, which main refuses while a session runs.
 *
 * The discover filters, the install confirmation and the one-at-a-time "update all" follow
 * lay-wang/opencode-plugin-market (MIT); see THIRD_PARTY_NOTICES.md.
 */
import { For, Show, createEffect, createMemo, createSignal, on, onCleanup, onMount, type JSX } from "solid-js"
import type { Context, UiMenuEntry } from "@opencode/plugin/gui"
import { sameRepository } from "../core/sources"
import type { CatalogueItem, InstalledEntry, PluginSignals, SearchInput, SearchResult, SourceStatus } from "../types"
import { CategoryStrip, EyeMenu, GridGlyph, UpdateIcon, openOnClick, releasePointer, trackPointer, PluginIcon, STATUS_FILTERS, SectionHead, Segmented, StateMessage, Tag, categoryOf, categoryTone, statusFilter, type BrowsePrefs } from "./browse"
import { confirmChange } from "./confirm"
import { openDetail } from "./detail"
import { compactNumber, fileName, isDisabled, pinTarget, relativeTime } from "./format"
import { openIntelligence } from "./intelligence"
import { createLookup } from "./lookup"
import type { Model } from "./model"
import { openOptions } from "./options"
import { openPolicy } from "./policy"
import { attachSmoothScroll } from "./smooth"
import { openExport, openImport } from "./pluginset"
import { openSelf } from "./self"
import { agoCoarse, agoCount, agoText, signalTags, type SignalId } from "./signals"
import { Windowed } from "./windowed"
import { listedBy, onlyAdded, openGitInstall, openSources } from "./sources"
import { displayName } from "./names"
import { INSTALLED_FILTERS, filterCatalogue, filterInstalled, preferredSource } from "./filters"

type Sort = NonNullable<SearchInput["sort"]>
type Layout = "list" | "grid"

export function ExtensionsPage(props: { ctx: Context; model: Model; prefs: BrowsePrefs; target?: string }) {
  const { ctx, model } = props
  const ui = ctx.ui
  const t = ctx.t
  const locale = () => ctx.locale.locale()
  const prefs = props.prefs
  const section = () => prefs.value.section

  createEffect(
    on(
      () => props.target,
      (target) => {
        if (target === "installed" || target === "discover") prefs.update((p) => void (p.section = target))
      },
    ),
  )
  let page: HTMLDivElement | undefined
  onMount(() => {
    model.follow()
    void model.refresh().then(() => model.checkUpdates(false))
    if (page) onCleanup(attachSmoothScroll(page))
  })

  async function confirmRestart() {
    const choice = await confirmChange(ctx, { title: t("restart.title"), description: t("restart.description"), confirm: t("restart.confirm"), offerServer: true })
    if (choice) await model.restart(false, "requested", choice.server)
  }

  const entries = () => model.state()?.entries ?? []
  const [discoverSeen, setDiscoverSeen] = createSignal(section() === "discover")
  createEffect(() => {
    if (section() === "discover") setDiscoverSeen(true)
  })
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
      <div class="oxm-page" ref={page}>
        <Banners ctx={ctx} model={model} />
        <div class="oxm-tabs">
          <Segmented
            ctx={ctx}
            role="tablist"
            label={t("browse.section")}
            value={section()}
            change={(value) => prefs.update((p) => void (p.section = value))}
            items={[
              { value: "installed", label: t("installed.title"), count: model.state() ? entries().length : undefined },
              { value: "discover", label: t("discover.title") },
            ]}
          />
          <Segmented
            ctx={ctx}
            label={t("browse.layout")}
            value={prefs.value.layout}
            change={(value) => prefs.update((p) => void (p.layout = value))}
            items={[
              { value: "list", label: t("browse.list"), icon: "bullet-list", iconOnly: true },
              { value: "grid", label: t("browse.grid"), glyph: <GridGlyph />, iconOnly: true },
            ]}
          />
        </div>
        {/* Both tabs stay in the page once opened, hidden when not shown: switching redraws nothing, and Discover keeps its loaded list. */}
        <div class="oxm-pane" hidden={section() !== "installed"}>
          <Installed ctx={ctx} model={model} prefs={prefs} locale={locale()} />
        </div>
        <Show when={discoverSeen()}>
          <div class="oxm-pane" hidden={section() !== "discover"}>
            <Discover ctx={ctx} model={model} prefs={prefs} installed={isInstalled} />
          </div>
        </Show>
      </div>
    </ui.SettingsLayout>
  )
}

function Banners(props: { ctx: Context; model: Model }) {
  const t = props.ctx.t
  const ui = props.ctx.ui
  const state = () => props.model.state()
  const stale = () => state()?.entries.filter((entry) => entry.restartReason === "stale") ?? []
  const terminal = () => state()?.entries.filter((entry) => entry.restartReason === "terminal") ?? []
  const settings = () => state()?.entries.filter((entry) => entry.restartReason === "settings") ?? []
  async function restartForSettings() {
    // The server switch stays off until the owner turns it on, as for every restart; the banner says it is needed.
    const choice = await confirmChange(props.ctx, { title: t("restart.title"), description: t("restart.description"), confirm: t("restart.confirm"), offerServer: true })
    if (choice) await props.model.restart(true, "plugin settings", choice.server)
  }
  const [hideTerminal, setHideTerminal] = createSignal("")
  const terminalKey = () => terminal().map((entry) => entry.key).join("|")
  return (
    <>
      <For each={state()?.files.filter((file) => file.parseError) ?? []}>
        {(file) => <div class="oxm-banner" data-tone="danger" role="alert">{t("banner.parse", { file: file.path, error: file.parseError })}</div>}
      </For>
      <Show when={state() && !state()!.runtime.available}>
        <div class="oxm-banner" data-tone="warn">{t("banner.runtime", { error: state()!.runtime.error })}</div>
      </Show>
      <Show when={state() && !state()!.cli.available}>
        <div class="oxm-banner" data-tone="warn">{t("banner.cli")}</div>
      </Show>
      <Show when={state()?.restart.state === "waiting"}>
        <div class="oxm-banner oxm-banner-row" data-tone="info">
          <span>{props.ctx.plural("restart.waiting", state()!.restart.running)}</span>
          <ui.Button size="small" variant="ghost" onClick={() => void props.model.cancelRestart()}>
            {t("restart.cancel")}
          </ui.Button>
        </div>
      </Show>
      <Show when={state()?.restart.state === "relaunching"}>
        <div class="oxm-banner" data-tone="info">{t("restart.relaunching")}</div>
      </Show>
      <Show when={state()?.restart.state === "failed"}>
        <div class="oxm-banner" data-tone="danger" role="alert">{state()!.restart.error}</div>
      </Show>
      <Show when={stale().length > 0 && state()?.restart.state !== "waiting"}>
        <div class="oxm-banner oxm-banner-row" data-tone="info">
          <span>{t("restart.stale", { list: stale().map((entry) => `${entry.name} ${entry.runtimeVersion} → ${entry.installedVersion}`).join(", ") })}</span>
          <ui.Button size="small" variant="neutral" onClick={() => void props.model.restart(true, "stale plugin")}>
            {t("restart.whenIdle")}
          </ui.Button>
        </div>
      </Show>
      <Show when={settings().length > 0 && state()?.restart.state !== "waiting"}>
        <div class="oxm-banner oxm-banner-row" data-tone="info">
          <span>{t("restart.settings", { list: settings().map((entry) => entry.name).join(", ") })}</span>
          <ui.Button size="small" variant="neutral" onClick={() => void restartForSettings()}>
            {t("restart.whenIdle")}
          </ui.Button>
        </div>
      </Show>
      <Show when={terminal().length > 0 && hideTerminal() !== terminalKey()}>
        <div class="oxm-banner oxm-banner-row">
          <span>{t("restart.terminal", { list: terminal().map((entry) => entry.name).join(", ") })}</span>
          <ui.IconButton icon="close-small" size="small" label={t("dismiss")} onClick={() => setHideTerminal(terminalKey())} />
        </div>
      </Show>
    </>
  )
}

function Installed(props: { ctx: Context; model: Model; prefs: BrowsePrefs; locale: string }) {
  const { ctx, model, prefs } = props
  const ui = ctx.ui
  const t = ctx.t
  const [query, setQuery] = createSignal("")
  const entries = () => model.state()?.entries ?? []
  const status = () => statusFilter(prefs.value.status)
  const visible = () => filterInstalled(entries(), query(), status(), prefs.value.installedSort, props.locale)
  const outdated = () => entries().filter((entry) => model.updates().get(entry.key)?.outdated && entry.kind === "npm")
  const counts = () => {
    const all = entries()
    return { active: all.filter((e) => e.status === "active").length, disabled: all.filter((e) => e.status === "disabled").length, failed: all.filter((e) => e.status === "failed").length }
  }

  const summary = () => {
    if (model.checking()) return t("installed.checking")
    if (model.checkError()) return t("installed.checkFailed", { error: model.checkError() })
    if (!model.checkedAt()) return ""
    const when = t("installed.checkedAt", { when: relativeTime(model.checkedAt(), Date.now(), props.locale) })
    return outdated().length === 0 ? `${when}. ${t("installed.upToDate")}` : `${when}. ${ctx.plural("installed.updatesFound", outdated().length)}`
  }

  async function updateAll() {
    const targets = outdated()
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

  const statusLabel = (value: (typeof STATUS_FILTERS)[number]) =>
    value === "all" ? t("browse.allStatuses") : `${t(`status.${value}`)} (${counts()[value]})`

  return (
    <section class="oxm-section" aria-label={t("installed.entry")}>
      <SectionHead title={model.scope() ? t("scope.withProject", { name: fileName(model.scope()) }) : t("installed.heading")} detail={summary()}>
        <Show when={outdated().length > 0}>
          <ui.Button size="small" variant="neutral" icon="arrow-down-to-line" disabled={Boolean(model.busy())} onClick={() => void updateAll()}>
            {t("installed.updateAll", { count: outdated().length })}
          </ui.Button>
        </Show>
        <ui.Button size="small" variant="ghost" busy={model.checking()} onClick={() => void model.checkUpdates(true)}>
          {t("installed.checkUpdates")}
        </ui.Button>
        <Show when={!model.scope()}>
          <ui.Menu
            label={t("set.menu")}
            items={[
              { label: t("set.export.button"), icon: "download", disabled: !model.state(), onSelect: () => openExport(ctx, model) },
              { label: t("set.import.button"), icon: "folder", onSelect: () => openImport(ctx, model) },
            ]}
          />
        </Show>
      </SectionHead>
      <div class="oxm-filters">
        <ui.TextInput type="search" label={t("browse.findInstalled")} placeholder={t("browse.findInstalled")} value={query()} onInput={setQuery} class="oxm-search" />
        <div class="oxm-filter-group">
          <ui.Select
            label={t("browse.runtime")}
            value={status()}
            options={STATUS_FILTERS.map((value) => ({ value, label: statusLabel(value) }))}
            onChange={(value) => prefs.update((p) => void (p.status = value))}
          />
          <ui.Select
            label={t("discover.sort")}
            value={prefs.value.installedSort}
            options={[
              { value: "configured", label: t("browse.configOrder") },
              { value: "name", label: t("browse.nameOrder") },
            ]}
            onChange={(value) => prefs.update((p) => void (p.installedSort = value))}
          />
          <Show when={model.projects().length > 0}>
            <ui.Select
              label={t("scope.label")}
              value={model.scope() || "*"}
              options={[{ value: "*", label: t("scope.global") }, ...model.projects().map((project) => ({ value: project.directory, label: t("scope.withProject", { name: fileName(project.directory) }) }))]}
              onChange={(value) => model.setScope(value === "*" ? "" : value)}
              placement="bottom-end"
            />
          </Show>
        </div>
      </div>
      <Show when={model.error()}>
        <StateMessage ctx={ctx} error text={model.error()} action={t("retry")} run={() => void model.refresh()} />
      </Show>
      <Show when={model.state()} fallback={<Show when={!model.error()}><StateMessage ctx={ctx} busy text={t("loading")} /></Show>}>
        <Show
          when={visible().length}
          fallback={
            <StateMessage
              ctx={ctx}
              text={t(entries().length ? "browse.noMatch" : "installed.empty")}
              action={entries().length ? t("browse.reset") : t("installed.discover")}
              run={entries().length ? () => (setQuery(""), prefs.update((p) => void (p.status = "all"))) : () => prefs.update((p) => void (p.section = "discover"))}
            />
          }
        >
          <Results layout={prefs.value.layout}>
            <For each={visible()}>{(entry) => <InstalledItem ctx={ctx} model={model} entry={entry} layout={prefs.value.layout} />}</For>
          </Results>
        </Show>
      </Show>
    </section>
  )
}

function Results(props: { layout: Layout; children: JSX.Element }) {
  return (
    <div class="oxm-results" data-layout={props.layout} role="list">
      {props.children}
    </div>
  )
}

/** The status tag: what the plugin is, with passing states named as such rather than as errors. */
function StatusTag(props: { ctx: Context; entry: InstalledEntry }) {
  const t = props.ctx.t
  const tone = () => ({ active: "success", failed: "danger", disabled: "neutral", loading: "info", missing: "neutral", unknown: "neutral" })[props.entry.status]
  const title = () =>
    props.entry.status === "failed"
      ? props.entry.error || t("status.failed.title")
      : props.entry.status === "missing" || props.entry.status === "unknown" || props.entry.status === "loading"
        ? t(`status.${props.entry.status}.title`)
        : undefined
  return (
    <Tag tone={tone()} title={title()}>
      <Show when={props.entry.status === "loading"} fallback={<span class="oxm-dot" />}>
        <props.ctx.ui.Loader size="small" />
      </Show>
      {t(`status.${props.entry.status}`)}
    </Tag>
  )
}

function InstalledItem(props: { ctx: Context; model: Model; entry: InstalledEntry; layout: Layout }) {
  const { ctx, model } = props
  const ui = ctx.ui
  const t = ctx.t
  const entry = () => props.entry
  const update = () => model.updates().get(entry().key)
  const latest = () => (update()?.outdated ? update()!.latest : "")
  const pin = () => pinTarget(entry())
  const busy = () => Boolean(model.busy())
  const label = () => (entry().kind === "local" ? fileName(entry().name.replace(/[\\/]+$/, "")) : entry().name)
  const locale = () => ctx.locale.locale()
  // The listing (description, category, downloads), publication date and safety flags come from the catalogue, asked
  // once the card is drawn; a plugin the catalogue does not know simply has none of them.
  const signals = createLookup(
    () => (entry().kind === "npm" ? entry().name : undefined),
    (name) => model.signals(name),
  )
  const category = () => categoryOf({ category: signals()?.category ?? "", categoryLabel: signals()?.categoryLabel ?? "" })
  const flags = () => signalTags(signals(), Date.now())
  const listing = () => signals()?.listing ?? undefined
  const description = () => signals()?.description ?? ""
  const shownName = () => displayName(label(), listing()?.title)
  const source = () => webUrl(signals()?.repository)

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

  const confirmRemove = () => confirmRemoveEntry(ctx, model, entry(), shownName())

  const toggle = (enabled: boolean) => void model.mutate(t("entry.enable"), (bridge) => bridge.setEnabled({ id: entry().id, enabled }))

  const menu = (): UiMenuEntry[] => {
    const items: UiMenuEntry[] = []
    items.push({ label: t("menu.options"), icon: "sliders", disabled: busy(), onSelect: () => openOptions(ctx, model, entry()) })
    if (entry().kind === "npm") {
      items.push({ label: t("menu.details"), icon: "eye", onSelect: () => openDetail(ctx, model, entry().name, entry()) })
      if (pin()) items.push({ label: t("menu.pin", { version: pin() }), icon: "pin", disabled: busy(), onSelect: () => void confirmPin() })
      if (!entry().self) items.push({ label: t("menu.policy"), icon: "settings-gear", disabled: busy(), onSelect: () => openPolicy(ctx, model, entry()) })
    }
    items.push({ label: t("intelligence.button"), icon: "checklist", onSelect: () => openIntelligence(ctx, model, { name: entry().name, key: entry().key }) })
    if (entry().kind === "npm") items.push({ label: t("menu.open"), icon: "square-arrow-top-right", onSelect: () => ctx.system.openExternal(`https://www.npmjs.com/package/${entry().name}`) })
    if (entry().kind === "npm") items.push({ label: t("menu.source"), icon: "code", disabled: !source(), onSelect: () => ctx.system.openExternal(source()) })
    if (ctx.desktop) items.push({ label: t("menu.reveal"), icon: "folder", onSelect: () => void ctx.desktop?.reveal(entry().file) })
    items.push({ type: "separator" })
    if (entry().self) items.push({ label: t("self.menu"), icon: "circle-ban-sign", onSelect: () => openSelf(ctx, model, entry()) })
    else items.push({ label: t("menu.uninstall"), icon: "trash", disabled: busy(), onSelect: () => void confirmRemove() })
    return items
  }

  const version = () => entry().runtimeVersion && entry().runtimeVersion !== "local" ? entry().runtimeVersion : entry().installedVersion || entry().configured
  const versionTitle = () => versionFacts(t, entry()).join(" · ") || undefined
  const inspect = () => (entry().kind === "npm" ? openDetail(ctx, model, entry().name, entry()) : openIntelligence(ctx, model, { name: entry().name, key: entry().key }))

  const tags = () => (
    <>
      <StatusTag ctx={ctx} entry={entry()} />
      <Show when={entry().restartReason === "settings"}>
        <Tag tone="info" title={t("tag.restart.settings")}>{t("tag.restart")}</Tag>
      </Show>
      <Show when={entry().restartReason === "stale"}>
        <Tag tone="info" title={t("tag.restart.title", { running: entry().runtimeVersion, installed: entry().installedVersion })}>{t("tag.restart")}</Tag>
      </Show>
      <Show when={version()}>
        <Tag title={versionTitle()}>
          <span class="oxm-mono">{version()}</span>
        </Tag>
      </Show>
      <Show when={entry().kind !== "npm" || entry().pin !== "bare"}>
        <Tag tone={entry().pin === "auto" ? "warn" : undefined} title={entry().spec}>{t(`pin.${entry().kind === "local" ? "local" : entry().pin}`)}</Tag>
      </Show>
      <Show when={entry().autoUpdate === "manager"}>
        <Tag tone="info">{t("entry.auto.manager")}</Tag>
      </Show>
      <Show when={entry().scope}>
        <Tag>{t("scope.project")}</Tag>
      </Show>
      <Show when={entry().self}>
        <Tag tone="accent">{t("tag.self")}</Tag>
      </Show>
      <ListingTags ctx={ctx} item={listing()} />
      <For each={flags()}>{(flag) => <Tag tone={flag.tone} title={flagTitle(t, locale(), signals(), signals()?.published, flag.id)}>{t(`tag.${flag.id}`)}</Tag>}</For>
    </>
  )

  /** Top right: the eye, which holds the more-options menu, and the on/off switch. */
  const corner = () => (
    <div class="oxm-corner">
      <EyeMenu ctx={ctx} label={t("moreFor", { name: shownName() })} items={menu()} />
      <Show
        when={!entry().self && entry().id}
        fallback={
          <Show when={!entry().self}>
            <ui.Tooltip value={t("entry.noId")}>
              <span data-oxm-stop>
                <ui.Switch checked={!isDisabled(entry())} label={t("entry.enableName", { name: label() })} hideLabel disabled onChange={() => undefined} />
              </span>
            </ui.Tooltip>
          </Show>
        }
      >
        <span data-oxm-stop>
          <ui.Switch checked={!isDisabled(entry())} label={t("entry.enableName", { name: label() })} hideLabel disabled={busy()} onChange={toggle} />
        </span>
      </Show>
    </div>
  )

  /** Bottom right: the update arrow, when there is an update. */
  const actions = () => (
    <Show when={latest() && entry().kind === "npm"}>
      <div class="oxm-actions">
        <UpdateIcon label={t("entry.updateShort", { version: latest() })} disabled={busy()} onClick={() => void confirmUpdate()} />
      </div>
    </Show>
  )

  return (
    <article
      class="oxm-item"
      role="listitem"
      data-status={entry().status}
      data-installed=""
      data-update={latest() && entry().kind === "npm" ? "" : undefined}
      data-tone={entry().status !== "failed" && category() ? categoryTone({ category: signals()?.category ?? "", categoryLabel: signals()?.categoryLabel ?? "" }) : undefined}
      data-glow={entry().status === "failed" ? "danger" : category() ? undefined : "neutral"}
      onClick={openOnClick(inspect)}
      onPointerMove={trackPointer}
      onPointerLeave={releasePointer}
    >
      <PluginIcon ctx={ctx} model={model} name={entry().kind === "npm" ? entry().name : ""} version={entry().installedVersion} size={props.layout === "grid" ? "large" : "small"} />
      <div class="oxm-item-body">
        <div class="oxm-item-head">
          <button type="button" class="oxm-item-name" title={entry().spec} onClick={inspect}>
            {shownName()}
          </button>
          <Show when={props.layout === "list"}>{tags()}</Show>
        </div>
        <Show when={description() || entry().kind === "npm"}>
          <p class="oxm-desc" data-reserve={entry().kind === "npm" ? "" : undefined}>{description()}</p>
        </Show>
        <Show when={props.layout === "grid"}>
          <div class="oxm-tags">{tags()}</div>
        </Show>
        <Show when={entry().kind === "npm"}>
          <div class="oxm-meta-line">
            <Show when={category()}>
              <span class="oxm-category" data-tone={categoryTone({ category: signals()?.category ?? "", categoryLabel: signals()?.categoryLabel ?? "" })}>{signals()?.categoryLabel}</span>
            </Show>
            <For each={stats(t, locale(), listing(), false)}>{(stat) => <span>{stat}</span>}</For>
          </div>
        </Show>
        <Show when={entry().kind === "npm"}>
          <UpdatedRow ctx={ctx} published={signals()?.published} />
        </Show>
        <Show when={entry().status === "failed" && entry().error}>
          <p class="oxm-item-error" title={entry().error}>{entry().error}</p>
        </Show>
        <Show when={props.layout === "grid" || entry().kind !== "npm"}>
          <p class="oxm-item-spec oxm-mono" title={entry().spec}>{entry().spec}</p>
        </Show>
      </div>
      {corner()}
      {actions()}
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
  const facts = [entry.configured ? t("entry.configuredVersion", { version: entry.configured }) : t("entry.unpinned")]
  if (loaded && installed && loaded !== installed) return [...facts, t("entry.loaded", { version: loaded }), t("entry.installed", { version: installed })]
  const version = loaded || installed
  if (version) facts.push(loaded ? t("entry.runs", { version }) : t("entry.installed", { version }))
  return facts
}

function Discover(props: { prefs: BrowsePrefs; ctx: Context; model: Model; installed: (item: CatalogueItem) => boolean }) {
  const { ctx, model } = props
  const ui = ctx.ui
  const t = ctx.t
  const locale = () => ctx.locale.locale()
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
    prefs.update((p) => {
      p.source = value
      if (value !== "opendock" && value !== "all") {
        p.category = ""
        if (p.sort === "stars" || p.sort === "trending") p.sort = "score"
      }
    })
  }
  const [result, setResult] = createSignal<SearchResult>()
  /** Every result loaded so far, in order: the first page, then each page the scroll asked for. */
  const [items, setItems] = createSignal<readonly CatalogueItem[]>([])
  const [error, setError] = createSignal("")
  const [searching, setSearching] = createSignal(false)
  const [loadingMore, setLoadingMore] = createSignal(false)
  const [moreError, setMoreError] = createSignal("")
  let sequence = 0
  let timer: ReturnType<typeof setTimeout> | undefined

  createEffect(
    on(query, (value) => {
      clearTimeout(timer)
      timer = setTimeout(() => setDebounced(value), 300)
    }),
  )
  onCleanup(() => clearTimeout(timer))

  const request = (refresh: boolean, offset: number): SearchInput => ({
    query: debounced(),
    source: source(),
    category: (source() === "opendock" || source() === "all") && category() ? category() : undefined,
    generation: generation() === "any" ? undefined : (generation() as "v2" | "desktop"),
    sort: sort(),
    refresh,
    offset,
  })
  const keyOf = (item: CatalogueItem) => (item.git ?? item.name).toLowerCase()
  const installedMode = () => prefs.value.discoverInstalled
  /** What is shown: every loaded result, minus or limited to the configured ones. */
  const visible = createMemo(() => filterCatalogue(items(), installedMode(), props.installed))

  async function search(refresh = false) {
    const id = ++sequence
    setError("")
    setMoreError("")
    setLoadingMore(false)
    setSearching(true)
    try {
      const next = (await model.bridge.search(request(refresh, 0))) as unknown as SearchResult
      if (id !== sequence) return
      setResult(next)
      setItems(next.items)
      setError("")
    } catch (cause) {
      if (id !== sequence) return
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      if (id === sequence) setSearching(false)
    }
  }

  /** Appends the next page. A newer search makes this one's answer irrelevant, so it is dropped. */
  async function loadMore() {
    const current = result()
    if (!current?.hasMore || searching() || loadingMore()) return
    const id = sequence
    setMoreError("")
    setLoadingMore(true)
    try {
      const next = (await model.bridge.search(request(false, items().length))) as unknown as SearchResult
      if (id !== sequence) return
      const known = new Set(items().map(keyOf))
      const fresh = next.items.filter((item) => !known.has(keyOf(item)))
      setItems([...items(), ...fresh])
      // A page with nothing new ends the list, whatever the source claims, so the scroll can never spin.
      setResult({ ...current, total: next.total, hasMore: next.hasMore && fresh.length > 0 })
    } catch (cause) {
      if (id !== sequence) return
      setMoreError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      if (id === sequence) setLoadingMore(false)
    }
  }

  /** The row after the list: loads the next page when it scrolls into view, and is a button for everyone else. */
  function MoreRow() {
    let row: HTMLDivElement | undefined
    let observer: IntersectionObserver | undefined
    onMount(() => {
      if (!row || typeof IntersectionObserver === "undefined") return
      observer = new IntersectionObserver((entries) => entries.some((entry) => entry.isIntersecting) && !moreError() && void loadMore(), { rootMargin: "600px 0px" })
      observer.observe(row)
    })
    // Looking again after each page tells whether the row is still in view, which a plain observer does not repeat.
    createEffect(
      on(
        () => [items().length, loadingMore()] as const,
        () => {
          if (!row || !observer) return
          observer.unobserve(row)
          observer.observe(row)
        },
        { defer: true },
      ),
    )
    onCleanup(() => observer?.disconnect())
    return (
      <div class="oxm-more" ref={row}>
        <Show
          when={!moreError()}
          fallback={<StateMessage ctx={ctx} error text={t("discover.moreFailed", { error: moreError() })} action={t("retry")} run={() => void loadMore()} />}
        >
          <Show
            when={loadingMore()}
            fallback={
              <ui.Button size="small" variant="ghost" onClick={() => void loadMore()}>
                {t("discover.loadMore")}
              </ui.Button>
            }
          >
            <StateMessage ctx={ctx} busy text={t("discover.loadingMore")} />
          </Show>
        </Show>
      </div>
    )
  }

  createEffect(
    on([sourcesReady, debounced, source, generation, category, sort], () => {
      if (sourcesReady() && sources().some((s) => s.enabled)) void search()
    }),
  )
  onCleanup(() => {
    sequence++
  })
  async function loadSources() {
    setSourceError("")
    try {
      sourcesChanged((await model.bridge.sources()) as unknown as SourceStatus[])
      setSourcesReady(true)
    } catch (cause) {
      setSourceError(cause instanceof Error ? cause.message : String(cause))
    }
  }
  onMount(() => void loadSources())

  function sourcesChanged(next: readonly SourceStatus[]) {
    setSources(next)
    const enabled = next.filter((item) => item.enabled)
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
    if (!current || searching() || error()) return ""
    const p = current.provenance
    const when = relativeTime(p.fetchedAt, Date.now(), locale())
    const count = visible().length
    // Where the source cannot say how many there are, or a filter hides some, the count found so far is a lower bound.
    const exact = installedMode() === "all" && !(current.hasMore && current.total <= count)
    const shown = exact ? t("discover.shown", { shown: count, total: Math.max(current.total, count) }) : current.hasMore ? t("discover.shownMore", { shown: count }) : String(count)
    if (p.fallback) return `${t("discover.fallback", { error: p.error })} · ${shown}`
    if (p.stale) return `${t("discover.stale", { when, error: p.error })} · ${shown}`
    if (p.error) return `${t("discover.partial", { error: p.error })} · ${shown}`
    return `${t("discover.from", { source: sourceLabel(p.source), when })} · ${shown}`
  }
  const warn = () => Boolean(result()?.provenance.fallback || result()?.provenance.stale || result()?.provenance.error)

  /** The search box says how many plugins it searches, while it is empty and the count is the catalogue's own. */
  const searchHint = () => {
    const current = result()
    return current && !searching() && !error() && current.total > 0 && installedMode() === "all" ? ctx.plural("discover.searchIn", current.total) : t("discover.search")
  }
  /** One menu for the three filters that rarely change; the check marks the current choice, the count says how many differ from the defaults. */
  const filterMenu = (): UiMenuEntry[] => {
    const mark = (on: boolean) => (on ? ("check-small" as const) : undefined)
    const choices = sourceOptions().length > 0 ? sourceOptions() : [{ value: "opendock", label: t("discover.source.opendock") }]
    const entries: UiMenuEntry[] = []
    if (choices.length > 1) {
      entries.push({ type: "group", label: t("discover.source"), items: choices.map((choice) => ({ label: choice.label, icon: mark(source() === choice.value), onSelect: () => chooseSource(choice.value) })) })
    }
    entries.push({
      type: "group",
      label: t("discover.compat"),
      items: (["v2", "desktop", "any"] as const).map((value) => ({ label: t(`discover.compat.${value}`), icon: mark(generation() === value), onSelect: () => prefs.update((p) => void (p.generation = value)) })),
    })
    entries.push({
      type: "group",
      label: t("discover.installedFilter"),
      items: INSTALLED_FILTERS.map((value) => ({ label: t(`discover.installedFilter.${value}`), icon: mark(installedMode() === value), onSelect: () => prefs.update((p) => void (p.discoverInstalled = value)) })),
    })
    return entries
  }
  const filtersLabel = () => {
    const changed = (generation() !== "v2" ? 1 : 0) + (installedMode() !== "all" ? 1 : 0) + (source() !== "opendock" ? 1 : 0)
    return changed > 0 ? t("discover.filters.count", { count: changed }) : t("discover.filters")
  }

  return (
    <section class="oxm-section" aria-label={t("search.entry")}>
      {/* Tells screen readers how many results are listed, each time the list grows or a filter changes it. */}
      <div class="oxm-sr" role="status" aria-live="polite">
        <Show when={result() && !searching() && !error()}>{t("discover.announce", { shown: visible().length })}</Show>
      </div>
      <Show when={warn() && !searching()}>
        <div class="oxm-banner" data-tone="warn">{provenance()}</div>
      </Show>
      <div class="oxm-toolbar">
        <ui.TextInput type="search" value={query()} onInput={setQuery} onSubmit={(value) => setDebounced(value)} label={t("discover.search")} placeholder={searchHint()} class="oxm-search" />
        <ui.Menu label={filtersLabel()} trigger="button" icon="sliders" placement="bottom-end" items={filterMenu()} />
        <ui.Select label={t("discover.sort")} value={sort()} options={sorts()} onChange={(value) => prefs.update((p) => void (p.sort = value))} placement="bottom-end" />
        <ui.Tooltip value={t("sources.button")}>
          <ui.IconButton icon="globe" size="small" label={t("sources.button")} onClick={() => openSources(ctx, model, sourcesChanged)} />
        </ui.Tooltip>
        <ui.Tooltip value={[t("discover.refresh"), provenance()].filter(Boolean).join(" · ")}>
          <ui.IconButton icon="refresh" size="small" label={t("discover.refresh")} busy={searching()} disabled={!sources().some((s) => s.enabled)} onClick={() => void search(true)} />
        </ui.Tooltip>
      </div>
      <Show when={!npmLike() && (category() || (result()?.categories.length ?? 0) > 0)}>
        <CategoryStrip
          label={t("discover.category")}
          all={t("discover.category.all")}
          value={category()}
          categories={result()?.categories ?? []}
          change={(value) => prefs.update((p) => void (p.category = value))}
        />
      </Show>
      <Show
        when={!sourceError() && !error()}
        fallback={<StateMessage ctx={ctx} error text={sourceError() || t("discover.failed", { error: error() })} action={t("retry")} run={() => (sourceError() ? void loadSources() : void search(true))} />}
      >
        <Show
          when={!sourcesReady() || sources().some((s) => s.enabled)}
          fallback={<StateMessage ctx={ctx} text={t("browse.noSources")} action={t("sources.button")} run={() => openSources(ctx, model, sourcesChanged)} />}
        >
          <Show when={result() && !searching()} fallback={<StateMessage ctx={ctx} busy text={t("discover.loading")} />}>
            <Show
              when={visible().length}
              fallback={
                // A filter can hide everything loaded so far while more is still coming: keep loading rather than say "no match".
                <Show
                  when={result()!.hasMore}
                  fallback={
                    <StateMessage
                      ctx={ctx}
                      text={t("discover.empty")}
                      action={t("browse.reset")}
                      run={() => {
                        setQuery("")
                        setDebounced("")
                        prefs.update((p) => {
                          p.category = ""
                          p.generation = "any"
                          p.discoverInstalled = "all"
                        })
                      }}
                    />
                  }
                >
                  <MoreRow />
                </Show>
              }
            >
              <Results layout={prefs.value.layout}>
                <Windowed items={visible()} layout={prefs.value.layout}>
                  {(item) => <CatalogueItemView ctx={ctx} model={model} item={item} installed={props.installed(item)} layout={prefs.value.layout} />}
                </Windowed>
              </Results>
              <Show when={result()!.hasMore}>
                <MoreRow />
              </Show>
              {/* The end of what the source will give for this search, when it says there is more than it gave. */}
              <Show when={!result()!.hasMore && result()!.total > items().length}>
                <p class="oxm-end">{t("discover.limited", { shown: items().length, total: result()!.total })}</p>
              </Show>
            </Show>
          </Show>
        </Show>
      </Show>
    </section>
  )
}

/** An address safe to open from a menu: only http(s) pages, never a script or a local path. */
function webUrl(value: string | undefined): string {
  return value && /^https?:\/\//i.test(value) ? value : ""
}

/** Removes an entry from the config after asking; the same dialog from the Installed tab and from the Discover eye. */
async function confirmRemoveEntry(ctx: Context, model: Model, entry: InstalledEntry, name: string) {
  const t = ctx.t
  const local = entry.kind === "local"
  const confirmed = await ctx.dialogs.confirm({
    title: t("remove.title", { name }),
    description: local ? t("remove.local", { file: entry.file }) : t("remove.description", { spec: entry.spec, file: entry.file }),
    confirm: t("remove.confirm"),
    danger: true,
  })
  if (confirmed) await model.mutate(t("menu.remove"), (bridge) => bridge.remove({ key: entry.key, spec: entry.spec }))
}

/** The figures under a card's tags: downloads and stars, plus the version on Discover. The same words on both tabs. */
function stats(t: Context["t"], locale: string, item: CatalogueItem | undefined, withVersion: boolean): string[] {
  const parts: string[] = []
  if (!item) return parts
  if (item.downloadsMonth !== undefined) parts.push(t("stat.downloads", { count: compactNumber(item.downloadsMonth, locale) }))
  if (item.stars) parts.push(t("stat.stars", { count: compactNumber(item.stars, locale) }))
  if (withVersion && item.version) parts.push(`v${item.version.replace(/^v/, "")}`)
  return parts
}

/**
 * "Updated 3 weeks ago" on a row of its own. The row is always there, so a card keeps its height whether or not the
 * publication date has arrived (it is fetched as the card scrolls into view); when it arrives the number counts up to
 * its value.
 */
function UpdatedRow(props: { ctx: Context; published: string | undefined }) {
  const t = props.ctx.t
  const [shown, setShown] = createSignal("")
  createEffect(() => {
    const ago = agoCount(props.published, Date.now())
    const locale = props.ctx.locale.locale()
    if (!ago) {
      setShown("")
      return
    }
    const final = agoText(ago, locale)
    const still = ago.count === 0 || (typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches)
    if (still) {
      setShown(final)
      return
    }
    const started = Date.now()
    const duration = 700
    let timer: ReturnType<typeof setTimeout> | undefined
    const tick = () => {
      const progress = Math.min(1, (Date.now() - started) / duration)
      if (progress >= 1) return setShown(final)
      const eased = 1 - (1 - progress) ** 3
      setShown(agoText({ count: Math.round(ago.count * eased), unit: ago.unit }, locale, true))
      timer = setTimeout(tick, 32)
    }
    tick()
    onCleanup(() => clearTimeout(timer))
  })
  return <div class="oxm-updated">{shown() ? t("stat.updated", { when: shown() }) : ""}</div>
}

/** The catalogue's tags for a plugin (generation, Desktop, health), shared by Discover and Installed. */
function ListingTags(props: { ctx: Context; item: CatalogueItem | undefined }) {
  const t = props.ctx.t
  const gen = () => (props.item ? generationTag(t, props.item) : undefined)
  return (
    <>
      <Show when={gen()}>{(tag) => <Tag tone={tag().tone} title={tag().title}>{tag().label}</Tag>}</Show>
      <Show when={props.item?.desktop}>
        <Tag tone="accent" title={t("tag.desktop.title")}>{t("tag.desktop")}</Tag>
      </Show>
      <Show when={props.item && props.item.health !== "unknown"}>
        <Tag tone={props.item!.health === "ok" ? "success" : props.item!.health === "warn" ? "warn" : "danger"} title={t("tag.health.title")}>
          {t(`health.${props.item!.health}`)}
        </Tag>
      </Show>
    </>
  )
}

/** What a row's safety flag says in its tooltip; the same words on both tabs. */
function flagTitle(t: Context["t"], locale: string, signals: PluginSignals | undefined, published: string | undefined, id: SignalId): string {
  if (id === "deprecated") return t("tag.deprecated.title", { reason: signals?.deprecated ?? "" })
  if (id === "scripts") return t("tag.scripts.title", { scripts: (signals?.installScripts ?? []).join(", ") })
  if (id === "archived") return t("tag.archived.title")
  return t("tag.stale.title", { when: agoCoarse(published, Date.now(), locale) })
}

/** Generation as a short tag, with where the claim comes from in its tooltip. */
function generationTag(t: Context["t"], item: CatalogueItem): { label: string; tone: string; title: string } | undefined {
  if (item.generation === "unknown") return undefined
  const fromCatalogue = (item.sources ?? [{ id: item.source }]).some((source) => source.id === "opendock")
  const evidence = t(fromCatalogue ? "tag.gen.catalogue" : "tag.gen.declared", { value: t(`gen.${item.generation}`) })
  const tone = item.generation === "v1" ? "warn" : item.generation === "both" ? "info" : "success"
  return { label: t(`gen.${item.generation}`), tone, title: evidence }
}

function CatalogueItemView(props: { ctx: Context; model: Model; item: CatalogueItem; installed: boolean; layout: Layout }) {
  const { ctx, model } = props
  const ui = ctx.ui
  const t = ctx.t
  const locale = () => ctx.locale.locale()
  const item = () => props.item
  const inspect = () =>
    item().git
      ? openGitInstall(ctx, model, item())
      : openDetail(ctx, model, item().name, model.state()?.entries.find((entry) => entry.kind === "npm" && entry.name.toLowerCase() === item().name.toLowerCase()), item())
  const shownName = () => displayName(item().name, item().title)
  const installedEntry = () => model.state()?.entries.find((entry) => entry.kind === "npm" && entry.name.toLowerCase() === item().name.toLowerCase())
  const source = () => webUrl(item().git ? item().page : signals()?.repository)
  /** The eye's menu: install (or uninstall), the details, the plugin report, the package page and the source. */
  const menu = (): UiMenuEntry[] => {
    const entry = installedEntry()
    const items: UiMenuEntry[] = []
    if (entry && !entry.self) items.push({ label: t("menu.uninstall"), icon: "trash", disabled: Boolean(model.busy()), onSelect: () => void confirmRemoveEntry(ctx, model, entry, shownName()) })
    else if (!entry) items.push({ label: t("menu.install"), icon: "download", onSelect: inspect })
    if (!item().git) items.push({ label: t("menu.details"), icon: "eye", onSelect: inspect })
    items.push({ label: t("intelligence.button"), icon: "checklist", onSelect: () => openIntelligence(ctx, model, { name: item().git ?? item().name }) })
    if (!item().git) items.push({ label: t("menu.open"), icon: "square-arrow-top-right", onSelect: () => ctx.system.openExternal(`https://www.npmjs.com/package/${item().name}`) })
    items.push({ label: t("menu.source"), icon: "code", disabled: !source(), onSelect: () => ctx.system.openExternal(source()) })
    return items
  }
  // Deprecation, install scripts, archived and upkeep: asked per row, and only once the row is drawn (the list is windowed).
  const signals = createLookup(
    () => (item().git ? undefined : item().name),
    (name) => model.signals(name),
  )
  const published = () => signals()?.published || item().published
  const flags = () => signalTags(signals(), Date.now())
  const flagText = (id: SignalId) => flagTitle(t, locale(), signals(), published(), id)
  const tags = () => (
    <>
      <ListingTags ctx={ctx} item={item()} />
      <For each={flags()}>{(flag) => <Tag tone={flag.tone} title={flagText(flag.id)}>{t(`tag.${flag.id}`)}</Tag>}</For>
      <Show when={item().git}>
        <Tag tone="info">{t("sources.kind.git")}</Tag>
      </Show>
      <Show when={props.installed}>
        <Tag tone="success">
          <props.ctx.ui.Icon name="check-small" size="small" />
          {t("discover.installed")}
        </Tag>
      </Show>
    </>
  )
  return (
    <article class="oxm-item" role="listitem" data-tone={categoryOf(item()) ? categoryTone(item()) : undefined} onClick={openOnClick(inspect)} onPointerMove={trackPointer} onPointerLeave={releasePointer}>
      <PluginIcon ctx={ctx} model={model} name={item().git ? "" : item().name} category={categoryOf(item())} size={props.layout === "grid" ? "large" : "small"} />
      <div class="oxm-item-body">
        <div class="oxm-item-head">
          <button type="button" class="oxm-item-name" title={item().name} onClick={inspect}>
            {shownName()}
          </button>
          <Show when={props.layout === "list"}>{tags()}</Show>
        </div>
        <Show when={item().description}>
          <p class="oxm-desc">{item().description}</p>
        </Show>
        <Show when={props.layout === "grid"}>
          <div class="oxm-tags">{tags()}</div>
        </Show>
        <div class="oxm-meta-line">
          <Show when={item().categoryLabel}>
            <span class="oxm-category" data-tone={categoryTone(item())}>{item().categoryLabel}</span>
          </Show>
          <For each={stats(t, locale(), item(), true)}>{(stat) => <span>{stat}</span>}</For>
          <Show when={item().title && item().title !== item().name && props.layout === "list"}>
            <span class="oxm-mono">{item().name}</span>
          </Show>
          <Show when={onlyAdded(item())}>
            <span data-tone="warn">{t("discover.listedBy", { sources: listedBy(item()) })}</span>
          </Show>
        </div>
        <Show when={!item().git}>
          <UpdatedRow ctx={ctx} published={published()} />
        </Show>
      </div>
      <div class="oxm-corner">
        <EyeMenu ctx={ctx} label={t("moreFor", { name: shownName() })} items={menu()} />
      </div>
    </article>
  )
}
