/** The arithmetic behind the windowed Discover list (see windowed.tsx), kept free of the UI so it can be tested alone. */

/** Items per chunk in the list layout, and the least in the grid: the unit that is drawn or replaced by an empty box. */
export const CHUNK = 12

/**
 * The grid's own rule, `repeat(auto-fill, minmax(min(100%, var(CARD_PROPERTY, GRID_MIN px)), 1fr))` with a gap of GRID_GAP
 * px. The stylesheet is written from these numbers, so the column count worked out below is the one the browser draws.
 *
 * CARD_PROPERTY is an optional input: a page layout enhancement such as Wide Mode may set it on the page to ask for larger
 * cards. Without it the cards are GRID_MIN wide at the least, as always.
 */
export const GRID_MIN = 250
export const GRID_GAP = 12
export const CARD_PROPERTY = "--wide-mode-card-min"

/** The least card width a grid's computed style asks for: the optional property when it is a sensible length, else GRID_MIN. */
export function cardMin(value: string | undefined): number {
  const n = Number.parseFloat(value ?? "")
  return Number.isFinite(n) && n >= 100 && n <= 1000 ? n : GRID_MIN
}

/**
 * The card width the grid really asks for: the requested `min`, but never so large that two columns no longer fit, so a
 * larger card size cannot take columns from a page that was not made wider (GRID_MIN is the floor of that limit).
 */
export const effectiveMin = (width: number, min = GRID_MIN) => Math.min(min, Math.max(GRID_MIN, (width - GRID_GAP) / 2))

/** The columns an `auto-fill` grid of `width` pixels has with cards of at least `min` pixels; always at least one. */
export const gridColumns = (width: number, min = GRID_MIN) =>
  width > 0 ? Math.max(1, Math.floor((width + GRID_GAP) / (effectiveMin(width, min) + GRID_GAP) + 1e-9)) : 1

/**
 * Items per chunk. Each chunk of the grid is a grid of its own, so a chunk that is not a whole number of rows would end
 * in a row with holes in it (12 cards in 8 columns are 8 and 4). The grid's chunk is therefore the smallest whole number
 * of rows that holds at least CHUNK items; the list has no columns and keeps CHUNK.
 */
export const chunkSizeFor = (layout: string, columns: number) => (layout === "grid" ? Math.max(1, columns) * Math.ceil(CHUNK / Math.max(1, columns)) : CHUNK)

/** Heights per item before any chunk has been measured: a one-line row, and a card in a three-column grid. */
const GUESS: Record<string, number> = { list: 84, grid: 62 }

/** The number of chunks `length` items fall into. */
export const chunkCount = (length: number, size = CHUNK) => Math.ceil(Math.max(0, length) / size)

/** The items of chunk `index`. */
export const chunkOf = <T,>(items: readonly T[], index: number, size = CHUNK): readonly T[] => items.slice(index * size, (index + 1) * size)

/** The latest measured height per item for each layout, shared by every chunk, so a placeholder starts near the truth. */
const perItem = new Map<string, number>()

/** A grid's height per item depends on its column count, so it is also kept per count. */
const key = (layout: string, columns: number) => `${layout}/${columns}`

/** Records what a full chunk (`full` items) measured; a shorter chunk is not an average and is ignored. */
export function measured(layout: string, count: number, height: number, full = CHUNK, columns = 0): void {
  if (count !== full || height <= 0) return
  perItem.set(layout, height / count)
  if (columns > 0) perItem.set(key(layout, columns), height / count)
}

/** The height of an empty box standing in for `count` items of `layout`. */
export const placeholderHeight = (layout: string, count: number, columns = 0) =>
  Math.round((perItem.get(key(layout, columns)) ?? perItem.get(layout) ?? GUESS[layout] ?? 70) * count)

/** Forgets what was measured (a test hook). */
export const forgetMeasurements = () => perItem.clear()
