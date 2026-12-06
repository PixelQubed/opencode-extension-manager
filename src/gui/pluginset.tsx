/**
 * Export and import of a plugin set (see core/plugin-set.ts). Export shows the file's text with Copy and Save.
 * Import reads a file or pasted text, shows what would be installed and what is already configured, and installs the
 * missing plugins one at a time through the ordinary install paths after one confirmation. Nothing here writes a
 * config directly, and the file's own text never reaches a command: every entry was validated while reading.
 */
import { For, Show, createMemo, createSignal } from "solid-js"
import type { Context } from "@opencode/plugin/gui"
import { MAX_SET_BYTES, buildPluginSet, parsePluginSet, planImport, serialisePluginSet, type ImportItem } from "../core/plugin-set"
import { sameRepository } from "../core/sources"
import type { InstalledEntry } from "../types"
import { confirmChange } from "./confirm"
import type { Model } from "./model"

const FILE_NAME = "opencode-plugin-set.json"

/** Shows the plugins configured now as a plugin set, to copy or save. */
export function openExport(ctx: Context, model: Model) {
  ctx.dialogs.open((dialog) => <ExportDialog ctx={ctx} model={model} onClose={() => dialog.close()} />)
}

/** Reads a plugin set and installs what this machine is missing. */
export function openImport(ctx: Context, model: Model) {
  ctx.dialogs.open((dialog) => <ImportDialog ctx={ctx} model={model} onClose={() => dialog.close()} />)
}

/** Copies text; the Clipboard API where it exists, else a selected textarea. Returns whether it worked. */
async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    const area = document.createElement("textarea")
    area.value = text
    area.style.position = "fixed"
    area.style.opacity = "0"
    document.body.appendChild(area)
    area.select()
    const ok = document.execCommand("copy")
    area.remove()
    return ok
  }
}

function saveText(text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }))
  const link = document.createElement("a")
  link.href = url
  link.download = FILE_NAME
  document.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

function ExportDialog(props: { ctx: Context; model: Model; onClose: () => void }) {
  const { ctx, model } = props
  const ui = ctx.ui
  const t = ctx.t
  const built = createMemo(() => buildPluginSet(model.state()?.entries ?? [], new Date()))
  const text = () => serialisePluginSet(built().set)
  const left = () => built().left

  async function copy() {
    ctx.toast.show({ title: (await copyText(text())) ? t("set.copied") : t("set.copyFailed"), variant: "default" })
  }

  return (
    <ui.Dialog
      title={t("set.export.title")}
      description={t("set.export.description")}
      size="large"
      footer={
        <>
          <ui.Button variant="ghost" onClick={props.onClose}>
            {t("close")}
          </ui.Button>
          <ui.Button variant="neutral" icon="copy" onClick={() => void copy()}>
            {t("set.copy")}
          </ui.Button>
          <ui.Button variant="contrast" icon="download" disabled={built().set.plugins.length === 0} onClick={() => saveText(text())}>
            {t("set.save")}
          </ui.Button>
        </>
      }
    >
      <div class="oxm-form">
        <div class="oxm-muted">{ctx.plural("set.export.count", built().set.plugins.length)}</div>
        <Show when={left().local > 0 || left().self > 0}>
          <div class="oxm-muted">{t("set.export.left", { local: left().local, self: left().self })}</div>
        </Show>
        <textarea class="oxm-textarea oxm-mono" readOnly spellcheck={false} rows={12} value={text()} aria-label={t("set.export.title")} />
      </div>
    </ui.Dialog>
  )
}

function ImportDialog(props: { ctx: Context; model: Model; onClose: () => void }) {
  const { ctx, model } = props
  const ui = ctx.ui
  const t = ctx.t
  const [text, setText] = createSignal("")
  const [fileError, setFileError] = createSignal("")
  const [running, setRunning] = createSignal(false)
  let picker: HTMLInputElement | undefined

  const parsed = createMemo(() => (text().trim() ? parsePluginSet(text()) : undefined))
  const plan = createMemo<ImportItem[]>(() => {
    const read = parsed()
    return read?.ok ? planImport(read.plugins, model.state()?.entries ?? []) : []
  })
  const missing = () => plan().filter((item) => item.action === "install")

  async function load(file: File | undefined) {
    setFileError("")
    if (!file) return
    if (file.size > MAX_SET_BYTES) {
      setFileError(t("set.import.tooLarge"))
      return
    }
    try {
      setText(await file.text())
    } catch {
      setFileError(t("set.import.unreadable"))
    }
  }

  /** The configured entry an installed item became, to read its id and keep it disabled when the set says so. */
  const entryFor = (entries: readonly InstalledEntry[], item: ImportItem) =>
    item.kind === "git"
      ? entries.find((entry) => entry.kind === "git" && sameRepository(entry.spec, item.spec))
      : entries.find((entry) => entry.kind === "npm" && entry.name.toLowerCase() === item.name.toLowerCase())

  async function apply() {
    const todo = missing()
    if (todo.length === 0) return
    const choice = await confirmChange(ctx, {
      title: t("set.confirm.title", { count: todo.length }),
      description: t("set.confirm.description", { list: todo.map((item) => (item.kind === "git" ? item.spec : item.version ? `${item.name}@${item.version}` : item.name)).join(", ") }),
      confirm: t("install.confirm"),
      danger: true,
      offerRestart: true,
    })
    if (!choice) return
    setRunning(true)
    const done: string[] = []
    const failed: string[] = []
    const manual: string[] = []
    try {
      // One at a time, in the file's order; each reports its own outcome through the ordinary change toast.
      for (const item of todo) {
        let result
        if (item.kind === "git") {
          result = await model.mutate(t("git.installing"), (bridge) => bridge.installGit({ spec: item.spec }))
        } else {
          let version = item.version
          if (!version) {
            try {
              version = String(((await model.bridge.detail({ name: item.name, refresh: false })) as unknown as { latest?: string }).latest ?? "")
            } catch {
              version = ""
            }
          }
          if (!version) {
            failed.push(item.name)
            continue
          }
          const chosen = version
          result = await model.mutate(t("detail.install", { version: chosen }), (bridge) => bridge.install({ name: item.name, version: chosen }))
        }
        if (!result?.ok) {
          failed.push(item.name)
          continue
        }
        done.push(item.name)
        if (!item.enabled) {
          const entry = entryFor(result.state.entries, item)
          if (entry?.id) {
            const off = await model.mutate(t("entry.enable"), (bridge) => bridge.setEnabled({ id: entry.id, enabled: false }), true)
            if (!off?.ok) manual.push(item.name)
          } else manual.push(item.name)
        }
      }
    } finally {
      setRunning(false)
    }
    ctx.toast.show({
      title: t("set.result", { done: done.length, failed: failed.length }),
      description: [failed.length > 0 ? t("set.result.failed", { list: failed.join(", ") }) : "", manual.length > 0 ? t("set.result.manual", { list: manual.join(", ") }) : ""].filter(Boolean).join(" "),
      variant: failed.length > 0 ? "error" : "success",
      duration: failed.length > 0 || manual.length > 0 ? 12_000 : undefined,
    })
    if (choice.restart && done.length > 0) await model.restart(true, "after a plugin set")
    if (failed.length === 0) props.onClose()
  }

  return (
    <ui.Dialog
      title={t("set.import.title")}
      description={t("set.import.description")}
      size="large"
      footer={
        <>
          <ui.Button variant="ghost" onClick={props.onClose}>
            {t("close")}
          </ui.Button>
          <ui.Button
            variant="contrast"
            icon="download"
            busy={running()}
            disabled={running() || Boolean(model.busy()) || missing().length === 0 || !model.state()?.cli.available}
            onClick={() => void apply()}
          >
            {ctx.plural("set.import.install", missing().length)}
          </ui.Button>
        </>
      }
    >
      <div class="oxm-form">
        <div class="oxm-detail-row">
          <input
            ref={picker}
            type="file"
            accept=".json,application/json"
            hidden
            onChange={(event) => {
              void load(event.currentTarget.files?.[0])
              event.currentTarget.value = ""
            }}
          />
          <ui.Button size="small" variant="neutral" icon="folder" onClick={() => picker?.click()}>
            {t("set.import.choose")}
          </ui.Button>
          <span class="oxm-muted">{t("set.import.or")}</span>
        </div>
        <textarea
          class="oxm-textarea oxm-mono"
          spellcheck={false}
          rows={6}
          value={text()}
          placeholder={t("set.import.paste")}
          aria-label={t("set.import.paste")}
          aria-invalid={parsed()?.ok === false}
          onInput={(event) => setText(event.currentTarget.value)}
        />
        <Show when={fileError()}>
          <div class="oxm-error" role="alert">{fileError()}</div>
        </Show>
        <Show when={parsed()?.ok === false}>
          <div class="oxm-error" role="alert">{(parsed() as { error: string }).error}</div>
        </Show>
        <Show when={parsed()?.ok}>
          <ul class="oxm-set-plan" aria-label={t("set.import.plan")}>
            <For each={plan()}>
              {(item) => (
                <li data-action={item.action}>
                  <span class="oxm-mono">{item.kind === "git" ? item.spec : item.version ? `${item.name}@${item.version}` : item.name}</span>
                  <span class="oxm-muted">
                    {item.action === "install" ? (item.enabled ? t("set.action.install") : t("set.action.installOff")) : item.note ? t("set.action.configuredAs", { spec: item.note }) : t("set.action.configured")}
                  </span>
                </li>
              )}
            </For>
          </ul>
          <Show when={(parsed() as { problems: readonly string[] }).problems.length > 0}>
            <ul class="oxm-issues" aria-label={t("set.import.problems")}>
              <For each={(parsed() as { problems: readonly string[] }).problems}>{(problem) => <li>{problem}</li>}</For>
            </ul>
          </Show>
        </Show>
      </div>
    </ui.Dialog>
  )
}
