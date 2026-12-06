/** The arithmetic behind the windowed Discover list (see windowed.tsx), kept free of the UI so it can be tested alone. */

/** Items per chunk: the unit that is drawn or replaced by an empty box. */
export const CHUNK = 12

/** Heights per item before any chunk has been measured: a one-line row, and a card in a three-column grid. */
const GUESS: Record<string, number> = { list: 76, grid: 62 }

/** The number of chunks `length` items fall into. */
export const chunkCount = (length: number, size = CHUNK) => Math.ceil(Math.max(0, length) / size)

/** The items of chunk `index`. */
export const chunkOf = <T,>(items: readonly T[], index: number, size = CHUNK): readonly T[] => items.slice(index * size, (index + 1) * size)

/** The latest measured height per item for each layout, shared by every chunk, so a placeholder starts near the truth. */
const perItem = new Map<string, number>()

/** Records what a full chunk measured; a shorter chunk is not an average and is ignored. */
export function measured(layout: string, count: number, height: number): void {
  if (count === CHUNK && height > 0) perItem.set(layout, height / count)
}

/** The height of an empty box standing in for `count` items of `layout`. */
export const placeholderHeight = (layout: string, count: number) => Math.round((perItem.get(layout) ?? GUESS[layout] ?? 70) * count)

/** Forgets what was measured (a test hook). */
export const forgetMeasurements = () => perItem.clear()
