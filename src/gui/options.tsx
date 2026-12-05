/**
 * A plugin's configuration, wherever the plugin keeps it:
 *
 * - its own settings file (as a configuration descriptor locates it), for each scope it reads: global and each
 *   project the server reports, with what a scope inherits;
 * - OpenCode's inline `options`, when the package declares a schema for them or a descriptor documents them;
 * - environment variables and in-app controls, described only;
 * - or a plain statement that the plugin has nothing to configure.
 *
 * Every editable value gets a generated form; JSON editing stays under Advanced. When nothing describes a plugin's
 * settings, the page says so and offers its inline options as JSON under Advanced, without inventing a form.
 */
import { For, Show, createMemo, createSignal, onMount } from "solid-js"
import type { Context } from "@opencode/plugin/gui"
import { CONFIG_DIR_SCOPE } from "../core/descriptor"
import type { Json, JsonObject } from "../core/options"
import type { InstalledEntry, OptionsInfo, SettingsFile, SettingsInfo } from "../types"
import { Segmented } from "./browse"
import { Editor } from "./editor"
import { fileName } from "./format"
import type { Model } from "./model"

export function openOptions(ctx: Context, model: Model, entry: InstalledEntry) {
  ctx.dialogs.open((dialog) => <SettingsDialog ctx={ctx} model={model} entry={entry} onClose={() => dialog.close()} />)
}

const OPTIONS = "options"
/** The select's value for the global scope: an empty value would read as nothing chosen. */
const GLOBAL = "*"
const fileTab = (id: string) => `file:${id}`

function SettingsDialog(props: { ctx: Context; model: Model; entry: InstalledEntry; onClose: () => void }) {
  const { ctx, model } = props
  const ui = ctx.ui
  const t = ctx.t
  const [info, setInfo] = createSignal<SettingsInfo>()
  const [options, setOptions] = createSignal<OptionsInfo>()
  const [failure, setFailure] = createSignal("")
  const [tab, setTab] = createSignal("")
  /** The scope chosen per settings file, kept across reloads. */
  const [scopes, setScopes] = createSignal<Record<string, string>>({})
  const key = { key: props.entry.key, spec: props.entry.spec }

  async function load() {
    try {
      const [settings, inline] = await Promise.all([model.bridge.settings(key), model.bridge.optionsInfo(key)])
      setInfo(settings as unknown as SettingsInfo)
      setOptions(inline as unknown as OptionsInfo)
      setFailure("")
      if (!tab() || !tabs().some((item) => item.value === tab())) setTab(tabs()[0]?.value ?? "")
    } catch (cause) {
      setFailure(cause instanceof Error ? cause.message : String(cause))
    }
  }
  onMount(() => void load())

  /** Inline options get a form when the package declares a schema or a descriptor documents them. */
  const optionsDescribed = () => Boolean(options()?.schema || info()?.optionsTarget)
  const tabs = createMemo(() => {
    const list: { value: string; label: string }[] = (info()?.files ?? []).map((file) => ({ value: fileTab(file.id), label: file.label }))
    if (optionsDescribed()) list.push({ value: OPTIONS, label: info()?.optionsTarget?.label || t("settings.options") })
    return list
  })
  const file = () => info()?.files.find((item) => fileTab(item.id) === tab())
  /** A checked description covers this version, so what it leaves out (inline options, say) is known to be unused. */
  const verified = () => {
    const d = info()?.descriptor
    return Boolean(d && d.source !== "" && d.covered === true && d.errors.length === 0)
  }
  const busy = () => Boolean(model.busy())
  const name = () => (props.entry.self ? t("title") : props.entry.name)

  const descriptorLine = () => {
    const current = info()
    if (!current) return ""
    const d = current.descriptor
    if (d.errors.length) return t("settings.descriptor.invalid", { errors: d.errors.slice(0, 3).join("; ") })
    if (d.source === "package") return t("settings.descriptor.package", { version: current.installedVersion || "—" })
    if (d.source === "bundled" && d.covered) return t("settings.descriptor.verified", { version: d.verifiedVersion, versions: d.versions, on: d.verifiedOn })
    if (d.source === "bundled") return t("settings.descriptor.uncovered", { installed: current.installedVersion || t("settings.unknownVersion"), versions: d.versions })
    return ""
  }

  async function saveOptions(value: Json | null) {
    const current = options()
    if (!current) return
    const result = await model.mutate(t("options.saving"), (bridge) => bridge.setOptions({ ...key, value, base: current.options ?? null }))
    if (result) await load()
  }

  async function removeOptions() {
    const confirmed = await ctx.dialogs.confirm({
      title: t("options.remove.title", { name: props.entry.name }),
      description: t("options.remove.description"),
      confirm: t("options.remove.confirm"),
      danger: true,
    })
    if (confirmed) await saveOptions(null)
  }

  const OptionsEditor = (p: { jsonFirst: boolean }) => (
    <Show when={options()}>
      {(current) => (
        <>
          <div class="oxm-banner" data-tone={current().schemaError ? "warn" : undefined}>
            {current().schemaError
              ? t("options.schema.error", { error: current().schemaError })
              : current().schema
                ? t("options.schema.declared", { source: current().schemaSource, version: current().installedVersion || "—" })
                : current().installedVersion
                  ? t("options.schema.none")
                  : t("options.schema.notInstalled")}
            <Show when={props.entry.self}> {t("options.self.live")}</Show>
            <Show when={info()?.optionsTarget?.appliesNote}> {info()!.optionsTarget!.appliesNote}</Show>
          </div>
          <p class="oxm-muted oxm-path">{`${current().file} · ${current().scope ? t("scope.project") : t("scope.global")}`}</p>
          <Editor
            ctx={ctx}
            busy={busy()}
            schema={current().schema}
            saved={current().options}
            secrets={current().secrets}
            history={current().history.map((item) => ({ at: item.at, value: item.options }))}
            strictUndeclared
            resetWritesDefaults
            jsonFirst={p.jsonFirst}
            jsonLabel={t("options.json")}
            removeLabel={t("options.remove")}
            reveal={async () => ((await model.bridge.revealOptions(key)) as unknown as Json | null) ?? undefined}
            save={saveOptions}
            remove={removeOptions}
          />
        </>
      )}
    </Show>
  )

  return (
    <ui.Dialog
      title={t("settings.title", { name: name() })}
      description={descriptorLine() || undefined}
      size="x-large"
      footer={
        <ui.Button variant="ghost" onClick={props.onClose}>
          {t("close")}
        </ui.Button>
      }
    >
      <Show when={info() && options()} fallback={<div class="oxm-empty">{failure() ? <span class="oxm-error">{failure()}</span> : <ui.Loader size="large" />}</div>}>
        <div class="oxm-settings">
          <Show when={info()!.descriptor.documentation}>
            <p class="oxm-muted">
              <a
                role="link"
                tabIndex={0}
                class="oxm-link"
                onClick={() => void ctx.system.openExternal(info()!.descriptor.documentation)}
                onKeyDown={(event) => event.key === "Enter" && void ctx.system.openExternal(info()!.descriptor.documentation)}
              >
                {t("settings.documentation")}
              </a>
            </p>
          </Show>

          <Show when={tabs().length > 1}>
            <Segmented ctx={ctx} label={t("settings.sections")} value={tab()} items={tabs()} change={setTab} role="tablist" />
          </Show>

          <Show when={file()} keyed>
            {(current) => (
              <FileSection
                ctx={ctx}
                model={model}
                entry={props.entry}
                file={current}
                scope={scopes()[current.id] ?? current.scopes[0]?.scope ?? ""}
                setScope={(value) => setScopes({ ...scopes(), [current.id]: value })}
                reload={load}
              />
            )}
          </Show>
          <Show when={tab() === OPTIONS}>
            <OptionsEditor jsonFirst={false} />
          </Show>

          <Show when={tabs().length === 0}>
            <div class="oxm-banner" data-tone={info()!.none ? undefined : "warn"}>
              {info()!.none || t("settings.unknown", { name: name(), version: info()!.installedVersion || t("settings.unknownVersion") })}
            </div>
          </Show>

          <Show when={info()!.controls}>
            <section class="oxm-opt-group">
              <h4>{t("settings.controls")}</h4>
              <p class="oxm-opt-help oxm-opt-intro">{info()!.controls}</p>
            </section>
          </Show>

          <Show when={info()!.environment.length > 0}>
            <section class="oxm-opt-group" aria-label={t("settings.environment")}>
              <h4>{t("settings.environment")}</h4>
              <p class="oxm-opt-help oxm-opt-intro">{t("settings.environment.note")}</p>
              <For each={info()!.environment}>
                {(variable) => (
                  <div class="oxm-opt">
                    <div class="oxm-opt-text">
                      <span class="oxm-opt-label">
                        <span class="oxm-mono">{variable.name}</span>
                        <Show when={variable.secret}>
                          <span class="oxm-tag" data-tone="warn">{t("settings.secret")}</span>
                        </Show>
                      </span>
                      <span class="oxm-opt-help">
                        {variable.description}
                        <Show when={variable.values.length}> {t("settings.values", { values: variable.values.join(", ") })}</Show>
                        <Show when={variable.read}> {t("settings.read", { when: variable.read })}</Show>
                      </span>
                    </div>
                  </div>
                )}
              </For>
            </section>
          </Show>

          {/* Inline options that nothing describes: JSON only, and only on request. */}
          <Show when={!optionsDescribed() && (!verified() || options()!.options !== undefined)}>
            <details class="oxm-advanced">
              <summary>{t("settings.inlineJson")}</summary>
              <p class="oxm-muted">{verified() ? t("settings.inlineUnused") : t("settings.inlineUnknown")}</p>
              <OptionsEditor jsonFirst />
            </details>
          </Show>
        </div>
      </Show>
    </ui.Dialog>
  )
}

/** One settings file: a scope chooser, where the file is, when changes apply, and the editor for that scope. */
function FileSection(props: {
  ctx: Context
  model: Model
  entry: InstalledEntry
  file: SettingsFile
  scope: string
  setScope: (scope: string) => void
  reload: () => Promise<void>
}) {
  const { ctx, model } = props
  const ui = ctx.ui
  const t = ctx.t
  const current = () => props.file.scopes.find((item) => item.scope === props.scope) ?? props.file.scopes[0]
  const label = (value: string) =>
    value === "" ? t("settings.scope.global") : value === CONFIG_DIR_SCOPE ? t("settings.scope.configDir") : t("settings.scope.project", { name: fileName(value) })
  /** Settings files read after this scope set again, named by their scope, so the form can mark them. */
  const overrides = () =>
    (current()?.overriddenBy ?? []).map((item) => ({ pointer: item.pointer, where: label(item.scope), adds: item.adds, project: item.scope !== "" && item.scope !== CONFIG_DIR_SCOPE }))
  const replacedCount = () => new Set((current()?.overriddenBy ?? []).filter((item) => !item.adds).map((item) => item.pointer)).size

  async function save(value: Json | null) {
    const at = current()
    if (!at) return
    const result = await model.mutate(t("settings.saving"), (bridge) =>
      bridge.setSettings({ key: props.entry.key, spec: props.entry.spec, target: props.file.id, scope: at.scope, value, base: at.value ?? null }),
    )
    if (result) await props.reload()
  }

  async function clear() {
    const at = current()
    if (!at) return
    const confirmed = await ctx.dialogs.confirm({
      title: t("settings.clear.title", { file: fileName(at.file) }),
      description: t("settings.clear.description"),
      confirm: t("settings.clear"),
      danger: true,
    })
    if (!confirmed) return
    // The `$schema` pointer stays: it is the editor's hint, not a setting.
    const value = at.value && typeof at.value === "object" && !Array.isArray(at.value) ? Object.fromEntries(Object.entries(at.value as JsonObject).filter(([name]) => name.startsWith("$"))) : {}
    await save(value)
  }

  return (
    <div class="oxm-settings-file">
      <Show when={props.file.description}>
        <p class="oxm-muted">{props.file.description}</p>
      </Show>
      <div class="oxm-toolbar">
        <Show when={props.file.scopes.length > 1}>
          <ui.Select
            label={t("settings.scope")}
            value={current()?.scope || GLOBAL}
            options={props.file.scopes.map((item) => ({ value: item.scope || GLOBAL, label: label(item.scope) }))}
            onChange={(value) => props.setScope(value === GLOBAL ? "" : value)}
          />
        </Show>
        <span class="oxm-mono oxm-muted oxm-path">
          {current()?.file}
          {current()?.exists ? "" : ` · ${t("settings.notCreated")}`}
        </span>
      </div>
      <div class="oxm-banner" data-tone={props.file.applies === "live" ? undefined : "info"}>
        {props.file.appliesNote || t(`settings.applies.${props.file.applies}`)}
      </div>
      <Show when={props.file.folderNote}>
        <div class="oxm-banner" data-tone={props.file.folderNote === "unknown" ? "warn" : "info"}>
          {t(`settings.folder.${props.file.folderNote}`, { dir: props.file.configDir, file: props.file.names[0] ?? "" })}
        </div>
      </Show>
      <Show when={current()?.layer === "configDir"}>
        <p class="oxm-muted">{t("settings.scope.configDir.description")}</p>
      </Show>
      <Show when={current()?.shared}>
        <div class="oxm-banner" data-tone="warn">{t("settings.shared")}</div>
      </Show>
      <Show when={replacedCount() > 0}>
        <div class="oxm-banner" data-tone="warn">{ctx.plural("settings.overridden.banner", replacedCount())}</div>
      </Show>
      <Show when={(current()?.unreadable.length ?? 0) > 0}>
        <div class="oxm-banner" data-tone="warn">{t("settings.unreadable", { scopes: current()!.unreadable.map(label).join(", ") })}</div>
      </Show>
      <Show when={props.file.schemaError}>
        <div class="oxm-banner" data-tone="warn">{t("settings.schemaError", { error: props.file.schemaError })}</div>
      </Show>
      <Show when={current()?.parseError}>
        <div class="oxm-banner" data-tone="danger">{t("settings.parseError", { error: current()!.parseError })}</div>
      </Show>
      <Show when={current() && !current()!.parseError && !props.file.schemaError ? current() : undefined} keyed>
          {(at) => (
            <Editor
              ctx={ctx}
              busy={Boolean(model.busy())}
              schema={props.file.schema}
              saved={at.value}
              secrets={at.secrets}
              inherited={at.inherited}
              inheritsScope={at.layer !== "global" && props.file.merge === "deep"}
              overrides={overrides()}
              history={at.history}
              strictUndeclared={false}
              resetWritesDefaults={false}
              jsonLabel={t("settings.json", { file: fileName(at.file) })}
              removeLabel={t("settings.clear")}
              reveal={async () => ((await model.bridge.revealSettings({ key: props.entry.key, spec: props.entry.spec, target: props.file.id, scope: at.scope })) as unknown as Json | null) ?? undefined}
              save={save}
              remove={clear}
            />
          )}
      </Show>
    </div>
  )
}
