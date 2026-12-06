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
import { For, Show, createEffect, createSignal, on, onCleanup, onMount } from "solid-js"
import type { Context } from "@opencode/plugin/gui"
import { sameRepository } from "../core/sources"
import type { CatalogueItem } from "../types"
import { GridGlyph, Segmented, type BrowsePrefs } from "./browse"
import { confirmChange } from "./confirm"
import type { Model } from "./model"
import { attachSmoothScroll } from "./smooth"
import { Installed } from "./installed"
import { Discover } from "./discover"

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
      {/* data-wide-mode: this page lays out responsively, so a layout enhancer such as Wide Mode may widen it. Inert without one. */}
      <div class="oxm-page" ref={page} data-wide-mode>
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
