/**
 * A value read from the main process for one key, without Suspense.
 *
 * `createResource` registers every pending read with the nearest `<Suspense>`, and the host wraps plugin pages in one.
 * A row that asks for its icon or signals as it is drawn would then put the whole page back to its fallback while the
 * answer is on its way: a flash, and a scroll position lost with the hidden content. This helper keeps the value in a
 * plain signal, so a pending answer only means "not known yet", which is what the rows already show.
 */
import { createEffect, createSignal, onCleanup, type Accessor } from "solid-js"

/** The answer for `key()`, or undefined while it is unknown, when there is no key, or when the lookup failed. */
export function createLookup<K, V>(key: Accessor<K | undefined>, load: (key: K) => Promise<V>): Accessor<V | undefined> {
  const [value, setValue] = createSignal<V>()
  createEffect(() => {
    const current = key()
    let live = true
    onCleanup(() => {
      live = false
    })
    setValue(undefined)
    if (current === undefined) return
    load(current).then(
      (answer) => {
        if (live) setValue(() => answer)
      },
      () => {
        if (live) setValue(undefined)
      },
    )
  })
  return value
}
