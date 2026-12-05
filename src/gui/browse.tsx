import { For, Show } from "solid-js"
import { Store, type Context, type UiIconProps } from "@opencode/plugin/gui"
import { Schema } from "effect"
import type { CatalogueItem } from "../types"

const schema = Schema.Struct({
  section: Schema.Literals(["installed", "discover"]),
  layout: Schema.Literals(["list", "grid"]),
  source: Schema.String,
  generation: Schema.Literals(["v2", "desktop", "any"]),
  category: Schema.String,
  sort: Schema.Literals(["score", "downloads", "stars", "trending", "updated"]),
  status: Schema.Literals(["all", "active", "failed", "loading", "disabled", "missing", "unknown", "updates"]),
  installedSort: Schema.Literals(["configured", "name"]),
})
export const browseStore = Store.global(schema, {
  section: "installed", layout: "list", source: "opendock", generation: "v2", category: "",
  sort: "score", status: "all", installedSort: "configured",
})
export type Preferences = typeof schema.Type
export type BrowsePrefs = {
  readonly value: Preferences
  update(mutate: (draft: { -readonly [K in keyof Preferences]: Preferences[K] }) => undefined): void
}

export function Choices<T extends string>(props: {
  ctx: Context; label: string; value: T; items: readonly { value: T; label: string; icon?: UiIconProps["name"] }[]; change: (value: T) => void
}) {
  return <div class="oxm-choices" role="group" aria-label={props.label}
    onKeyDown={event => {
      const buttons = Array.from(event.currentTarget.querySelectorAll("button"))
      const index = buttons.indexOf(event.target as HTMLButtonElement)
      if (index < 0 || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return
      event.preventDefault()
      const next = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 :
        (index + (event.key === "ArrowRight" ? 1 : -1) + buttons.length) % buttons.length
      const target = buttons[next]
      target?.focus()
      target?.click()
    }}>
    <For each={props.items}>{item =>
      <button type="button" aria-pressed={item.value === props.value} onClick={() => props.change(item.value)}>
        <Show when={item.icon}>{icon => <span aria-hidden="true"><props.ctx.ui.Icon name={icon()} size="small" /></span>}</Show>
        {item.label}
      </button>}
    </For>
  </div>
}

// Only bundled host glyphs are rendered. Package metadata never supplies an image URL.
export function PluginIcon(props: { ctx: Context; name: string }) {
  const icon = (): UiIconProps["name"] => {
    const words = props.name.toLowerCase().split(/[^a-z0-9]+/)
    if (words.some(word => ["token", "quota", "usage"].includes(word))) return "window-analytics"
    if (words.some(word => ["search", "finder"].includes(word))) return "magnifying-glass"
    if (words.some(word => ["git", "github", "gitlab"].includes(word))) return "branch"
    if (words.includes("terminal") || words.includes("shell")) return "terminal"
    if (words.includes("theme")) return "photo"
    if (words.some(word => ["context", "memory", "memsearch", "dcp", "supermemory", "context7"].includes(word))) return "brain"
    if (words.some(word => ["agent", "agents", "session", "sessions"].includes(word))) return "sessions-stack"
    if (words.some(word => ["plannotator", "review", "plan"].includes(word))) return "file-document"
    return "puzzle"
  }
  return <span class="oxm-plugin-icon" aria-hidden="true"><props.ctx.ui.Icon name={icon()} size="large" /></span>
}

export function StateMessage(props: { ctx: Context; text: string; busy?: boolean; error?: boolean; action?: string; run?: () => void }) {
  return <div class="oxm-empty" role={props.error ? "alert" : "status"} data-tone={props.error ? "danger" : undefined}>
    <Show when={props.busy}><props.ctx.ui.Loader size="small" /></Show>
    {props.text}
    <Show when={props.run}><props.ctx.ui.Button size="small" variant="ghost" onClick={() => props.run?.()}>{props.action}</props.ctx.ui.Button></Show>
  </div>
}

export function categoryTone(item: CatalogueItem) {
  const category = [item.category, item.categoryLabel].join(" ").toLowerCase()
  if (/tool|develop|code|workflow|integration/.test(category)) return "tools"
  if (/design|appearance|theme|interface/.test(category)) return "appearance"
  if (/memory|context|model|agent/.test(category)) return "intelligence"
  return "other"
}
