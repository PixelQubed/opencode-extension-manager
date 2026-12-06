/** The Discover tab: catalogue search, filters, the cards and their install flow. */
import { For, Show, createEffect, createMemo, createSignal, on, onCleanup, onMount } from "solid-js"
import type { Context, UiMenuEntry } from "@opencode/plugin/gui"
import type { CatalogueItem, SearchInput, SearchResult, SourceStatus } from "../types"
import { CategoryStrip, EyeMenu, openOnClick, releasePointer, trackPointer, PluginIcon, StateMessage, Tag, categoryOf, categoryTone, type BrowsePrefs } from "./browse"
import { openDetail } from "./detail"
import { relativeTime } from "./format"
import { openIntelligence } from "./intelligence"
import { createLookup } from "./lookup"
import type { Model } from "./model"
import { signalTags, type SignalId } from "./signals"
import { ListingTags, UpdatedRow, flagTitle, stats, webUrl } from "./card"
import { Windowed } from "./windowed"
import { listedBy, onlyAdded, openGitInstall, openSources } from "./sources"
import { displayName } from "./names"
import { INSTALLED_FILTERS, filterCatalogue, preferredSource } from "./filters"
import { Results, markOrigin, confirmRemoveEntry, type Layout } from "./list"

type Sort = NonNullable<SearchInput["sort"]>

export function Discover(props: { prefs: BrowsePrefs; ctx: Context; model: Model; installed: (item: CatalogueItem) => boolean }) {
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

function CatalogueItemView(props: { ctx: Context; model: Model; item: CatalogueItem; installed: boolean; layout: Layout }) {
  const { ctx, model } = props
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
    <article class="oxm-item" role="listitem" data-tone={categoryOf(item()) ? categoryTone(item()) : undefined} onClick={openOnClick(inspect)} onPointerDown={markOrigin} onFocusIn={markOrigin} onPointerMove={trackPointer} onPointerLeave={releasePointer}>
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
          <Show when={props.layout === "list" && !item().git && shownName() !== item().name}>
            <span class="oxm-mono" title={item().name}>{item().name}</span>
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
