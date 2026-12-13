/** @jsxImportSource @opentui/solid */
import { Plugin } from "@opencode/plugin/tui"
import { RGBA } from "@opentui/core"
import { useKeyboard, useTerminalDimensions } from "@opentui/solid"
import { createMemo, createSignal, For, onCleanup, Show } from "solid-js"
import { guardedFetch } from "../main/guarded-fetch"
import { discover, filterEntries, fit, installed, type Entry } from "./entries"

const tabs = ["Installed", "Discover"] as const
type Tab = typeof tabs[number]

function Manager(ctx: Plugin.Context, close: () => void) {
  const previous = ctx.renderer.currentFocusedRenderable
  const release = ctx.keymap.mode.push("extension-manager.browse")
  previous?.blur()
  const lifetime = new AbortController()
  const stop = lifetime.signal
  const theme = ctx.theme
  const dimensions = useTerminalDimensions()
  const tall = () => dimensions().height >= 28
  const pad = () => dimensions().width >= 90 ? 3 : 1
  const width = () => dimensions().width - 2 * pad()
  const split = () => width() >= 88 && dimensions().height >= 20
  const [tab, change] = createSignal<Tab>("Installed")
  const [query, filter] = createSignal("")
  const [search, searching] = createSignal(false)
  const [detail, expand] = createSignal(false)
  const [position, select] = createSignal(0)
  const [server, setServer] = createSignal<Entry[]>([])
  const [catalogue, setCatalogue] = createSignal<Entry[]>([])
  const [serverNote, serverStatus] = createSignal("")
  const [catalogueNote, catalogueStatus] = createSignal("")
  const local = () => tab() === "Installed"
  const rows = createMemo(() => filterEntries(local() ? server() : catalogue(), query()))
  const current = () => Math.max(0, Math.min(position(), rows().length - 1))
  const item = () => rows()[current()]
  const offline = process.env.NPM_CONFIG_OFFLINE === "true"
  const canLoad = () => !local() && !offline && !catalogue().length
  const native = ctx.keymap.commands().some(c => c.id === "plugins.list")
  let pending = false
  let dirty = false
  let loading = false

  async function refresh() {
    if (pending) { dirty = true; return }
    pending = true
    serverStatus("Reading server plugins…")
    try {
      const location = ctx.location ?? ctx.data.location.default()
      const result = await ctx.client.plugin.list({ location }, { signal: AbortSignal.any([stop, AbortSignal.timeout(15000)]) })
      if (stop.aborted) return
      if (!result.data) throw new Error()
      setServer(installed(result.data))
      serverStatus("")
    } catch {
      if (!stop.aborted) serverStatus(server().length ? "Showing previous results  ·  R Retry" : "Server unavailable  ·  R Retry")
    } finally {
      pending = false
      if (dirty && !stop.aborted) { dirty = false; void refresh() }
    }
  }
  async function load() {
    if (loading || offline || local()) return
    loading = true
    catalogueStatus("Reading OpenDock…")
    try {
      const results = await discover(ctx.app.version, stop, guardedFetch())
      if (!stop.aborted) { setCatalogue(results); catalogueStatus("") }
    } catch {
      if (!stop.aborted) catalogueStatus(catalogue().length ? "Showing previous results  ·  R Retry" : "OpenDock unavailable  ·  R Retry")
    } finally { loading = false }
  }
  onCleanup(ctx.data.on("plugin.updated", () => void refresh()))
  onCleanup(() => {
    lifetime.abort()
    release()
    if (previous && !previous.isDestroyed && !ctx.renderer.currentFocusedRenderable) previous.focus()
  })
  void refresh()

  function plugins() {
    if (!native || search()) return
    close()
    ctx.keymap.dispatch("plugins.list")
  }
  const remembered = new Map<Tab, { query: string; position: number }>()
  function choose(next: Tab) {
    if (search()) return
    remembered.set(tab(), { query: query(), position: current() })
    change(next)
    filter(remembered.get(next)?.query ?? "")
    select(remembered.get(next)?.position ?? 0)
    expand(false)
  }
  const cycle = () => choose(local() ? "Discover" : "Installed")
  function back() {
    if (search()) searching(false)
    else if (detail()) expand(false)
    else if (query()) { filter(""); select(0) }
    else close()
  }
  function enter() {
    if (search()) searching(false)
    else if (canLoad()) void load()
    else if (item()) expand(!detail())
  }
  const reload = () => local() ? void refresh() : void load()
  function move(n: number) { select(Math.max(0, Math.min(rows().length - 1, current() + n))) }
  const stride = () => tall() ? 2 : 1
  const capacity = () => Math.max(1, Math.floor((dimensions().height - (tall() ? 11 : 6) - (!split() ? 3 : 0)) / stride()))
  const offset = () => Math.max(0, Math.min(rows().length - capacity(), current() - Math.floor(capacity() / 2)))
  useKeyboard(key => {
    if (stop.aborted || key.defaultPrevented) return
    if (key.name === "escape") back()
    else if (key.ctrl || key.meta || search()) return
    else if (key.name === "tab" || key.name === "right" || key.name === "left") cycle()
    else if (key.name === "return") enter()
    else if (key.name === "n" && native) plugins()
    else if (key.name === "r") reload()
    else if (key.name === "up" || key.name === "down") move(key.name === "up" ? -1 : 1)
    else if (key.name === "home" || key.name === "end") select(key.name === "home" ? 0 : Math.max(0, rows().length - 1))
    else if (key.name === "pageup" || key.name === "pagedown") move((key.name === "pageup" ? -1 : 1) * capacity())
    else if (key.sequence === "/") { expand(false); searching(true) }
    else return
    key.preventDefault()
    key.stopPropagation()
  })
  const primary = () => theme.text.action.primary.base
  const background = createMemo(() => {
    const [r, g, b] = theme.background.base.toInts()
    return RGBA.fromInts(r, g, b)
  })
  const source = () => local() ? serverNote() || "Server Plugins" : catalogueNote() || (offline ? "OpenDock  ·  Offline" : "OpenDock")
  const empty = () => local() || catalogue().length
    ? query() ? "No matching extensions" : serverNote() || "No external plugins reported by the server"
    : offline ? "Catalogue access is disabled in offline mode."
    : "Press Enter to load the public OpenDock catalogue. Search stays local."
  const roomy = () => split() || (detail() && dimensions().height >= 20)
  const side = () => split() && !detail() ? Math.min(60, Math.floor(width() * .4)) : width()
  const rowWidth = () => width() - (split() ? side() + 2 : 0)
  const [hover, highlight] = createSignal<number>()
  return <box id="extension-manager.browse" position="absolute" top={0} left={0} width="100%" height="100%"
    backgroundColor={background()} zIndex={3000} overflow="hidden"
    onMouseDown={e => e.stopPropagation()} onMouseUp={e => e.stopPropagation()}>
    <box backgroundColor={theme.background.raised.base} paddingLeft={pad()} paddingRight={pad()}
      paddingTop={tall() ? 1 : 0} paddingBottom={tall() ? 1 : 0}>
      <box height={1} flexDirection="row" justifyContent="space-between">
        <text fg={primary()}>Extension Manager</text>
        <Show when={native && !search() && width() >= 44}>
          <text selectable={false} fg={theme.text.muted} onMouseUp={e => { if (!e.button && !e.isDragging) plugins() }}>N Native Plugins</text>
        </Show>
        <text selectable={false} fg={theme.text.base} onMouseUp={e => { if (!e.button && !e.isDragging) back() }}>Esc Back</text>
      </box>
      <box height={1} marginTop={tall() ? 1 : 0}>
        <Show when={search()} fallback={
          <text selectable={false} fg={theme.text.muted} onMouseUp={e => { if (!e.button && !e.isDragging) { expand(false); searching(true) } }}>
            {fit(query() ? "Filter  " + query() : "/ Search extensions", width())}
          </text>
        }>
          <input focused={true} value={query()} placeholder="Filter this tab" onInput={s => { filter(s); select(0) }} onSubmit={() => searching(false)} />
        </Show>
      </box>
    </box>
    <box paddingLeft={pad()} paddingRight={pad()} flexGrow={1} minHeight={0} overflow="hidden">
      <box flexDirection="row" height={1} marginTop={tall() ? 1 : 0} onMouseScroll={e => { cycle(); e.stopPropagation() }}>
        <For each={tabs}>{name =>
          <box height={1} marginRight={1} backgroundColor={tab() === name ? theme.background.raised.max : undefined}
            onMouseUp={e => { if (!e.button && !e.isDragging) choose(name) }}>
            <text selectable={false} fg={tab() === name ? primary() : theme.text.base}>{tab() === name ? "[" + name + "]" : " " + name + " "}</text>
          </box>
        }</For>
      </box>
      <box height={1} marginTop={tall() ? 1 : 0} flexDirection="row" justifyContent="space-between">
        <text fg={theme.text.muted}>{fit(source(), width() - 10)}</text>
        <text fg={theme.text.muted}>{rows().length ? (current() + 1) + " / " + rows().length : ""}</text>
      </box>
      <box marginTop={1} flexGrow={1} minHeight={0} flexDirection={split() ? "row" : "column"} overflow="hidden"
        onMouseScroll={e => { move(e.scroll?.direction === "up" ? -1 : 1); e.stopPropagation() }}>
        <Show when={item()} fallback={<text fg={theme.text.base}>{empty()}</text>}>
          <Show when={!detail()}>
            <box width={rowWidth()} height={split() ? "100%" : capacity() * stride()} overflow="hidden">
              <For each={rows().slice(offset(), offset() + capacity())}>{(row, i) => {
                const selected = () => offset() + i() === current()
                return <box height={stride()} flexDirection="row" justifyContent="space-between" paddingRight={1}
                  backgroundColor={selected() ? theme.background.raised.max : hover() === i() ? theme.background.raised.high : undefined}
                  onMouseOver={() => highlight(i())} onMouseOut={() => highlight(undefined)}
                  onMouseUp={e => {
                    if (e.button || e.isDragging || search()) return
                    if (selected()) expand(true)
                    else select(offset() + i())
                  }}>
                  <box>
                    <text selectable={false} fg={selected() ? primary() : theme.text.base}>{(selected() ? " › " : "   ") + fit(row.title, rowWidth() - 16)}</text>
                    <Show when={tall()}><text selectable={false} fg={theme.text.muted}>{"   " + fit(row.subtitle, rowWidth() - 16)}</text></Show>
                  </box>
                  <text selectable={false} fg={theme.text.muted}>{row.status}</text>
                </box>
              }}</For>
            </box>
          </Show>
          <box width={side()} marginLeft={split() && !detail() ? 2 : 0} backgroundColor={theme.background.raised.base}
            paddingLeft={1} paddingRight={1} paddingTop={roomy() ? 1 : 0} gap={roomy() ? 1 : 0} overflow="hidden">
            <text fg={primary()}>{fit(item()!.title + "  ·  " + item()!.status, side() - 2)}</text>
            <text fg={theme.text.muted}>{detail() ? item()!.subtitle : fit(item()!.subtitle, side() - 2)}</text>
            <text fg={theme.text.base}>{item()!.description}</text>
            <Show when={split() || detail()}>
              <text fg={theme.text.muted}>{local() ? "Manage TUI plugins with /plugins." : "Use Desktop for package changes."}</text>
            </Show>
          </box>
        </Show>
      </box>
    </box>
    <box height={1} flexDirection="row" justifyContent="space-between" paddingLeft={pad()} paddingRight={pad()}
      backgroundColor={theme.background.raised.high}>
      <text selectable={false} fg={primary()} onMouseUp={e => { if (!e.button && !e.isDragging) enter() }}>
        {search() ? "Enter Results" : canLoad() ? "Enter Load Catalogue" : item() ? detail() ? "Enter List" : "Enter Details" : ""}
      </text>
      <Show when={!search()}>
        <text selectable={false} onMouseUp={e => { if (!e.button && !e.isDragging) cycle() }}>Tab Switch</text>
        <Show when={width() >= 42 && (local() || !offline)}>
          <text selectable={false} onMouseUp={e => { if (!e.button && !e.isDragging) reload() }}>R Refresh</text>
        </Show>
      </Show>
    </box>
  </box>
}

export default Plugin.define({
  id: "extension-manager",
  setup(ctx) {
    const [visible, show] = createSignal(false)
    const close = () => { show(false) }
    const remove = ctx.ui.slot({ append: "app", render: () => <Show when={visible()} keyed>{_ => Manager(ctx, close)}</Show> })
    ctx.keymap.layer(() => ({ mode: "global", commands: [{
      id: "extension-manager.open", title: "Extension Manager", group: "System", palette: true,
      description: "Browse installed extensions and discover plugins", slash: { name: "extensions", aliases: ["extension-manager"] },
      run: () => { show(true) },
    }] }))
    return () => { close(); remove() }
  },
})
