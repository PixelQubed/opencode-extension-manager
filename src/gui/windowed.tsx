/**
 * A windowed list for Discover, where infinite scroll can pile up thousands of rows.
 *
 * The items are cut into chunks. A chunk far from the viewport is replaced by an empty box of the height it last had, and
 * is drawn again when it comes near, so the page keeps the same scroll length while only the rows near the viewport
 * exist. That also keeps their icons from being requested until they are about to be seen. Chunks are measured rather
 * than assumed, so list and grid layouts, wrapped tags and any width all work the same way.
 *
 * In the grid each chunk is a grid of its own, so its size is a whole number of rows (see `chunkSizeFor`); the column
 * count is read from the width of the results box, so a wide page does not end every chunk in a row with holes in it.
 *
 * Rows outside the window are not in the page: browser find and assistive technology reach only what is drawn.
 */
import { For, Show, createEffect, createMemo, createSignal, on, onCleanup, onMount, type JSX } from "solid-js"
import { CARD_PROPERTY, cardMin, chunkCount, chunkOf, chunkSizeFor, gridColumns, measured, placeholderHeight } from "./chunks"

/** How far outside the viewport a chunk is still drawn. */
const MARGIN = "1400px 0px"
/** How long the width must stay still before the column count is read again. */
const SETTLE_MS = 120

/** Reports the grid's column count now and whenever its width settles on a new one; returns the way to stop. */
function observeColumns(element: HTMLElement, report: (columns: number) => void): () => void {
  // The card size is read with the width: a page enhancer may set it on the page, and the stylesheet reads the same property.
  const read = () => report(gridColumns(element.clientWidth, cardMin(getComputedStyle(element).getPropertyValue(CARD_PROPERTY))))
  read()
  if (typeof ResizeObserver === "undefined") return () => undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  const observer = new ResizeObserver(() => {
    clearTimeout(timer)
    timer = setTimeout(read, SETTLE_MS)
  })
  observer.observe(element)
  return () => {
    clearTimeout(timer)
    observer.disconnect()
  }
}

function Chunk<T>(props: {
  index: number
  layout: string
  size: () => number
  columns: () => number
  /** Given to the first chunk only: it watches the results box that holds every chunk. */
  watch?: (box: HTMLElement) => () => void
  items: () => readonly T[]
  children: (item: T) => JSX.Element
}) {
  let box: HTMLDivElement | undefined
  // The first two chunks are drawn at once; the others wait to be seen near the viewport, so a new page below the
  // fold never mounts rows it is about to discard.
  const [live, setLive] = createSignal(props.index < 2 || typeof IntersectionObserver === "undefined")
  const [height, setHeight] = createSignal(0)
  const guess = () => placeholderHeight(props.layout, props.items().length, props.columns())

  // A new chunk size or column count moves items between chunks, so a height recorded for the old shape is stale.
  createEffect(on([props.size, props.columns], () => setHeight(0), { defer: true }))

  onMount(() => {
    if (!box) return
    if (props.watch && box.parentElement) onCleanup(props.watch(box.parentElement))
    if (typeof IntersectionObserver === "undefined") return
    const observer = new IntersectionObserver(
      (entries) => {
        const near = entries[entries.length - 1]!.isIntersecting
        if (near) return void setLive(true)
        if (!live() || !box) return
        const count = props.items().length
        measured(props.layout, count, box.offsetHeight, props.size(), props.columns())
        setHeight(box.offsetHeight > 0 ? box.offsetHeight : guess())
        setLive(false)
      },
      { rootMargin: MARGIN },
    )
    observer.observe(box)
    onCleanup(() => observer.disconnect())
  })

  return (
    <div class="oxm-chunk" data-layout={props.layout} ref={box} style={live() ? undefined : { height: `${height() || guess()}px` }}>
      <Show when={live()}>
        <For each={props.items()}>{props.children}</For>
      </Show>
    </div>
  )
}

/** Renders `items` in windowed chunks; `children` renders one item. The chunk wrappers carry the layout's grid or flow. */
export function Windowed<T>(props: { items: readonly T[]; layout: string; children: (item: T) => JSX.Element }) {
  const [columns, setColumns] = createSignal(1)
  // Only the grid has columns; the list keeps the same chunk whatever the width.
  const size = createMemo(() => chunkSizeFor(props.layout, columns()))
  // Chunks are keyed by their number, so appending a page adds chunks and never redraws the ones already there.
  const indexes = createMemo(() => Array.from({ length: chunkCount(props.items.length, size()) }, (_, index) => index))
  return (
    <For each={indexes()}>
      {(index) => (
        <Chunk
          index={index}
          layout={props.layout}
          size={size}
          columns={() => (props.layout === "grid" ? columns() : 0)}
          watch={index === 0 ? (box) => observeColumns(box, setColumns) : undefined}
          items={() => chunkOf(props.items, index, size())}
        >
          {props.children}
        </Chunk>
      )}
    </For>
  )
}
