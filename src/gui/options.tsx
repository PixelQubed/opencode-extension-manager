/**
 * A plugin's options: a form for the simple top-level options a declared schema describes, and the JSON itself
 * for everything else, checked as it is typed. Hidden values stay hidden unless the owner shows them; the preview
 * shows the change before it is saved; earlier values can be restored.
 */
import { For, Show, createMemo, createSignal, onMount } from "solid-js"
import type { Context } from "@opencode/plugin/gui"
import { type Json, type JsonObject, type JsonSchema, MASK, defaults, isSecret, mask, parseOptions, validate } from "../core/options"
import type { InstalledEntry, OptionsInfo } from "../types"
import { relativeTime } from "./format"
import type { Model } from "./model"

export function openOptions(ctx: Context, model: Model, entry: InstalledEntry) {
  ctx.dialogs.open((dialog) => <OptionsDialog ctx={ctx} model={model} entry={entry} onClose={() => dialog.close()} />)
}

const text = (value: Json | undefined) => (value === undefined ? "" : JSON.stringify(value, null, 2))

/** A top-level option the form can edit directly. */
type Field = { key: string; schema: JsonSchema; kind: "boolean" | "number" | "string" | "enum" }

function fields(schema: JsonSchema | undefined): Field[] {
  return Object.entries(schema?.properties ?? {}).flatMap(([key, property]): Field[] => {
    if (property.enum && property.enum.every((option) => typeof option === "string")) return [{ key, schema: property, kind: "enum" }]
    const type = Array.isArray(property.type) ? undefined : property.type
    if (type === "boolean") return [{ key, schema: property, kind: "boolean" }]
    if (type === "number" || type === "integer") return [{ key, schema: property, kind: "number" }]
    if (type === "string") return [{ key, schema: property, kind: "string" }]
    return []
  })
}

function OptionsDialog(props: { ctx: Context; model: Model; entry: InstalledEntry; onClose: () => void }) {
  const { ctx, model } = props
  const ui = ctx.ui
  const t = ctx.t
  const [info, setInfo] = createSignal<OptionsInfo>()
  const [failure, setFailure] = createSignal("")
  const [draft, setDraft] = createSignal("")
  const [revealed, setRevealed] = createSignal(false)

  async function load() {
    try {
      const next = (await model.bridge.optionsInfo({ key: props.entry.key, spec: props.entry.spec })) as unknown as OptionsInfo
      setInfo(next)
      setDraft(text(next.options))
      setRevealed(false)
      setFailure("")
    } catch (cause) {
      setFailure(cause instanceof Error ? cause.message : String(cause))
    }
  }
  onMount(() => void load())

  const parsed = createMemo(() => parseOptions(draft()))
  const check = createMemo(() => {
    const value = parsed().value
    return value ? validate(value, info()?.schema) : undefined
  })
  const form = createMemo(() => fields(info()?.schema))
  const before = () => text(info()?.options) || "{}"
  /** The draft as it would be written, with secrets masked again for display. */
  const after = () => {
    const value = parsed().value
    return value ? text(mask(value, info()?.schema).masked) : ""
  }
  const changed = () => Boolean(parsed().value) && JSON.stringify(parsed().value) !== JSON.stringify(info()?.options ?? {})
  const valid = () => Boolean(parsed().value) && (check()?.issues.length ?? 0) === 0

  function setField(key: string, value: Json | undefined) {
    const current = parsed().value
    if (!current) return
    const next: Record<string, Json> = { ...current }
    if (value === undefined) delete next[key]
    else next[key] = value
    setDraft(text(next as JsonObject))
  }

  async function reveal() {
    const value = (await model.bridge.revealOptions({ key: props.entry.key, spec: props.entry.spec })) as unknown as Json | null
    setDraft(text(value ?? undefined))
    setRevealed(true)
  }

  async function save(value: Json | null) {
    const current = info()
    if (!current) return
    const result = await model.mutate(t("options.saving"), (bridge) =>
      bridge.setOptions({ key: props.entry.key, spec: props.entry.spec, value, base: current.options ?? null }),
    )
    if (result?.ok) props.onClose()
    else await load()
  }

  async function remove() {
    const confirmed = await ctx.dialogs.confirm({
      title: t("options.remove.title", { name: props.entry.name }),
      description: t("options.remove.description"),
      confirm: t("options.remove.confirm"),
      danger: true,
    })
    if (confirmed) await save(null)
  }

  const schemaLine = () => {
    const current = info()
    if (!current) return ""
    if (current.schemaError) return t("options.schema.error", { error: current.schemaError })
    if (current.schema) return t("options.schema.declared", { source: current.schemaSource, version: current.installedVersion })
    return current.installedVersion ? t("options.schema.none") : t("options.schema.notInstalled")
  }

  return (
    <ui.Dialog
      title={t("options.title", { name: props.entry.name })}
      description={info() ? `${info()!.file}${info()!.scope ? ` · ${t("scope.project")}` : ` · ${t("scope.global")}`}` : undefined}
      size="x-large"
      footer={
        <>
          <Show when={info()?.options !== undefined}>
            <ui.Button variant="ghost" disabled={Boolean(model.busy())} onClick={() => void remove()}>
              {t("options.remove")}
            </ui.Button>
          </Show>
          <span class="oxm-spacer" />
          <ui.Button variant="ghost" onClick={props.onClose}>
            {t("close")}
          </ui.Button>
          <ui.Button variant="contrast" busy={Boolean(model.busy())} disabled={Boolean(model.busy()) || !changed() || !valid()} onClick={() => void save(parsed().value!)}>
            {t("options.save")}
          </ui.Button>
        </>
      }
    >
      <Show when={info()} fallback={<div class="oxm-empty">{failure() ? <span class="oxm-error">{failure()}</span> : <ui.Loader size="large" />}</div>}>
        {(current) => (
          <div class="oxm-form">
            <div class="oxm-banner" data-tone={current().schemaError ? "warn" : undefined}>
              {schemaLine()}
            </div>
            <div class="oxm-toolbar">
              <Show when={current().secrets > 0 && !revealed()}>
                <ui.Button size="small" variant="ghost" icon="eye" onClick={() => void reveal()}>
                  {t("options.reveal", { count: current().secrets })}
                </ui.Button>
              </Show>
              <Show when={Object.keys(defaults(current().schema)).length > 0}>
                <ui.Button size="small" variant="ghost" onClick={() => setDraft(text(defaults(current().schema)))}>
                  {t("options.defaults")}
                </ui.Button>
              </Show>
              <Show when={current().history.length > 0}>
                <ui.Select
                  label={t("options.history")}
                  placeholder={t("options.history")}
                  value={undefined}
                  options={current().history.map((item, index) => ({ value: String(index), label: t("options.history.item", { when: relativeTime(item.at, Date.now(), ctx.locale.locale()) }) }))}
                  onChange={(value) => setDraft(text(current().history[Number(value)]?.options ?? {}))}
                />
              </Show>
              <ui.Button size="small" variant="ghost" disabled={draft() === text(current().options)} onClick={() => setDraft(text(current().options))}>
                {t("options.discard")}
              </ui.Button>
            </div>
            <Show when={form().length > 0 && parsed().value}>
              <div class="oxm-fields">
                <For each={form()}>{(field) => <FieldRow ctx={ctx} field={field} value={parsed().value![field.key]} onChange={(value) => setField(field.key, value)} />}</For>
              </div>
            </Show>
            <label class="oxm-field">
              <span class="oxm-muted">{t("options.json")}</span>
              <textarea
                class="oxm-textarea oxm-mono"
                spellcheck={false}
                rows={10}
                value={draft()}
                aria-invalid={!valid()}
                onInput={(event) => setDraft(event.currentTarget.value)}
              />
            </label>
            <Show when={parsed().error}>
              <div class="oxm-error">{t("options.parse", { error: parsed().error })}</div>
            </Show>
            <Show when={(check()?.issues.length ?? 0) > 0}>
              <ul class="oxm-issues">
                <For each={check()!.issues}>{(issue) => <li><span class="oxm-mono">{issue.path}</span> {issue.message}</li>}</For>
              </ul>
            </Show>
            <Show when={(check()?.unchecked.length ?? 0) > 0}>
              <div class="oxm-muted">{t("options.unchecked", { keywords: check()!.unchecked.join(", ") })}</div>
            </Show>
            <Show when={draft().includes(MASK)}>
              <div class="oxm-muted">{t("options.masked")}</div>
            </Show>
            <Show when={changed() && valid()}>
              <div class="oxm-diff">
                <div>
                  <div class="oxm-muted">{t("options.before")}</div>
                  <ui.Code content={before()} language="json" />
                </div>
                <div>
                  <div class="oxm-muted">{t("options.after")}</div>
                  <ui.Code content={after()} language="json" />
                </div>
              </div>
            </Show>
          </div>
        )}
      </Show>
    </ui.Dialog>
  )
}

function FieldRow(props: { ctx: Context; field: Field; value: Json | undefined; onChange: (value: Json | undefined) => void }) {
  const ui = props.ctx.ui
  const t = props.ctx.t
  const field = () => props.field
  const label = () => field().schema.title || field().key
  const hint = () => [field().schema.description, field().schema.default !== undefined ? t("options.default", { value: JSON.stringify(field().schema.default) }) : ""].filter(Boolean).join(" ")
  return (
    <div class="oxm-field">
      <Show when={field().kind === "boolean"}>
        <ui.Switch checked={props.value === true} onChange={(value) => props.onChange(value)} label={label()} description={hint() || undefined} />
      </Show>
      <Show when={field().kind === "enum"}>
        <ui.Select
          label={label()}
          value={typeof props.value === "string" ? props.value : undefined}
          placeholder={t("options.unset")}
          options={(field().schema.enum as string[]).map((value) => ({ value, label: value }))}
          onChange={(value) => props.onChange(value)}
          placement="bottom-start"
        />
      </Show>
      <Show when={field().kind === "number"}>
        <ui.TextInput
          label={label()}
          value={typeof props.value === "number" ? String(props.value) : ""}
          placeholder={t("options.unset")}
          onInput={(value) => props.onChange(value.trim() === "" ? undefined : Number.isFinite(Number(value)) ? Number(value) : value)}
        />
      </Show>
      <Show when={field().kind === "string"}>
        <ui.TextInput
          label={label()}
          type={isSecret(field().key, field().schema) ? "password" : "text"}
          value={typeof props.value === "string" ? props.value : ""}
          placeholder={t("options.unset")}
          onInput={(value) => props.onChange(value === "" ? undefined : value)}
        />
      </Show>
      <Show when={field().kind !== "boolean" && hint()}>
        <span class="oxm-muted">{hint()}</span>
      </Show>
    </div>
  )
}
