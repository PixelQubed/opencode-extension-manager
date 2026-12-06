/**
 * What a plugin card and the details dialog share: the figures, the catalogue's tags, the safety flags' wording and the
 * "Updated" row. Both show the same words in the same order.
 */
import { createEffect, createSignal, onCleanup, Show } from "solid-js"
import type { Context } from "@opencode/plugin/gui"
import type { CatalogueItem, PluginSignals } from "../types"
import { Tag } from "./browse"
import { compactNumber } from "./format"
import { agoCoarse, agoCount, agoText, type SignalId } from "./signals"

/** An address safe to open from a menu: only http(s) pages, never a script or a local path. */
export function webUrl(value: string | undefined): string {
  return value && /^https?:\/\//i.test(value) ? value : ""
}

/** The figures under a card's tags: downloads and stars, plus the version on Discover. The same words on both tabs. */
export function stats(t: Context["t"], locale: string, item: CatalogueItem | undefined, withVersion: boolean): string[] {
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
/** How long the "Updated" figure takes to count up to its value. */
const COUNT_MS = 1700

export function UpdatedRow(props: { ctx: Context; published: string | undefined }) {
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
    const duration = COUNT_MS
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
  return <div class="oxm-updated" data-part="updated">{shown() ? t("stat.updated", { when: shown() }) : ""}</div>
}

/** The catalogue's tags for a plugin (generation, Desktop, health), shared by Discover and Installed. */
export function ListingTags(props: { ctx: Context; item: CatalogueItem | undefined }) {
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
export function flagTitle(t: Context["t"], locale: string, signals: PluginSignals | undefined, published: string | undefined, id: SignalId): string {
  if (id === "deprecated") return t("tag.deprecated.title", { reason: signals?.deprecated ?? "" })
  if (id === "scripts") return t("tag.scripts.title", { scripts: (signals?.installScripts ?? []).join(", ") })
  if (id === "archived") return t("tag.archived.title")
  return t("tag.stale.title", { when: agoCoarse(published, Date.now(), locale) })
}

/** Generation as a short tag, with where the claim comes from in its tooltip. */
export function generationTag(t: Context["t"], item: CatalogueItem): { label: string; tone: string; title: string } | undefined {
  if (item.generation === "unknown") return undefined
  const fromCatalogue = (item.sources ?? [{ id: item.source }]).some((source) => source.id === "opendock")
  const evidence = t(fromCatalogue ? "tag.gen.catalogue" : "tag.gen.declared", { value: t(`gen.${item.generation}`) })
  const tone = item.generation === "v1" ? "warn" : item.generation === "both" ? "info" : "success"
  return { label: t(`gen.${item.generation}`), tone, title: evidence }
}

