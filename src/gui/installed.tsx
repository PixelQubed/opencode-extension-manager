/** The Installed tab: the plugins in the config, with their status, update and menu actions. */
import { For, Show, createSignal } from "solid-js"
import type { Context, UiMenuEntry } from "@opencode/plugin/gui"
import type { InstalledEntry } from "../types"
import { EyeMenu, UpdateIcon, openOnClick, releasePointer, trackPointer, PluginIcon, STATUS_FILTERS, SectionHead, StateMessage, Tag, categoryOf, categoryTone, statusFilter, type BrowsePrefs } from "./browse"
import { confirmChange } from "./confirm"
import { openDetail } from "./detail"
import { fileName, isDisabled, pinTarget, relativeTime } from "./format"
import { openIntelligence } from "./intelligence"
import { createLookup } from "./lookup"
import type { Model } from "./model"
import { openOptions } from "./options"
import { openPolicy } from "./policy"
import { openExport, openImport } from "./pluginset"
import { openSelf } from "./self"
import { signalTags } from "./signals"
import { ListingTags, UpdatedRow, flagTitle, stats, webUrl } from "./card"
import { displayName } from "./names"
import { filterInstalled } from "./filters"
import { Results, markOrigin, confirmRemoveEntry, type Layout } from "./list"

export function Installed(props: { ctx: Context; model: Model; prefs: BrowsePrefs; locale: string }) {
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
      onPointerDown={markOrigin} onFocusIn={markOrigin} onPointerMove={trackPointer}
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
            <Show when={props.layout === "list" && entry().kind === "npm" && shownName() !== entry().name}>
              <span class="oxm-mono" title={entry().spec}>{entry().name}</span>
            </Show>
          </div>
        </Show>
        <Show when={entry().kind === "npm"}>
          <UpdatedRow ctx={ctx} published={signals()?.published} />
        </Show>
        <Show when={entry().status === "failed" && entry().error}>
          <p class="oxm-item-error" title={entry().error}>{entry().error}</p>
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
