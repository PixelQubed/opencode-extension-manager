/**
 * Turning the manager itself off, or removing it. Three separate choices, each naming what stops working and the
 * exact way back, because once the manager is gone it cannot help the owner restore it:
 *
 * - Desktop page only: the host's own switch in Settings › Extensions › Plugins. The manager cannot flip that
 *   switch (there is no API for it); it opens the tab, and the same switch turns the page back on.
 * - Whole plugin: a `-extension-manager` rule in the global config. It hides the manager everywhere at once,
 *   including the host's Plugins list, so the way back is removing that line from the file.
 * - Uninstall: the entry is removed. The way back is `opencode plugin add` with the same spec, or, for a local
 *   directory (which `opencode plugin add` refuses), adding the same line back to the config.
 *
 * Every path was exercised in an isolated profile; all three apply live, without a restart.
 */
import { For, Show, createSignal } from "solid-js"
import type { Context } from "@opencode/plugin/gui"
import type { InstalledEntry } from "../types"
import { confirmChange } from "./confirm"
import type { Model } from "./model"

export const SELF_ID = "extension-manager"
/** The host's Settings tab that lists plugins with their Desktop switches. */
const EXTENSIONS_TAB = "extensions"

/** The command that installs the manager again from the spec it was installed with. */
export const reinstallCommand = (spec: string) => `opencode plugin add ${/\s/.test(spec) ? JSON.stringify(spec) : spec}`
/** The exact config line that turns the whole plugin off, as written in the plugins list. */
export const disableLine = `"-${SELF_ID}"`

export function openSelf(ctx: Context, model: Model, entry: InstalledEntry) {
  ctx.dialogs.open((dialog) => <SelfDialog ctx={ctx} model={model} entry={entry} onClose={() => dialog.close()} />)
}

function SelfDialog(props: { ctx: Context; model: Model; entry: InstalledEntry; onClose: () => void }) {
  const { ctx, model, entry } = props
  const ui = ctx.ui
  const t = ctx.t
  const [copied, setCopied] = createSignal("")
  // `opencode plugin add` takes registry and Git specs only; a local directory goes back into the config by hand.
  const local = entry.kind === "local"
  const command = local ? JSON.stringify(entry.spec) : reinstallCommand(entry.spec)
  const busy = () => Boolean(model.busy())

  async function copy(text: string) {
    await ctx.system.copy(text)
    setCopied(text)
    setTimeout(() => setCopied(""), 2000)
  }

  function openNative() {
    props.onClose()
    ctx.layout.settings(EXTENSIONS_TAB)
  }

  async function disable() {
    const choice = await confirmChange(ctx, {
      title: t("self.disable.confirmTitle"),
      description: [t("self.disable.confirm", { file: entry.file, line: disableLine })].join("\n\n"),
      confirm: t("self.disable.button"),
      danger: true,
    })
    if (!choice) return
    props.onClose()
    // The page unloads as soon as the rule applies, so the reply may never arrive; nothing waits on it.
    void model.mutate(t("self.disable.button"), (bridge) => bridge.setEnabled({ id: SELF_ID, enabled: false, self: true }))
  }

  async function uninstall() {
    const choice = await confirmChange(ctx, {
      title: t("self.remove.confirmTitle"),
      description: t(local ? "self.remove.confirmLocal" : "self.remove.confirm", { spec: entry.spec, command, file: entry.file }),
      confirm: t("self.remove.button"),
      danger: true,
    })
    if (!choice) return
    props.onClose()
    void model.mutate(t("self.remove.button"), (bridge) => bridge.remove({ key: entry.key, spec: entry.spec, self: true }))
  }

  const Copy = (p: { text: string }) => (
    <div class="oxm-copy">
      <code class="oxm-mono">{p.text}</code>
      <ui.Button size="small" variant="ghost" icon={copied() === p.text ? "check-small" : "copy"} onClick={() => void copy(p.text)}>
        {copied() === p.text ? t("self.copied") : t("self.copy")}
      </ui.Button>
    </div>
  )

  const Option = (p: { title: string; stops: string[]; keeps: string; back: string; extra?: import("solid-js").JSX.Element; action: import("solid-js").JSX.Element }) => (
    <section class="oxm-self-option">
      <h4>{p.title}</h4>
      <dl>
        <dt>{t("self.stops")}</dt>
        <dd>
          <ul>
            <For each={p.stops}>{(line) => <li>{line}</li>}</For>
          </ul>
        </dd>
        <dt>{t("self.keeps")}</dt>
        <dd>{p.keeps}</dd>
        <dt>{t("self.back")}</dt>
        <dd>
          {p.back}
          <Show when={p.extra}>{p.extra}</Show>
        </dd>
      </dl>
      <div class="oxm-self-action">{p.action}</div>
    </section>
  )

  return (
    <ui.Dialog
      title={t("self.title")}
      description={t("self.description")}
      size="x-large"
      footer={
        <ui.Button variant="ghost" onClick={props.onClose}>
          {t("close")}
        </ui.Button>
      }
    >
      <div class="oxm-self">
        <Option
          title={t("self.ui.title")}
          stops={[t("self.ui.stops.page"), t("self.ui.stops.background")]}
          keeps={t("self.ui.keeps")}
          back={t("self.ui.back")}
          action={
            <ui.Button variant="neutral" icon="settings-gear" onClick={openNative}>
              {t("self.ui.button")}
            </ui.Button>
          }
        />
        <Option
          title={t("self.disable.title")}
          stops={[t("self.ui.stops.page"), t("self.ui.stops.background"), t("self.disable.stops.list")]}
          keeps={t("self.disable.keeps")}
          back={t("self.disable.back", { file: entry.file })}
          extra={<Copy text={disableLine} />}
          action={
            <ui.Button variant="danger" disabled={busy() || entry.scope !== ""} onClick={() => void disable()}>
              {t("self.disable.button")}
            </ui.Button>
          }
        />
        <Option
          title={t("self.remove.title")}
          stops={[t("self.remove.stops.all"), t("self.remove.stops.options")]}
          keeps={t("self.remove.keeps")}
          back={local ? t("self.remove.backLocal", { file: entry.file }) : t("self.remove.back")}
          extra={<Copy text={command} />}
          action={
            <ui.Button variant="danger" disabled={busy() || (!local && !model.state()?.cli.available)} onClick={() => void uninstall()}>
              {t("self.remove.button")}
            </ui.Button>
          }
        />
      </div>
    </ui.Dialog>
  )
}
