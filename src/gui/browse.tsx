/**
 * Shared browsing parts: saved preferences, segmented controls, plugin icons, tags and state messages.
 *
 * Visual language follows Settings › Extensions: pill tabs, a section heading with its actions on the right, and
 * one bordered card holding the rows. Colours come from the host's theme tokens only.
 */
import { For, Show } from "solid-js"
import { Store, type Context, type UiIconProps, type UiMenuEntry } from "@opencode/plugin/gui"
import { Schema } from "effect"
import type { CatalogueItem, Category } from "../types"
import { createLookup } from "./lookup"
import type { Model } from "./model"

export const STATUS_FILTERS = ["all", "active", "disabled", "failed"] as const
export type StatusFilter = (typeof STATUS_FILTERS)[number]

const schema = Schema.Struct({
  section: Schema.Literals(["installed", "discover"]),
  layout: Schema.Literals(["list", "grid"]),
  source: Schema.String,
  generation: Schema.Literals(["v2", "desktop", "any"]),
  category: Schema.String,
  sort: Schema.Literals(["score", "downloads", "stars", "trending", "updated"]),
  // A string, so a value saved by an earlier version (`loading`, `updates`…) still decodes; see statusFilter().
  status: Schema.String,
  installedSort: Schema.Literals(["configured", "name"]),
  // Discover only: which results to show by whether they are already configured. Missing in older saves, so it takes its default.
  discoverInstalled: Schema.Literals(["all", "hide", "only"]),
})
export const browseStore = Store.global(schema, {
  section: "installed", layout: "list", source: "opendock", generation: "v2", category: "",
  sort: "score", status: "all", installedSort: "configured", discoverInstalled: "all",
})
export type Preferences = typeof schema.Type
export type BrowsePrefs = {
  readonly value: Preferences
  update(mutate: (draft: { -readonly [K in keyof Preferences]: Preferences[K] }) => undefined): void
}

/** The saved status filter, with anything no longer offered read as All. */
export const statusFilter = (saved: string): StatusFilter => ((STATUS_FILTERS as readonly string[]).includes(saved) ? (saved as StatusFilter) : "all")

/** A row of pill buttons, as the native Extensions tabs; arrow keys move between them. */
export function Segmented<T extends string>(props: {
  ctx: Context
  label: string
  value: T
  items: readonly { value: T; label: string; icon?: UiIconProps["name"]; glyph?: import("solid-js").JSX.Element; count?: number; iconOnly?: boolean }[]
  change: (value: T) => void
  role?: "tablist" | "group"
}) {
  const Icon = props.ctx.ui.Icon
  return (
    <div
      class="oxm-segmented"
      role={props.role ?? "group"}
      aria-label={props.label}
      onKeyDown={(event) => {
        const buttons = Array.from(event.currentTarget.querySelectorAll("button"))
        const index = buttons.indexOf(event.target as HTMLButtonElement)
        if (index < 0 || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return
        event.preventDefault()
        const next =
          event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 : (index + (event.key === "ArrowRight" ? 1 : -1) + buttons.length) % buttons.length
        const root = event.currentTarget
        buttons[next]?.click()
        // The change can render the buttons again; keep the focus on the chosen one.
        requestAnimationFrame(() => root.querySelectorAll("button")[next]?.focus())
      }}
    >
      <For each={props.items}>
        {(item) => (
          <button
            type="button"
            role={props.role === "tablist" ? "tab" : undefined}
            aria-selected={props.role === "tablist" ? item.value === props.value : undefined}
            aria-pressed={props.role === "tablist" ? undefined : item.value === props.value}
            aria-label={item.iconOnly ? item.label : undefined}
            title={item.iconOnly ? item.label : undefined}
            tabIndex={item.value === props.value ? 0 : -1}
            onClick={() => props.change(item.value)}
          >
            <Show when={item.icon}>{(icon) => <Icon name={icon()} size="small" />}</Show>
            {item.glyph}
            <Show when={!item.iconOnly}>{item.label}</Show>
            <Show when={item.count !== undefined}>
              <span class="oxm-count">{item.count}</span>
            </Show>
          </button>
        )}
      </For>
    </div>
  )
}

/** Four tiles: the grid layout. The host's icon set has no plain grid glyph, so it is drawn here. */
export function GridGlyph() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.25" aria-hidden="true">
      <rect x="2.5" y="2.5" width="4.5" height="4.5" rx="1" />
      <rect x="9" y="2.5" width="4.5" height="4.5" rx="1" />
      <rect x="2.5" y="9" width="4.5" height="4.5" rx="1" />
      <rect x="9" y="9" width="4.5" height="4.5" rx="1" />
    </svg>
  )
}

/**
 * The view icon: a closed eye that opens while the pointer is anywhere on the card. It is only a picture: the whole card
 * opens the details when clicked (and the name is the keyboard's way in). The host's icon set has no closed eye, so both
 * are drawn here; see styles.ts, `.oxm-eye`.
 */
export function EyeIcon() {
  return (
    <span class="oxm-eye" aria-hidden="true">
      <svg width="18" height="18" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round">
        <g class="oxm-eye-shut">
          <path d="M2 7.2c1.6 2.6 3.7 3.8 6 3.8s4.4-1.2 6-3.8" />
          <path d="M4.2 9.9 3.2 11.4M8 11v1.8M11.8 9.9l1 1.5" />
        </g>
        <g class="oxm-eye-open">
          <path d="M1.5 8c1.7-3 3.9-4.5 6.5-4.5s4.8 1.5 6.5 4.5c-1.7 3-3.9 4.5-6.5 4.5S3.2 11 1.5 8Z" />
          <circle cx="8" cy="8" r="1.9" />
        </g>
      </svg>
    </span>
  )
}

/**
 * The eye as the card's more-options menu. The picture is the eye above; the host's own menu button lies over it, invisible,
 * so it opens the menu, takes the keyboard focus and is named for assistive technology. (The host's icon set has no closed
 * eye to give its button, which is why the picture is drawn here.)
 */
export function EyeMenu(props: { ctx: Context; label: string; items: readonly UiMenuEntry[] }) {
  const Menu = props.ctx.ui.Menu
  return (
    <span class="oxm-eye-menu">
      <EyeIcon />
      <Menu label={props.label} items={props.items} placement="bottom-end" />
    </span>
  )
}

/**
 * The update icon: a plain amber arrow, no box and no glow, with a thickening running down its shaft and into its head
 * over and over, as if it were downloading. The label is its tooltip and accessible name; clicking it starts the update.
 */
export function UpdateIcon(props: { label: string; disabled?: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      class="oxm-update"
      aria-label={props.label}
      title={props.label}
      disabled={props.disabled}
      onClick={(event) => {
        event.stopPropagation()
        props.onClick()
      }}
    >
      <svg width="18" height="18" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <g class="oxm-dl-shaft" fill="currentColor" stroke="none">
          <rect x="7.1" y="1.8" width="1.8" height="2.2" rx="0.9" />
          <rect x="7.1" y="3.9" width="1.8" height="2.2" rx="0.9" />
          <rect x="7.1" y="6" width="1.8" height="2.2" rx="0.9" />
          <rect x="7.1" y="8.1" width="1.8" height="2.2" rx="0.9" />
        </g>
        <path class="oxm-dl-head" d="M4.8 8.4 8 11.6l3.2-3.2" />
      </svg>
    </button>
  )
}

/** Moves the card's pointer position into `--mx` and `--my` (−1 to 1), which the glow's shadows follow for a little depth. */
export function trackPointer(event: PointerEvent) {
  const card = event.currentTarget as HTMLElement
  const box = card.getBoundingClientRect()
  if (box.width === 0 || box.height === 0) return
  card.style.setProperty("--mx", String(Math.max(-1, Math.min(1, ((event.clientX - box.left) / box.width - 0.5) * 2)).toFixed(2)))
  card.style.setProperty("--my", String(Math.max(-1, Math.min(1, ((event.clientY - box.top) / box.height - 0.5) * 2)).toFixed(2)))
}

export function releasePointer(event: PointerEvent) {
  const card = event.currentTarget as HTMLElement
  card.style.removeProperty("--mx")
  card.style.removeProperty("--my")
}

/**
 * Opens a card on a click anywhere on it that is not a control of its own. A click that ends a text selection, or that
 * comes from a menu or dialog drawn elsewhere on the page, does nothing.
 */
export function openOnClick(open: () => void) {
  return (event: MouseEvent) => {
    const target = event.target as Element | null
    if (!target || !(event.currentTarget as Element).contains(target)) return
    if (window.getSelection()?.toString()) return
    if (target.closest("button, a, input, label, select, textarea, [role='switch'], [role='menu'], [role='menuitem'], [data-oxm-stop]")) return
    open()
  }
}

/** The earlier name, kept for the report dialog. */
export const Choices = Segmented

/** A section heading with its actions on the right, as "Available to all projects" on the native page. */
export function SectionHead(props: { title: string; detail?: string; children?: import("solid-js").JSX.Element }) {
  return (
    <div class="oxm-section-head">
      <div class="oxm-section-title">
        <h3>{props.title}</h3>
        <Show when={props.detail}>
          <span class="oxm-muted">{props.detail}</span>
        </Show>
      </div>
      <Show when={props.children}>
        <div class="oxm-section-actions">{props.children}</div>
      </Show>
    </div>
  )
}

const CATEGORY_ICONS: Record<string, UiIconProps["name"]> = {
  auth: "lock",
  memory: "brain",
  mcp: "mcp",
  git: "branch",
  agents: "sessions-stack",
  tools: "console",
  lsp: "code",
  observability: "window-analytics",
  providers: "providers",
  notify: "notifications",
  ui: "appearance",
  infra: "server",
  testing: "checklist",
}

/** One of the host's avatar colours per category, so a category keeps its colour across views and themes. */
const CATEGORY_TONES: Record<string, string> = {
  auth: "orange",
  memory: "purple",
  mcp: "cyan",
  git: "red",
  agents: "blue",
  tools: "gray",
  lsp: "cyan",
  observability: "green",
  providers: "yellow",
  notify: "pink",
  ui: "pink",
  infra: "gray",
  testing: "green",
}

/**
 * One chip per category, in the category's colour (the same colour as the line on its boxes), with how many plugins it
 * holds. Picking one narrows Discover to it; "All" clears it. A row that scrolls sideways rather than wrapping.
 */
export function CategoryStrip(props: { label: string; all: string; value: string; categories: readonly Category[]; change: (value: string) => void }) {
  const chips = () => [
    { id: "", label: props.all, tone: undefined as string | undefined, count: undefined as number | undefined },
    ...props.categories.map((category) => ({ id: category.id, label: category.label, tone: CATEGORY_TONES[category.id] ?? "gray", count: category.count as number | undefined })),
  ]
  return (
    <div class="oxm-chips" role="group" aria-label={props.label}>
      <For each={chips()}>
        {(chip) => (
          <button type="button" class="oxm-chip" data-tone={chip.tone} aria-pressed={chip.id === props.value} onClick={() => props.change(chip.id)}>
            {chip.label}
            <Show when={chip.count !== undefined}>
              <span class="oxm-count">{chip.count}</span>
            </Show>
          </button>
        )}
      </For>
    </div>
  )
}

/** The category id of an item: OpenDock's own id, or the label of an added source matched to one. */
export function categoryOf(item: Pick<CatalogueItem, "category" | "categoryLabel">): string {
  if (item.category && CATEGORY_ICONS[item.category]) return item.category
  const label = item.categoryLabel.toLowerCase()
  const found = Object.keys(CATEGORY_ICONS).find((id) => label.includes(id))
  return found ?? ""
}

export const categoryTone = (item: Pick<CatalogueItem, "category" | "categoryLabel">) => CATEGORY_TONES[categoryOf(item)] ?? "gray"

/** A glyph for a plugin without its own icon: its category's, else a guess from its name, else a puzzle piece. */
export function fallbackIcon(name: string, category = ""): UiIconProps["name"] {
  if (CATEGORY_ICONS[category]) return CATEGORY_ICONS[category]
  const words = name.toLowerCase().split(/[^a-z0-9]+/)
  if (words.some((word) => ["token", "quota", "usage", "cost", "metrics"].includes(word))) return "window-analytics"
  if (words.some((word) => ["auth", "oauth", "login"].includes(word))) return "lock"
  if (words.some((word) => ["git", "github", "gitlab"].includes(word))) return "branch"
  if (words.some((word) => ["terminal", "shell"].includes(word))) return "terminal"
  if (words.some((word) => ["theme", "themes", "ui"].includes(word))) return "appearance"
  if (words.some((word) => ["memory", "context", "context7", "dcp"].includes(word))) return "brain"
  if (words.some((word) => ["agent", "agents", "session", "sessions"].includes(word))) return "sessions-stack"
  if (words.some((word) => ["mcp"].includes(word))) return "mcp"
  return "puzzle"
}

/**
 * A plugin's icon tile. The image, when the package declares one, comes from the main process as a validated
 * `data:` URL; this window never requests an image address itself.
 */
export function PluginIcon(props: { ctx: Context; model: Model; name: string; version?: string; category?: string; size?: "small" | "large" | "huge" }) {
  const image = createLookup(
    () => (props.name && !props.name.includes(":") ? { name: props.name, version: props.version ?? "" } : undefined),
    (key) => props.model.icon(key.name, key.version),
  )
  return (
    <span class="oxm-icon" data-size={props.size ?? "small"} aria-hidden="true">
      <Show when={image()} fallback={<props.ctx.ui.Icon name={fallbackIcon(props.name, props.category)} size={props.size === "large" || props.size === "huge" ? "large" : "normal"} />}>
        {(src) => <img src={src()} alt="" draggable={false} />}
      </Show>
    </span>
  )
}

/** A short coloured tag; `title` carries the evidence behind it. */
export function Tag(props: { tone?: string; title?: string; children: import("solid-js").JSX.Element }) {
  return (
    <span class="oxm-tag" data-tone={props.tone ?? "neutral"} title={props.title}>
      {props.children}
    </span>
  )
}

export function StateMessage(props: { ctx: Context; text: string; busy?: boolean; error?: boolean; action?: string; run?: () => void }) {
  return (
    <div class="oxm-empty" role={props.error ? "alert" : "status"} data-tone={props.error ? "danger" : undefined}>
      <Show when={props.busy}>
        <props.ctx.ui.Loader size="small" />
      </Show>
      <span>{props.text}</span>
      <Show when={props.run}>
        <props.ctx.ui.Button size="small" variant="ghost" onClick={() => props.run?.()}>
          {props.action}
        </props.ctx.ui.Button>
      </Show>
    </div>
  )
}
