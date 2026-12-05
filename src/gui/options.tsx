/**
 * A plugin's options, edited as a form generated from the schema the package declares: switches, choices, numbers
 * with their limits, text, lists and nested groups, each with its description, its default, a reset and its own
 * validation. Nothing is invented: a plugin that declares no schema is edited as JSON only, and a part of a schema
 * the form cannot show is left to the JSON editor under Advanced, which always shows the whole value.
 *
 * Hidden values stay hidden unless the owner shows them; the preview shows the change before it is saved; earlier
 * values can be restored. The draft is one JSON text, so the form and the JSON editor never disagree.
 */
import { For, Show, createMemo, createSignal, createUniqueId, onMount, type JSX } from "solid-js"
import type { Context } from "@opencode/plugin/gui"
import { type Issue, type Json, type JsonObject, type JsonSchema, MASK, defaults, isSecret, mask, parseOptions, validate } from "../core/options"
import { fieldKind, pointer, same, valueAt, withValue } from "./option-fields"
import type { InstalledEntry, OptionsInfo } from "../types"
import { relativeTime } from "./format"
import type { Model } from "./model"

export function openOptions(ctx: Context, model: Model, entry: InstalledEntry) {
  ctx.dialogs.open((dialog) => <OptionsDialog ctx={ctx} model={model} entry={entry} onClose={() => dialog.close()} />)
}

const text = (value: Json | undefined) => (value === undefined ? "" : JSON.stringify(value, null, 2))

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
  const schema = () => info()?.schema
  const hasForm = () => Boolean(schema() && fieldKind({ ...schema()!, type: "object" }) === "object")
  const before = () => text(info()?.options) || "{}"
  /** The draft as it would be written, with secrets masked again for display. */
  const after = () => {
    const value = parsed().value
    return value ? text(mask(value, schema()).masked) : ""
  }
  const changed = () => Boolean(parsed().value) && !same(parsed().value, info()?.options ?? {})
  const valid = () => Boolean(parsed().value) && (check()?.issues.length ?? 0) === 0
  const issues = () => check()?.issues ?? []

  function set(path: readonly string[], value: Json | undefined) {
    const current = parsed().value
    if (!current) return
    setDraft(text(withValue(current, path, value)))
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
    if (current.schema) return t("options.schema.declared", { source: current.schemaSource, version: current.installedVersion || "—" })
    return current.installedVersion ? t("options.schema.none") : t("options.schema.notInstalled")
  }

  /** Issues the form cannot place next to a field: undeclared options, or anything under a JSON-only part. */
  const looseIssues = createMemo(() => {
    const placed = new Set<string>()
    const walk = (properties: Readonly<Record<string, JsonSchema>> | undefined, path: string[]) => {
      for (const [key, property] of Object.entries(properties ?? {})) {
        const at = [...path, key]
        const kind = fieldKind(property)
        if (kind === "object") walk(property.properties, at)
        else if (kind !== "json") placed.add(pointer(at))
      }
    }
    if (hasForm()) walk(schema()!.properties, [])
    return issues().filter((issue) => ![...placed].some((path) => issue.path === path || issue.path.startsWith(`${path}/`)))
  })

  return (
    <ui.Dialog
      title={t("options.title", { name: props.entry.self ? t("title") : props.entry.name })}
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
          <div class="oxm-options">
            <div class="oxm-banner" data-tone={current().schemaError ? "warn" : undefined}>
              {schemaLine()}
              <Show when={props.entry.self}> {t("options.self.live")}</Show>
            </div>
            <div class="oxm-toolbar">
              <Show when={current().secrets > 0 && !revealed()}>
                <ui.Button size="small" variant="ghost" icon="eye" onClick={() => void reveal()}>
                  {ctx.plural("options.reveal", current().secrets)}
                </ui.Button>
              </Show>
              <Show when={Object.keys(defaults(current().schema)).length > 0}>
                <ui.Button size="small" variant="ghost" icon="reset" onClick={() => setDraft(text(defaults(current().schema)))}>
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
              <span class="oxm-spacer" />
              <ui.Button size="small" variant="ghost" disabled={draft() === text(current().options)} onClick={() => setDraft(text(current().options))}>
                {t("options.discard")}
              </ui.Button>
            </div>

            <Show when={hasForm() && parsed().value}>
              <Group ctx={ctx} schema={schema()!} path={[]} value={parsed().value!} saved={current().options} issues={issues()} set={set} />
            </Show>
            <Show when={hasForm() && !parsed().value}>
              <div class="oxm-banner" data-tone="warn">{t("options.formPaused")}</div>
            </Show>
            <Show when={looseIssues().length > 0}>
              <ul class="oxm-issues">
                <For each={looseIssues()}>{(issue) => <li><span class="oxm-mono">{issue.path}</span> {issue.message}</li>}</For>
              </ul>
            </Show>

            <details class="oxm-advanced" open={!hasForm()}>
              <summary>{hasForm() ? t("options.advanced") : t("options.json")}</summary>
              <div class="oxm-form">
                <textarea
                  class="oxm-textarea oxm-mono"
                  spellcheck={false}
                  rows={10}
                  value={draft()}
                  aria-label={t("options.json")}
                  aria-invalid={!valid()}
                  onInput={(event) => setDraft(event.currentTarget.value)}
                />
                <Show when={parsed().error}>
                  <div class="oxm-error">{t("options.parse", { error: parsed().error })}</div>
                </Show>
                <Show when={!hasForm() && issues().length > 0}>
                  <ul class="oxm-issues">
                    <For each={issues()}>{(issue) => <li><span class="oxm-mono">{issue.path}</span> {issue.message}</li>}</For>
                  </ul>
                </Show>
                <Show when={(check()?.unchecked.length ?? 0) > 0}>
                  <div class="oxm-muted">{t("options.unchecked", { keywords: check()!.unchecked.join(", ") })}</div>
                </Show>
                <Show when={draft().includes(MASK)}>
                  <div class="oxm-muted">{t("options.masked")}</div>
                </Show>
              </div>
            </details>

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

interface FieldProps {
  readonly ctx: Context
  readonly schema: JsonSchema
  readonly path: readonly string[]
  readonly value: JsonObject
  readonly saved: Json | undefined
  readonly issues: readonly Issue[]
  readonly set: (path: readonly string[], value: Json | undefined) => void
}

/** The rows of an object's declared properties, with nested objects as titled groups. */
function Group(props: FieldProps & { title?: string; description?: string }) {
  const entries = () => Object.entries(props.schema.properties ?? {})
  const simple = () => entries().filter(([, property]) => fieldKind(property) !== "object")
  const nested = () => entries().filter(([, property]) => fieldKind(property) === "object")
  return (
    <>
      <Show when={simple().length > 0}>
        <section class="oxm-opt-group" aria-label={props.title}>
          <Show when={props.title}>
            <h4>{props.title}</h4>
          </Show>
          <Show when={props.description}>
            <p class="oxm-opt-help" style={{ margin: "2px 14px 0" }}>{props.description}</p>
          </Show>
          <For each={simple()}>
            {([key, property]) => (
              <Row
                {...props}
                schema={property}
                path={[...props.path, key]}
                name={key}
                required={(props.schema.required ?? []).includes(key)}
              />
            )}
          </For>
        </section>
      </Show>
      <For each={nested()}>
        {([key, property]) => (
          <Group
            {...props}
            schema={property}
            path={[...props.path, key]}
            title={[...props.path, key].map((part, index, all) => (index === all.length - 1 ? property.title || part : part)).join(" › ")}
            description={property.description}
          />
        )}
      </For>
    </>
  )
}

function Row(props: FieldProps & { name: string; required: boolean }) {
  const ui = props.ctx.ui
  const t = props.ctx.t
  const id = createUniqueId()
  const kind = () => fieldKind(props.schema)
  const value = () => valueAt(props.value, props.path)
  const label = () => props.schema.title || props.name
  const fallback = () => props.schema.default
  const mine = () => props.issues.filter((issue) => issue.path === pointer(props.path) || issue.path.startsWith(`${pointer(props.path)}/`))
  const changed = () => !same(value(), valueAt(props.saved, props.path))
  /** A reset puts the default back, or removes the option so the plugin uses its own. */
  const atDefault = () => value() === undefined || (fallback() !== undefined && same(value(), fallback()))
  const reset = () => props.set(props.path, undefined)
  const set = (next: Json | undefined) => props.set(props.path, next)
  const secret = () => isSecret(props.name, props.schema)
  const help = () => {
    const parts: string[] = []
    if (props.schema.description) parts.push(props.schema.description)
    const limits: string[] = []
    if (props.schema.minimum !== undefined) limits.push(`≥ ${props.schema.minimum}`)
    if (props.schema.maximum !== undefined) limits.push(`≤ ${props.schema.maximum}`)
    if (limits.length) parts.push(t("options.range", { range: limits.join(", ") }))
    if (fallback() !== undefined) parts.push(t("options.default", { value: typeof fallback() === "string" ? String(fallback()) : JSON.stringify(fallback()) }))
    return parts.join(" ")
  }

  const control = (): JSX.Element => {
    switch (kind()) {
      case "boolean":
        return (
          <ui.Switch
            label={label()}
            hideLabel
            checked={value() === undefined ? fallback() === true : value() === true}
            onChange={(next) => set(next)}
          />
        )
      case "enum": {
        const options = (props.schema.enum ?? []).map((option) => ({ value: JSON.stringify(option), label: String(option) }))
        const current = value() ?? fallback()
        return (
          <ui.Select
            label={label()}
            value={current === undefined ? undefined : JSON.stringify(current)}
            placeholder={t("options.unset")}
            options={options}
            onChange={(next) => set(JSON.parse(next) as Json)}
          />
        )
      }
      case "number":
      case "integer":
        return (
          <input
            id={id}
            class="oxm-input"
            type="number"
            inputMode={kind() === "integer" ? "numeric" : "decimal"}
            step={kind() === "integer" ? 1 : "any"}
            min={props.schema.minimum}
            max={props.schema.maximum}
            value={typeof value() === "number" ? String(value()) : ""}
            placeholder={fallback() !== undefined ? String(fallback()) : t("options.unset")}
            aria-invalid={mine().length > 0}
            onChange={(event) => {
              const raw = event.currentTarget.value.trim()
              const number = Number(raw)
              set(raw === "" ? undefined : Number.isFinite(number) ? number : raw)
            }}
          />
        )
      case "string":
        return (
          <input
            id={id}
            class="oxm-input"
            type={secret() && value() !== MASK ? "password" : "text"}
            autocomplete="off"
            spellcheck={false}
            value={typeof value() === "string" ? (value() as string) : ""}
            placeholder={typeof fallback() === "string" ? (fallback() as string) : t("options.unset")}
            aria-invalid={mine().length > 0}
            onInput={(event) => set(event.currentTarget.value === "" ? undefined : event.currentTarget.value)}
          />
        )
      case "list":
        return <ListEditor ctx={props.ctx} id={id} label={label()} schema={props.schema.items!} value={Array.isArray(value()) ? (value() as readonly Json[]) : []} invalid={mine().length > 0} set={(next) => set(next.length ? next : undefined)} />
      default:
        return <span class="oxm-opt-help">{t("options.jsonOnly")}</span>
    }
  }

  return (
    <div class="oxm-opt" data-changed={changed() ? "" : undefined}>
      <div class="oxm-opt-text">
        <label class="oxm-opt-label" for={kind() === "number" || kind() === "integer" || kind() === "string" || kind() === "list" ? id : undefined}>
          {label()}
          <Show when={props.required}>
            <span class="oxm-tag" data-tone="warn">{t("options.required")}</span>
          </Show>
          <Show when={label() !== props.name}>
            <span class="oxm-mono oxm-muted">{props.name}</span>
          </Show>
        </label>
        <Show when={help()}>
          <span class="oxm-opt-help">{help()}</span>
        </Show>
        <For each={mine()}>{(issue) => <span class="oxm-opt-issue" role="alert">{issue.message}</span>}</For>
      </div>
      <div class="oxm-opt-control">
        {control()}
        <Show when={kind() !== "json"}>
          <ui.Tooltip value={t("options.resetField")}>
            <ui.IconButton icon="reset" size="small" variant="ghost" label={t("options.resetFieldNamed", { name: label() })} disabled={atDefault()} onClick={reset} />
          </ui.Tooltip>
        </Show>
      </div>
    </div>
  )
}

/** A list of strings or numbers: one input per item, with add and remove. */
function ListEditor(props: { ctx: Context; id: string; label: string; schema: JsonSchema; value: readonly Json[]; invalid: boolean; set: (value: Json[]) => void }) {
  const ui = props.ctx.ui
  const t = props.ctx.t
  const kind = () => fieldKind(props.schema)
  const parse = (raw: string): Json => (kind() === "number" || kind() === "integer") && raw.trim() !== "" && Number.isFinite(Number(raw)) ? Number(raw) : raw
  const update = (index: number, next: Json | undefined) => {
    const copy = [...props.value]
    if (next === undefined) copy.splice(index, 1)
    else copy[index] = next
    props.set(copy)
  }
  const first = (props.schema.enum?.[0] ?? (kind() === "number" || kind() === "integer" ? 0 : "")) as Json
  return (
    <div class="oxm-list-editor" id={props.id} role="group" aria-label={props.label}>
      <For each={props.value}>
        {(item, index) => (
          <div>
            <Show
              when={kind() === "enum"}
              fallback={
                <input
                  class="oxm-input"
                  value={String(item)}
                  aria-label={t("options.item", { name: props.label, index: index() + 1 })}
                  aria-invalid={props.invalid}
                  onChange={(event) => update(index(), parse(event.currentTarget.value))}
                />
              }
            >
              <ui.Select
                label={t("options.item", { name: props.label, index: index() + 1 })}
                value={JSON.stringify(item)}
                options={(props.schema.enum ?? []).map((option) => ({ value: JSON.stringify(option), label: String(option) }))}
                onChange={(next) => update(index(), JSON.parse(next) as Json)}
              />
            </Show>
            <ui.IconButton icon="close-small" size="small" variant="ghost" label={t("options.removeItem", { name: props.label, index: index() + 1 })} onClick={() => update(index(), undefined)} />
          </div>
        )}
      </For>
      <div>
        <ui.Button size="small" variant="ghost" icon="plus-small" onClick={() => props.set([...props.value, first])}>
          {t("options.addItem")}
        </ui.Button>
      </div>
    </div>
  )
}
