import { beforeEach, expect, test } from "bun:test"
import { CHUNK, chunkCount, chunkOf, forgetMeasurements, measured, placeholderHeight } from "../src/gui/chunks"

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
  expect(placeholderHeight("list", CHUNK)).toBe(76 * CHUNK)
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
