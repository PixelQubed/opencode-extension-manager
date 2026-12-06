/**
 * Renders a README from the tree src/core/markdown.ts reads. Every node becomes an ordinary element or a text node:
 * no README text is ever set as HTML, an image is loaded only from a safe https address (see safeImage), and a link opens only when it is clicked, through the
 * system browser, and only to a web address (see safeLink). Code blocks use the host's own code block.
 */
import { For, Show, createMemo, createSignal, type JSX } from "solid-js"
import { Dynamic } from "solid-js/web"
import type { Context } from "@opencode/plugin/gui"
import { type Block, type Inline, parseMarkdown, safeImage, safeLink } from "../core/markdown"

/** Languages the host would draw rather than show as text. */
const DRAWN = new Set(["mermaid"])

export function Markdown(props: { ctx: Context; text: string; repository?: string }) {
  const blocks = createMemo(() => parseMarkdown(props.text))
  const base = () => (props.repository ?? "").replace(/#.*$/, "").replace(/\.git$/, "")
  return (
    <div class="oxm-md">
      <Blocks ctx={props.ctx} blocks={blocks()} base={base()} />
    </div>
  )
}

function Blocks(props: { ctx: Context; blocks: readonly Block[]; base: string }) {
  return <For each={props.blocks}>{(block) => <BlockView ctx={props.ctx} block={block} base={props.base} />}</For>
}

function BlockView(props: { ctx: Context; block: Block; base: string }): JSX.Element {
  const ctx = props.ctx
  const block = props.block
  const nodes = (children: readonly Inline[]) => <Inlines ctx={ctx} nodes={children} base={props.base} />
  switch (block.type) {
    case "heading":
      return <Dynamic component={`h${Math.min(6, Math.max(1, block.level))}`}>{nodes(block.children)}</Dynamic>
    case "paragraph":
      return <p>{nodes(block.children)}</p>
    case "code":
      return <ctx.ui.Code content={block.text} language={block.lang && !DRAWN.has(block.lang) ? block.lang : undefined} />
    case "hr":
      return <hr />
    case "quote":
      return (
        <blockquote>
          <Blocks ctx={ctx} blocks={block.blocks} base={props.base} />
        </blockquote>
      )
    case "table":
      return (
        <div class="oxm-md-table">
          <table>
            <thead>
              <tr>
                <For each={block.head}>{(cell, column) => <th style={{ "text-align": block.align[column()] || undefined }}>{nodes(cell)}</th>}</For>
              </tr>
            </thead>
            <tbody>
              <For each={block.rows}>
                {(row) => (
                  <tr>
                    <For each={row}>{(cell, column) => <td style={{ "text-align": block.align[column()] || undefined }}>{nodes(cell)}</td>}</For>
                  </tr>
                )}
              </For>
            </tbody>
          </table>
        </div>
      )
    case "list": {
      const items = (
        <For each={block.items}>
          {(item) => (
            <li>
              <Show when={item.task !== undefined}>
                <input type="checkbox" class="oxm-md-task" checked={item.task} disabled aria-label={item.task ? ctx.t("readme.done") : ctx.t("readme.open")} />
              </Show>
              {/* A one-paragraph item shows its text directly, as a tight list does. */}
              <Show when={item.blocks.length === 1 && item.blocks[0]!.type === "paragraph"} fallback={<Blocks ctx={ctx} blocks={item.blocks} base={props.base} />}>
                {nodes((item.blocks[0] as Extract<Block, { type: "paragraph" }>).children)}
              </Show>
            </li>
          )}
        </For>
      )
      return block.ordered ? <ol start={block.start === 1 ? undefined : block.start}>{items}</ol> : <ul>{items}</ul>
    }
  }
}

function Inlines(props: { ctx: Context; nodes: readonly Inline[]; base: string }) {
  return <For each={props.nodes}>{(node) => <InlineView ctx={props.ctx} node={node} base={props.base} />}</For>
}

function InlineView(props: { ctx: Context; node: Inline; base: string }): JSX.Element {
  const ctx = props.ctx
  const node = props.node
  const children = (nodes: readonly Inline[]) => <Inlines ctx={ctx} nodes={nodes} base={props.base} />
  switch (node.type) {
    case "text":
      return <>{node.text}</>
    case "code":
      return <code>{node.text}</code>
    case "strong":
      return <strong>{children(node.children)}</strong>
    case "em":
      return <em>{children(node.children)}</em>
    case "del":
      return <del>{children(node.children)}</del>
    case "break":
      return <br />
    case "image":
      return <ReadmeImage ctx={ctx} alt={node.alt} src={node.src} base={props.base} />
    case "link": {
      const href = safeLink(node.href, props.base)
      if (!href) return <span title={node.href}>{children(node.children)}</span>
      const open = () => ctx.system.openExternal(href)
      return (
        <a
          class="oxm-md-link"
          role="link"
          tabIndex={0}
          title={href}
          onClick={(event) => {
            event.preventDefault()
            open()
          }}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return
            event.preventDefault()
            open()
          }}
        >
          {children(node.children)}
        </a>
      )
    }
  }
}

/**
 * A README image. It is loaded only from an address safeImage allows, without a referrer, and lazily as it scrolls into
 * view (the host may still send the image host's own cookies, which a plain image request cannot avoid); when it cannot be loaded (blocked, missing, not an image) the placeholder with its
 * alternative text stays, so nothing is lost.
 */
function ReadmeImage(props: { ctx: Context; alt: string; src: string; base: string }) {
  const url = () => safeImage(props.src, props.base)
  const [failed, setFailed] = createSignal(false)
  const [loaded, setLoaded] = createSignal(false)
  const placeholder = () => (props.alt ? props.ctx.t("readme.image", { alt: props.alt }) : props.ctx.t("readme.imageUntitled"))
  return (
    <Show
      when={url() && !failed()}
      fallback={
        <span class="oxm-md-image" title={props.src || undefined}>
          {placeholder()}
        </span>
      }
    >
      <img
        class="oxm-md-img"
        data-loaded={loaded() ? "" : undefined}
        src={url()}
        alt={props.alt}
        title={props.alt || undefined}
        loading="lazy"
        decoding="async"
        referrerpolicy="no-referrer"
        draggable={false}
        onLoad={() => setLoaded(true)}
        onError={() => setFailed(true)}
      />
    </Show>
  )
}
