import { beforeEach, expect, test } from "bun:test"
import { CARD_PROPERTY, CHUNK, GRID_GAP, GRID_MIN, cardMin, chunkCount, effectiveMin, chunkOf, chunkSizeFor, forgetMeasurements, gridColumns, measured, placeholderHeight } from "../src/gui/chunks"
import { styles } from "../src/gui/styles"

beforeEach(forgetMeasurements)

test("items fall into whole chunks, the last one shorter", () => {
  expect(chunkCount(0)).toBe(0)
  expect(chunkCount(1)).toBe(1)
  expect(chunkCount(CHUNK)).toBe(1)
  expect(chunkCount(CHUNK + 1)).toBe(2)
  expect(chunkCount(-5)).toBe(0)
  const items = Array.from({ length: 30 }, (_, index) => index)
  expect(chunkOf(items, 0)).toEqual(items.slice(0, 12))
  expect(chunkOf(items, 2)).toEqual(items.slice(24))
  expect(chunkOf(items, 3)).toEqual([])
  // Every item is in exactly one chunk, in order.
  expect(Array.from({ length: chunkCount(items.length) }, (_, index) => chunkOf(items, index)).flat()).toEqual(items)
})

test("an empty box starts from a guess and then follows what full chunks measured", () => {
  expect(placeholderHeight("list", CHUNK)).toBe(84 * CHUNK)
  measured("list", CHUNK, 960)
  expect(placeholderHeight("list", CHUNK)).toBe(960)
  expect(placeholderHeight("list", 6)).toBe(480)
  // A short chunk or an unmeasurable one is not an average.
  measured("list", 5, 1)
  measured("list", CHUNK, 0)
  expect(placeholderHeight("list", CHUNK)).toBe(960)
  // Layouts are kept apart.
  expect(placeholderHeight("grid", CHUNK)).toBe(62 * CHUNK)
  expect(placeholderHeight("other", 2)).toBe(140)
})

test("a grid chunk is a whole number of rows, whatever the column count", () => {
  for (let columns = 1; columns <= 24; columns++) {
    const size = chunkSizeFor("grid", columns)
    // No short row inside a chunk: 12 cards in 8 columns were 8 and 4, which left four empty cells in every chunk.
    expect(size % columns).toBe(0)
    expect(size).toBeGreaterThanOrEqual(CHUNK)
    // And never more than one row more than needed, so a chunk stays about as light as before.
    expect(size - CHUNK).toBeLessThan(columns)
  }
  expect(chunkSizeFor("grid", 8)).toBe(16)
  expect(chunkSizeFor("grid", 7)).toBe(14)
  expect(chunkSizeFor("grid", 5)).toBe(15)
  expect(chunkSizeFor("grid", 6)).toBe(12)
  // Only the last chunk may end in a short row.
  const items = Array.from({ length: 100 }, (_, index) => index)
  const size = chunkSizeFor("grid", 8)
  const chunks = Array.from({ length: chunkCount(items.length, size) }, (_, index) => chunkOf(items, index, size))
  expect(chunks.slice(0, -1).every((chunk) => chunk.length % 8 === 0)).toBe(true)
  expect(chunks.flat()).toEqual(items)
})

test("the list keeps its chunk, with or without columns", () => {
  for (const columns of [1, 4, 8, 13]) expect(chunkSizeFor("list", columns)).toBe(CHUNK)
})

test("the column count is the one the stylesheet's auto-fill grid draws", () => {
  expect(gridColumns(0)).toBe(1)
  expect(gridColumns(120)).toBe(1)
  expect(gridColumns(250)).toBe(1)
  expect(gridColumns(2 * GRID_MIN + GRID_GAP - 1)).toBe(1)
  expect(gridColumns(2 * GRID_MIN + GRID_GAP)).toBe(2)
  // The measured page: 2126px of content in the 3072px window gave eight tracks of 254px.
  expect(gridColumns(2126)).toBe(8)
  expect(gridColumns(696)).toBe(2)
  // The stylesheet is written from the same two numbers.
  expect(styles).toContain(`minmax(min(100%, min(var(${CARD_PROPERTY}, ${GRID_MIN}px), max(${GRID_MIN}px, calc((100% - ${GRID_GAP}px) / 2)))), 1fr)); gap: ${GRID_GAP}px;`)
})

test("a page can ask for larger cards, and only sensible values are believed", () => {
  expect(cardMin(undefined)).toBe(GRID_MIN)
  expect(cardMin("")).toBe(GRID_MIN)
  expect(cardMin(" 380px")).toBe(380)
  expect(cardMin("wide")).toBe(GRID_MIN)
  expect(cardMin("5px")).toBe(GRID_MIN)
  expect(cardMin("99999px")).toBe(GRID_MIN)
  // 2126px of content: eight cards of 254px at the default, five of about 420px at 380px, the app's own two of 358px at 728px.
  expect(gridColumns(2126)).toBe(8)
  expect(gridColumns(2126, 380)).toBe(5)
  expect(gridColumns(728)).toBe(2)
  // A larger card size never takes columns from a page that was not made wider: two still fit in the app's own column.
  expect(gridColumns(728, 380)).toBe(2)
  expect(gridColumns(728, 600)).toBe(2)
  for (let width = 512; width <= 4000; width += 7) expect(gridColumns(width, 380)).toBeGreaterThanOrEqual(2)
  // And it still grows cards where there is room.
  expect(gridColumns(2126, 380)).toBe(5)
  expect(effectiveMin(2126, 380)).toBe(380)
  expect(effectiveMin(728, 380)).toBe(358)
  expect(effectiveMin(300, 380)).toBe(GRID_MIN)
})

test("a measured full grid chunk is kept per column count", () => {
  measured("grid", 16, 800, 16, 8)
  expect(placeholderHeight("grid", 16, 8)).toBe(800)
  // Another column count starts from the layout's latest figure until it has measured its own.
  expect(placeholderHeight("grid", 12, 6)).toBe(600)
  measured("grid", 12, 1200, 12, 6)
  expect(placeholderHeight("grid", 12, 6)).toBe(1200)
  expect(placeholderHeight("grid", 16, 8)).toBe(800)
  // A partial chunk is not an average.
  measured("grid", 7, 1, 16, 8)
  expect(placeholderHeight("grid", 16, 8)).toBe(800)
})
