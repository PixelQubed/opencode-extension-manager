/**
 * A windowed list for Discover, where infinite scroll can pile up thousands of rows.
 *
 * The items are cut into chunks of CHUNK. A chunk far from the viewport is replaced by an empty box of the height it
 * last had, and is drawn again when it comes near, so the page keeps the same scroll length while only the rows near
 * the viewport exist. That also keeps their icons from being requested until they are about to be seen. Chunks are
 * measured rather than assumed, so list and grid layouts, wrapped tags and any width all work the same way.
 *
 * Rows outside the window are not in the page: browser find and assistive technology reach only what is drawn.
 */
import { For, Show, createMemo, createSignal, onCleanup, onMount, type JSX } from "solid-js"
import { chunkCount, chunkOf, measured, placeholderHeight } from "./chunks"

/** How far outside the viewport a chunk is still drawn. */
const MARGIN = "1400px 0px"

function Chunk<T>(props: { index: number; layout: string; items: () => readonly T[]; children: (item: T) => JSX.Element }) {
  let box: HTMLDivElement | undefined
  // The first two chunks are drawn at once; the others wait to be seen near the viewport, so a new page below the
  // fold never mounts rows it is about to discard.
  const [live, setLive] = createSignal(props.index < 2 || typeof IntersectionObserver === "undefined")
  const [height, setHeight] = createSignal(0)

  onMount(() => {
    if (!box || typeof IntersectionObserver === "undefined") return
    const observer = new IntersectionObserver(
      (entries) => {
        const near = entries[entries.length - 1]!.isIntersecting
        if (near) return void setLive(true)
        if (!live() || !box) return
        const count = props.items().length
        measured(props.layout, count, box.offsetHeight)
        setHeight(box.offsetHeight > 0 ? box.offsetHeight : placeholderHeight(props.layout, count))
        setLive(false)
      },
      { rootMargin: MARGIN },
    )
    observer.observe(box)
    onCleanup(() => observer.disconnect())
  })

  return (
    <div class="oxm-chunk" data-layout={props.layout} ref={box} style={live() ? undefined : { height: `${height() || placeholderHeight(props.layout, props.items().length)}px` }}>
      <Show when={live()}>
        <For each={props.items()}>{props.children}</For>
      </Show>
    </div>
  )
}

/** Renders `items` in windowed chunks; `children` renders one item. The chunk wrappers carry the layout's grid or flow. */
export function Windowed<T>(props: { items: readonly T[]; layout: string; children: (item: T) => JSX.Element }) {
  // Chunks are keyed by their number, so appending a page adds chunks and never redraws the ones already there.
  const indexes = createMemo(() => Array.from({ length: chunkCount(props.items.length) }, (_, index) => index))
  return <For each={indexes()}>{(index) => <Chunk index={index} layout={props.layout} items={() => chunkOf(props.items, index)}>{props.children}</Chunk>}</For>
}
