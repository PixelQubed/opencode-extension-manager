/**
 * A form generated from a JSON Schema: switches, choices, numbers with their limits, text, number-or-text fields,
 * lists, name-to-value maps and nested groups, each with its description, the value it falls back to, a reset and
 * its own validation messages. It edits one value through `set(path, value)` and invents nothing: a part of the
 * schema it cannot show faithfully is left to the JSON editor.
 */
import { For, Show, createSignal, createUniqueId, type JSX } from "solid-js"
import type { Context } from "@opencode/plugin/gui"
import { type Issue, type Json, type JsonObject, type JsonSchema, MASK, isSecret } from "../core/options"
import { fieldKind, hiddenProperty, parseMixed, pointer, same, valueAt } from "./option-fields"

export interface FormProps {
  readonly ctx: Context
  readonly schema: JsonSchema
  readonly path: readonly string[]
  readonly value: JsonObject
  readonly saved: Json | undefined
  /** What applies when a setting is not set here: the schema's defaults, or a wider scope's values. */
  readonly inherited?: Json
  /** Whether `inherited` comes from a wider scope (a project inheriting the global file) rather than defaults. */
  readonly inheritsScope?: boolean
  /** Settings that files read later set again; "" as a pointer means the whole file. */
  readonly overrides?: readonly Override[]
  readonly issues: readonly Issue[]
  readonly set: (path: readonly string[], value: Json | undefined) => void
}

/**
 * A setting a file read later sets again: `where` names that file's scope; `adds` when it adds to a list;
 * `project` when that file applies to one project only.
 */
export interface Override {
  readonly pointer: string
  readonly where: string
  readonly adds: boolean
  readonly project: boolean
}

/** The overrides that touch a setting: set at it, inside it, or replacing an object that holds it. */
export const overridesAt = (list: readonly Override[] | undefined, at: string) =>
  (list ?? []).filter((item) => item.pointer === "" || item.pointer === at || item.pointer.startsWith(`${at}/`) || at.startsWith(`${item.pointer}/`))

const show = (value: Json | undefined) => (typeof value === "string" ? value : JSON.stringify(value))
/** An empty list or map says nothing as a default. */
const empty = (value: Json | undefined) => (Array.isArray(value) && value.length === 0) || (Boolean(value) && typeof value === "object" && !Array.isArray(value) && Object.keys(value!).length === 0)
/** A sentence ends with a full stop, so the default that follows reads as its own sentence. */
const sentence = (text: string) => (/[.!?:)]$/.test(text.trim()) ? text.trim() : `${text.trim()}.`)
/** A readable label for a key without a title: `pruneNotificationType` reads "Prune notification type". */
export const humanise = (key: string) => {
  const words = key.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ").trim().toLowerCase()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/** The rows of an object's declared properties, with nested objects as titled groups. */
export function Group(props: FormProps & { title?: string; description?: string }) {
  const entries = () =>
    Object.entries(props.schema.properties ?? {}).filter(([key, property]) => !hiddenProperty(key, property, valueAt(props.value, [...props.path, key])))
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
            <p class="oxm-opt-help oxm-opt-intro">{props.description}</p>
          </Show>
          <For each={simple()}>
            {([key, property]) => <Row {...props} schema={property} path={[...props.path, key]} name={key} required={(props.schema.required ?? []).includes(key)} />}
          </For>
        </section>
      </Show>
      <For each={nested()}>
        {([key, property]) => (
          <Group
            {...props}
            schema={property}
            path={[...props.path, key]}
            title={[...props.path, key].map((part, index, all) => (index === all.length - 1 ? property.title || humanise(part) : humanise(part))).join(" › ")}
            description={property.description}
          />
        )}
      </For>
    </>
  )
}

function Row(props: FormProps & { name: string; required: boolean }) {
  const ui = props.ctx.ui
  const t = props.ctx.t
  const id = createUniqueId()
  const kind = () => fieldKind(props.schema)
  const value = () => valueAt(props.value, props.path)
  const label = () => props.schema.title || humanise(props.name)
  /** What applies while this setting is not set here. */
  const fallback = () => {
    const inherited = valueAt(props.inherited, props.path)
    return inherited !== undefined ? inherited : props.schema.default
  }
  const mine = () => props.issues.filter((issue) => issue.path === pointer(props.path) || issue.path.startsWith(`${pointer(props.path)}/`))
  const changed = () => !same(value(), valueAt(props.saved, props.path))
  const atDefault = () => value() === undefined
  const reset = () => props.set(props.path, undefined)
  const set = (next: Json | undefined) => props.set(props.path, next)
  const secret = () => isSecret(props.name, props.schema)
  const overrides = () => overridesAt(props.overrides, pointer(props.path))
  const replaced = () => overrides().filter((item) => !item.adds)
  const added = () => overrides().filter((item) => item.adds)
  const where = (list: readonly Override[]) => [...new Set(list.map((item) => item.where))].join(", ")
  const help = () => {
    const parts: string[] = []
    if (props.schema.deprecated) parts.push(t("options.deprecated"))
    if (props.schema.description) parts.push(sentence(props.schema.description))
    const limits: string[] = []
    if (props.schema.minimum !== undefined) limits.push(`≥ ${props.schema.minimum}`)
    if (props.schema.maximum !== undefined) limits.push(`≤ ${props.schema.maximum}`)
    if (limits.length) parts.push(t("options.range", { range: limits.join(", ") }))
    const inherited = valueAt(props.inherited, props.path)
    if (props.inheritsScope && inherited !== undefined && !same(inherited, props.schema.default)) parts.push(t("settings.inherited", { value: show(inherited) }))
    else if (fallback() !== undefined && !empty(fallback())) parts.push(t("options.default", { value: show(fallback()) }))
    return parts.join(" ")
  }
  /** Where this setting is set again later: the value shown here is then not the one the plugin uses. */
  const overrideNote = () => {
    const parts: string[] = []
    const everywhere = replaced().filter((item) => !item.project)
    const projects = replaced().filter((item) => item.project)
    if (everywhere.length) parts.push(t("settings.overridden.by", { where: where(everywhere) }))
    if (projects.length) parts.push(t("settings.overridden.project", { where: where(projects) }))
    if (added().length) parts.push(t("settings.overridden.adds", { where: where(added()) }))
    return parts.join(" ")
  }

  const control = (): JSX.Element => {
    switch (kind()) {
      case "boolean":
        return <ui.Switch label={label()} hideLabel checked={value() === undefined ? fallback() === true : value() === true} onChange={(next) => set(next)} />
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
      case "mixed":
        return (
          <input
            id={id}
            class="oxm-input"
            spellcheck={false}
            value={value() === undefined ? "" : String(value())}
            placeholder={fallback() !== undefined ? String(fallback()) : t("options.unset")}
            aria-invalid={mine().length > 0}
            onChange={(event) => set(parseMixed(event.currentTarget.value))}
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
        return (
          <ListEditor
            ctx={props.ctx}
            id={id}
            label={label()}
            schema={props.schema.items!}
            value={Array.isArray(value()) ? (value() as readonly Json[]) : []}
            invalid={mine().length > 0}
            set={(next) => set(next.length ? next : undefined)}
          />
        )
      case "map":
        return (
          <MapEditor
            ctx={props.ctx}
            id={id}
            label={label()}
            schema={props.schema.additionalProperties as JsonSchema}
            value={value() && typeof value() === "object" && !Array.isArray(value()) ? (value() as JsonObject) : {}}
            invalid={mine().length > 0}
            set={(next) => set(Object.keys(next).length ? next : undefined)}
          />
        )
      default:
        return <span class="oxm-opt-help">{t("options.jsonOnly")}</span>
    }
  }

  const wide = () => kind() === "list" || kind() === "map"
  return (
    <div class="oxm-opt" data-changed={changed() ? "" : undefined} data-wide={wide() ? "" : undefined}>
      <div class="oxm-opt-text">
        <label class="oxm-opt-label" for={["number", "integer", "string", "mixed", "list", "map"].includes(kind()) ? id : undefined}>
          {label()}
          <Show when={props.required}>
            <span class="oxm-tag" data-tone="warn">{t("options.required")}</span>
          </Show>
          <Show when={label() !== props.name}>
            <span class="oxm-mono oxm-muted">{props.name}</span>
          </Show>
          <Show when={replaced().length > 0}>
            <span class="oxm-tag" data-tone="warn">{t("settings.overridden.tag")}</span>
          </Show>
        </label>
        <Show when={help()}>
          <span class="oxm-opt-help">{help()}</span>
        </Show>
        <Show when={overrideNote()}>
          <span class="oxm-opt-issue" data-tone="warn">{overrideNote()}</span>
        </Show>
        <For each={mine()}>
          {(issue) => (
            <span class="oxm-opt-issue" data-tone={issue.undeclared ? "warn" : undefined} role="alert">
              {issue.message}
            </span>
          )}
        </For>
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

function scalarInput(kind: string, raw: string): Json {
  if (kind === "mixed") return parseMixed(raw) ?? ""
  return (kind === "number" || kind === "integer") && raw.trim() !== "" && Number.isFinite(Number(raw)) ? Number(raw) : raw
}

/** A list of strings or numbers: one input per item, with add and remove. */
function ListEditor(props: { ctx: Context; id: string; label: string; schema: JsonSchema; value: readonly Json[]; invalid: boolean; set: (value: Json[]) => void }) {
  const ui = props.ctx.ui
  const t = props.ctx.t
  const kind = () => fieldKind(props.schema)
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
                  onChange={(event) => update(index(), scalarInput(kind(), event.currentTarget.value))}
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

/** Names the owner chooses mapped to simple values, such as per-model limits: one row per name. */
function MapEditor(props: { ctx: Context; id: string; label: string; schema: JsonSchema; value: JsonObject; invalid: boolean; set: (value: JsonObject) => void }) {
  const ui = props.ctx.ui
  const t = props.ctx.t
  const kind = () => fieldKind(props.schema)
  const [name, setName] = createSignal("")
  const rename = (from: string, to: string) => {
    const key = to.trim()
    if (!key || key === from || key in props.value) return
    props.set(Object.fromEntries(Object.entries(props.value).map(([k, v]) => [k === from ? key : k, v])))
  }
  const update = (key: string, next: Json | undefined) => {
    const copy: JsonObject = { ...props.value }
    if (next === undefined) delete copy[key]
    else copy[key] = next
    props.set(copy)
  }
  const add = () => {
    const key = name().trim()
    if (!key || key in props.value) return
    update(key, (props.schema.default ?? props.schema.enum?.[0] ?? (kind() === "number" || kind() === "integer" ? 0 : "")) as Json)
    setName("")
  }
  return (
    <div class="oxm-list-editor oxm-map-editor" id={props.id} role="group" aria-label={props.label}>
      <For each={Object.entries(props.value)}>
        {([key, item]) => (
          <div>
            <input class="oxm-input oxm-mono" value={key} aria-label={t("options.mapKey", { name: props.label })} onChange={(event) => rename(key, event.currentTarget.value)} />
            <input
              class="oxm-input"
              value={String(item)}
              aria-label={t("options.mapValue", { name: props.label, key })}
              aria-invalid={props.invalid}
              onChange={(event) => update(key, scalarInput(kind(), event.currentTarget.value))}
            />
            <ui.IconButton icon="close-small" size="small" variant="ghost" label={t("options.removeEntry", { name: props.label, key })} onClick={() => update(key, undefined)} />
          </div>
        )}
      </For>
      <div>
        <input
          class="oxm-input oxm-mono"
          value={name()}
          placeholder={t("options.mapNew")}
          aria-label={t("options.mapKey", { name: props.label })}
          onInput={(event) => setName(event.currentTarget.value)}
          onKeyDown={(event) => event.key === "Enter" && add()}
        />
        <ui.Button size="small" variant="ghost" icon="plus-small" disabled={!name().trim() || name().trim() in props.value} onClick={add}>
          {t("options.addItem")}
        </ui.Button>
      </div>
    </div>
  )
}
