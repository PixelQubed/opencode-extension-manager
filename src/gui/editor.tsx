/**
 * One editable settings value, wherever it is stored: a plugin's inline options or one scope of its own settings
 * file. The draft is one JSON text, so the form and the JSON editor never disagree. Hidden values stay hidden
 * unless the owner shows them; a preview shows the change before it is saved; earlier values can be restored.
 */
import { For, Show, createEffect, createMemo, createSignal, on } from "solid-js"
import type { Context } from "@opencode/plugin/gui"
import { deepDefaults } from "../core/descriptor"
import { type Issue, type Json, type JsonSchema, MASK, mask, parseOptions, validate } from "../core/options"
import { relativeTime } from "./format"
import { fieldKind, hiddenProperty, pointer, same, withValue } from "./option-fields"
import { Group, type Override } from "./schema-form"

export interface EditorProps {
  readonly ctx: Context
  readonly busy: boolean
  readonly schema?: JsonSchema
  /** The value as saved, secrets masked; undefined when nothing is saved. */
  readonly saved: Json | undefined
  readonly secrets: number
  readonly inherited?: Json
  readonly inheritsScope?: boolean
  /** Settings that files read later set again, with where; the form marks them so they do not read as in effect. */
  readonly overrides?: readonly Override[]
  readonly history: readonly { readonly at: number; readonly value: Json | undefined }[]
  /**
   * Whether settings the schema does not declare block a save. A plugin's own file may hold settings older or
   * newer versions read; they are kept and only warned about.
   */
  readonly strictUndeclared: boolean
  /** Open the JSON editor without a form, for example when nothing describes the settings. */
  readonly jsonFirst?: boolean
  /**
   * Reset to defaults writes the schema's defaults (inline options, which the plugin receives exactly as written),
   * or removes the declared settings so the plugin falls back to its own (a settings file).
   */
  readonly resetWritesDefaults: boolean
  readonly jsonLabel: string
  readonly removeLabel: string
  readonly reveal: () => Promise<Json | undefined>
  readonly save: (value: Json | null) => Promise<void>
  readonly remove: () => Promise<void>
}

const text = (value: Json | undefined) => (value === undefined ? "" : JSON.stringify(value, null, 2))

export function Editor(props: EditorProps) {
  const { ctx } = props
  const ui = ctx.ui
  const t = ctx.t
  const [draft, setDraft] = createSignal(text(props.saved))
  const [revealed, setRevealed] = createSignal(false)
  // A reload (after a save or a refused save) replaces the draft with what is saved now.
  createEffect(on(() => props.saved, (saved) => {
    setDraft(text(saved))
    setRevealed(false)
  }, { defer: true }))

  const parsed = createMemo(() => parseOptions(draft()))
  const check = createMemo(() => {
    const value = parsed().value
    return value ? validate(value, props.schema) : undefined
  })
  const issues = (): readonly Issue[] => check()?.issues ?? []
  const blocking = () => issues().filter((issue) => props.strictUndeclared || !issue.undeclared)
  const hasForm = () => !props.jsonFirst && Boolean(props.schema && fieldKind({ ...props.schema, type: "object" }) === "object")
  const changed = () => Boolean(parsed().value) && !same(parsed().value, props.saved ?? {})
  const valid = () => Boolean(parsed().value) && blocking().length === 0
  const before = () => text(props.saved) || "{}"
  const after = () => {
    const value = parsed().value
    return value ? text(mask(value, props.schema).masked) : ""
  }
  const defaults = () => deepDefaults(props.schema)

  function set(path: readonly string[], value: Json | undefined) {
    const current = parsed().value
    if (current) setDraft(text(withValue(current, path, value)))
  }

  /** Keeps what the form does not manage (the `$schema` pointer, undeclared settings) and resets the rest. */
  function resetAll() {
    const current = parsed().value ?? {}
    const declared = props.schema?.properties ?? {}
    const kept = Object.fromEntries(Object.entries(current).filter(([key]) => key.startsWith("$") || !(key in declared)))
    const base = props.resetWritesDefaults ? Object.fromEntries(Object.entries(declared).flatMap(([key, property]) => (property.default !== undefined ? [[key, property.default]] : []))) : {}
    setDraft(text({ ...kept, ...base } as Json))
  }

  /**
   * Puts an earlier value in the draft. An earlier "nothing saved" keeps the `$schema` pointer, as Reset does;
   * hidden values in it stay placeholders and are restored from the file on save.
   */
  function restore(earlier: Json | undefined) {
    const pointers = Object.fromEntries(Object.entries(parsed().value ?? {}).filter(([key]) => key.startsWith("$")))
    const value = earlier && typeof earlier === "object" && !Array.isArray(earlier) ? earlier : {}
    setDraft(text({ ...pointers, ...value } as Json))
  }

  /** Issues the form cannot place next to a field: undeclared settings, or anything under a JSON-only part. */
  const looseIssues = createMemo(() => {
    const placed = new Set<string>()
    const walk = (properties: Readonly<Record<string, JsonSchema>> | undefined, path: string[]) => {
      for (const [key, property] of Object.entries(properties ?? {})) {
        const at = [...path, key]
        const kind = fieldKind(property)
        if (kind === "object") walk(property.properties, at)
        else if (kind !== "json" && !hiddenProperty(key, property, undefined)) placed.add(pointer(at))
      }
    }
    if (hasForm()) walk(props.schema!.properties, [])
    return issues().filter((issue) => ![...placed].some((path) => issue.path === path || issue.path.startsWith(`${path}/`)))
  })

  return (
    <div class="oxm-options">
      <div class="oxm-toolbar">
        <Show when={props.secrets > 0 && !revealed()}>
          <ui.Button
            size="small"
            variant="ghost"
            icon="eye"
            onClick={async () => {
              setDraft(text(await props.reveal()))
              setRevealed(true)
            }}
          >
            {ctx.plural("options.reveal", props.secrets)}
          </ui.Button>
        </Show>
        <Show when={hasForm() && Object.keys(defaults()).length > 0}>
          <ui.Button size="small" variant="ghost" icon="reset" onClick={resetAll}>
            {t("options.defaults")}
          </ui.Button>
        </Show>
        <Show when={props.history.length > 0}>
          <ui.Select
            label={t("options.history")}
            placeholder={t("options.history")}
            value={undefined}
            options={props.history.map((item, index) => ({ value: String(index), label: t("options.history.item", { when: relativeTime(item.at, Date.now(), ctx.locale.locale()) }) }))}
            onChange={(value) => restore(props.history[Number(value)]?.value)}
          />
        </Show>
        <span class="oxm-spacer" />
        <ui.Button size="small" variant="ghost" disabled={draft() === text(props.saved)} onClick={() => setDraft(text(props.saved))}>
          {t("options.discard")}
        </ui.Button>
      </div>

      <Show when={hasForm() && parsed().value}>
        <Group
          ctx={ctx}
          schema={props.schema!}
          path={[]}
          value={parsed().value!}
          saved={props.saved}
          inherited={props.inherited ?? defaults()}
          inheritsScope={props.inheritsScope}
          overrides={props.overrides}
          issues={issues()}
          set={set}
        />
      </Show>
      <Show when={hasForm() && !parsed().value}>
        <div class="oxm-banner" data-tone="warn">{t("options.formPaused")}</div>
      </Show>
      <Show when={hasForm() && looseIssues().length > 0}>
        <ul class="oxm-issues">
          <For each={looseIssues()}>
            {(issue) => (
              <li data-tone={issue.undeclared && !props.strictUndeclared ? "warn" : undefined}>
                <span class="oxm-mono">{issue.path}</span> {issue.message}
                <Show when={issue.undeclared && !props.strictUndeclared}> {t("settings.kept")}</Show>
              </li>
            )}
          </For>
        </ul>
      </Show>

      <details class="oxm-advanced" open={!hasForm()}>
        <summary>{hasForm() ? t("options.advanced") : props.jsonLabel}</summary>
        <div class="oxm-form">
          <textarea
            class="oxm-textarea oxm-mono"
            spellcheck={false}
            rows={10}
            value={draft()}
            aria-label={props.jsonLabel}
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

      <div class="oxm-editor-actions">
        <Show when={props.saved !== undefined}>
          <ui.Button variant="ghost" disabled={props.busy} onClick={() => void props.remove()}>
            {props.removeLabel}
          </ui.Button>
        </Show>
        <span class="oxm-spacer" />
        <ui.Button variant="contrast" busy={props.busy} disabled={props.busy || !changed() || !valid()} onClick={() => void props.save(parsed().value!)}>
          {t("options.save")}
        </ui.Button>
      </div>
    </div>
  )
}
