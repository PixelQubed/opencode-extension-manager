/**
 * Package details: versions with a compatibility verdict each, links, health and the README; install or switch to
 * the selected version after an explicit confirmation every time.
 */
import { For, Show, createMemo, createSignal, onMount } from "solid-js"
import type { Context } from "@opencode/plugin/gui"
import type { CatalogueItem, InstalledEntry, PackageDetail } from "../types"
import { StateMessage } from "./browse"
import { confirmChange } from "./confirm"
import { openIntelligence } from "./intelligence"
import { compactNumber, defaultVersion, installWarnings, shortDate, verdictText } from "./format"
import type { Model } from "./model"
import { Markdown } from "./markdown"
import { flowUp } from "./rise"
import { listedBy, onlyAdded } from "./sources"

/** `item` is the catalogue row it was opened from, when there is one: it says which sources list the plugin. */
export function openDetail(ctx: Context, model: Model, name: string, entry: InstalledEntry | undefined, item?: CatalogueItem) {
  ctx.dialogs.open((dialog) => <DetailDialog ctx={ctx} model={model} name={name} entry={entry} item={item} onClose={() => dialog.close()} />)
}

function DetailDialog(props: { ctx: Context; model: Model; name: string; entry: InstalledEntry | undefined; item?: CatalogueItem; onClose: () => void }) {
  const { ctx, model } = props
  const ui = ctx.ui
  const t = ctx.t
  const locale = () => ctx.locale.locale()
  const opencode = () => model.state()?.opencodeVersion ?? ""
  const [detail, setDetail] = createSignal<PackageDetail>()
  const [failure, setFailure] = createSignal("")
  const [version, setVersion] = createSignal("")
  const [loading, setLoading] = createSignal(false)

  // The live entry, so a change made from this dialog shows at once.
  const entry = createMemo(() => {
    const initial = props.entry
    if (!initial) return model.state()?.entries.find((candidate) => candidate.kind === "npm" && candidate.name.toLowerCase() === props.name.toLowerCase())
    return model.state()?.entries.find((candidate) => candidate.key === initial.key) ?? initial
  })

  async function load(refresh = false) {
    setLoading(true)
    setFailure("")
    try {
      const next = (await model.bridge.detail({ name: props.name, refresh })) as unknown as PackageDetail
      setDetail(next)
      setFailure("")
      if (!version() || !next.versions.some((candidate) => candidate.version === version())) setVersion(defaultVersion(next, entry()?.configured ?? ""))
    } catch (cause) {
      setFailure(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setLoading(false)
    }
  }
  onMount(() => void load())

  const selected = () => detail()?.versions.find((candidate) => candidate.version === version())
  const isCurrent = () => Boolean(entry() && entry()!.configured === version())
  const options = () =>
    (detail()?.versions ?? []).map((candidate) => {
      const tags: string[] = []
      if (candidate.version === detail()!.latest) tags.push(t("detail.latest"))
      if (candidate.version === entry()?.configured) tags.push(t("detail.current"))
      if (candidate.deprecated) tags.push(t("detail.deprecated"))
      if (candidate.compatibility.verdict === "range" || candidate.compatibility.verdict === "incompatible") tags.push("⚠")
      return { value: candidate.version, label: tags.length ? `${candidate.version} — ${tags.join(", ")}` : candidate.version }
    })

  async function install() {
    const chosen = selected()
    if (!chosen) return
    const warnings = installWarnings(t, chosen, opencode())
    const listed = props.item ? listedBy(props.item) : ""
    const third = props.item ? onlyAdded(props.item) : false
    const choice = await confirmChange(ctx, {
      title: t("install.title", { name: props.name, version: chosen.version }),
      description: [
        t("install.description", { version: chosen.version }),
        ...(listed ? [t(third ? "install.listedByAdded" : "install.listedBy", { sources: listed })] : []),
        ...warnings,
      ].join("\n\n"),
      confirm: t("install.confirm"),
      danger: third || chosen.compatibility.verdict === "incompatible" || chosen.compatibility.verdict === "range",
      offerRestart: true,
    })
    if (!choice) return
    const result = await model.mutate(t("detail.install", { version: chosen.version }), (bridge) => bridge.install({ name: props.name, version: chosen.version }), false, choice.restart)
    if (result?.ok) props.onClose()
  }

  async function switchVersion() {
    const chosen = selected()
    const current = entry()
    if (!chosen || !current) return
    const to = `${current.name}@${chosen.version}`
    const warnings = installWarnings(t, chosen, opencode())
    const choice = await confirmChange(ctx, {
      title: t("switch.title", { name: current.name, version: chosen.version }),
      description: [t("switch.description", { from: current.spec, to }), t("update.description"), ...warnings].join("\n\n"),
      confirm: t("switch.confirm"),
      danger: chosen.compatibility.verdict === "incompatible" || chosen.compatibility.verdict === "range",
      offerRestart: true,
    })
    if (!choice) return
    const result = await model.mutate(t("detail.switch", { version: chosen.version }), (bridge) => bridge.setVersion({ key: current.key, spec: current.spec, version: chosen.version }), false, choice.restart)
    if (result?.ok) props.onClose()
  }

  const links = () => {
    const current = detail()
    if (!current) return []
    return [
      { label: t("detail.npm"), url: current.npm, icon: "cube" as const },
      { label: t("detail.repository"), url: current.repository, icon: "github" as const },
      { label: t("detail.homepage"), url: current.homepage, icon: "globe" as const },
      { label: t("detail.opendock"), url: current.page, icon: "extensions" as const },
    ].filter((link) => /^https?:\/\//.test(link.url))
  }

  const action = () => {
    const current = entry()
    if (!detail() || !selected()) return undefined
    if (!current) {
      return (
        <ui.Button variant="contrast" icon="download" busy={Boolean(model.busy())} disabled={Boolean(model.busy()) || !model.state()?.cli.available} onClick={() => void install()}>
          {t("detail.install", { version: version() })}
        </ui.Button>
      )
    }
    if (current.kind !== "npm") return undefined
    return (
      <ui.Button variant="contrast" busy={Boolean(model.busy())} disabled={Boolean(model.busy()) || isCurrent()} onClick={() => void switchVersion()}>
        {t("detail.switch", { version: version() })}
      </ui.Button>
    )
  }

  return (
    <ui.Dialog
      title={detail()?.title || props.name}
      description={detail()?.description}
      size="x-large"
      footer={
        <>
          <ui.Button variant="ghost" onClick={props.onClose}>
            {t("close")}
          </ui.Button>
          {action()}
        </>
      }
    >
      <div class="oxm-detail" ref={(element) => flowUp(element)}>
        <Show when={failure()}><StateMessage ctx={ctx} error text={failure()} action={t("retry")} run={() => void load(true)} /></Show>
        <Show when={detail()} fallback={<Show when={!failure()}><StateMessage ctx={ctx} busy text={t("loading")} /></Show>}>
          {(current) => (
            <>
              <div class="oxm-detail-head">
                <div class="oxm-detail-row">
                  <span class="oxm-mono">{current().name}</span>
                  <Show when={entry()}>
                    <span class="oxm-badge" data-tone="success">{t("detail.configuredAs", { spec: entry()!.spec })}</span>
                  </Show>
                  <Show when={current().health !== "unknown"}>
                    <span class="oxm-badge" data-health={current().health} title={current().healthReasons.join("\n") || undefined}>
                      {t(`health.${current().health}`)}
                    </span>
                  </Show>
                  <span class="oxm-spacer" />
                  <ui.Button size="small" variant="neutral" onClick={() => openIntelligence(ctx, model, { name: props.name, version: version(), key: entry()?.key })}>{t("intelligence.button")}</ui.Button>
                  <For each={links()}>
                    {(link) => (
                      <ui.Button size="small" variant="ghost" icon={link.icon} onClick={() => ctx.system.openExternal(link.url)}>
                        {link.label}
                      </ui.Button>
                    )}
                  </For>
                  <ui.Tooltip value={t("refresh")}>
                    <ui.IconButton icon="refresh" size="small" label={t("refresh")} busy={loading()} onClick={() => void load(true)} />
                  </ui.Tooltip>
                </div>
                <Show when={props.item && listedBy(props.item)}>
                  <div class="oxm-muted" data-tone={props.item && onlyAdded(props.item) ? "warn" : undefined}>
                    {t("discover.listedBy", { sources: props.item ? listedBy(props.item) : "" })}
                    {new Set((props.item?.sources ?? []).map((source) => source.version).filter(Boolean)).size > 1 ? ` · ${t("detail.versionsDiffer")}` : ""}
                  </div>
                </Show>
                <Show when={current().error}>
                  <div class="oxm-banner" data-tone="danger">{t("detail.npmFailed", { error: current().error })}</div>
                </Show>
                <Show when={entry() && entry()!.kind !== "npm"}>
                  <div class="oxm-banner">{t("detail.notNpm")}</div>
                </Show>
                <Show when={current().versions.length > 0}>
                  <div class="oxm-detail-row">
                    <span class="oxm-muted">{t("detail.version")}</span>
                    <ui.Select label={t("detail.version")} value={version()} options={options()} onChange={setVersion} placement="bottom-start" />
                    <Show when={selected()}>
                      {(chosen) => (
                        <span class="oxm-verdict" data-verdict={chosen().compatibility.verdict}>
                          {t("browse.declared", { value: verdictText(t, chosen().compatibility, model.state()?.opencodeVersion ?? "") })}
                          {chosen().compatibility.desktop ? ` · ${t("desktop")}` : ""}
                          {chosen().published ? ` · ${t("detail.published", { when: shortDate(chosen().published, locale()) })}` : ""}
                        </span>
                      )}
                    </Show>
                  </div>
                  <Show when={selected()?.deprecated}>
                    <div class="oxm-banner" data-tone="warn">{t("install.warning.deprecated", { reason: selected()!.deprecated })}</div>
                  </Show>
                </Show>
                <div class="oxm-detail-row oxm-muted">
                  <Show when={props.item?.stars !== undefined}><span>{t("stat.stars", { count: compactNumber(props.item!.stars!, locale()) })}</span></Show>
                  <Show when={props.item?.downloadsMonth !== undefined}><span>{t("stat.downloads", { count: compactNumber(props.item!.downloadsMonth!, locale()) })}</span></Show>
                  <Show when={current().license}>
                    <span>{t("detail.license", { license: current().license })}</span>
                  </Show>
                  <Show when={current().maintainers.length > 0}>
                    <span>{t("detail.maintainers", { names: current().maintainers.slice(0, 5).join(", ") })}</span>
                  </Show>
                </div>
              </div>
              <div class="oxm-readme">
                <Show when={current().readme} fallback={<div class="oxm-empty">{t("detail.noReadme")}</div>}>
                  <Markdown ctx={ctx} text={current().readme} repository={current().repository} />
                  <Show when={current().readmeTruncated}>
                    <div class="oxm-muted">{t("detail.readmeTruncated")}</div>
                  </Show>
                </Show>
              </div>
            </>
          )}
        </Show>
      </div>
    </ui.Dialog>
  )
}
