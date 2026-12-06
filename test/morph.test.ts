import { expect, test } from "bun:test"
import { insideStart, lineIndexes, partStart, rememberOrigin, takeOrigin } from "../src/gui/morph"

test("words on the same line share an index, and a lower word starts the next", () => {
  expect(lineIndexes([0, 0, 1, 20, 20, 21, 41])).toEqual([0, 0, 0, 1, 1, 1, 2])
  expect(lineIndexes([])).toEqual([])
})

test("a part starts where it was on the card, allowing for the box's own offset", () => {
  const from = { left: 100, top: 50, width: 36, height: 36 }
  const to = { left: 300, top: 200, width: 48, height: 48 }
  // The box starts 120 right and 80 down of its final place, so the part is already 120 and 80 away from where it ends.
  const start = partStart(from, to, { dx: 120, dy: 80 })
  expect(start.x).toBe(100 - (300 + 120))
  expect(start.y).toBe(50 - (200 + 80))
  expect(start.scale).toBeCloseTo(0.75)
  expect(partStart(from, { ...to, width: 0 }, { dx: 0, dy: 0 }).scale).toBe(1)
})

test("the remembered card is used once and only while it is fresh", () => {
  const card = {
    getBoundingClientRect: () => ({ left: 10, top: 20, width: 200, height: 100 }),
    querySelector: () => null,
  } as unknown as HTMLElement
  rememberOrigin(card)
  const found = takeOrigin()
  expect(found?.box).toEqual({ left: 10, top: 20, width: 200, height: 100 })
  expect(takeOrigin()).toBeUndefined()
  rememberOrigin(card)
  expect(takeOrigin(Date.now() + 60_000)).toBeUndefined()
})

test("a part inside the text column starts where it was on the card relative to the column", () => {
  const card = { column: { left: 100, top: 40, width: 150, height: 90 }, name: { left: 100, top: 40, width: 80, height: 17 }, desc: { left: 100, top: 62, width: 150, height: 30 } }
  const dialog = { column: { left: 300, top: 200, width: 500, height: 150 }, name: { left: 300, top: 200, width: 500, height: 24 }, desc: { left: 300, top: 236, width: 500, height: 40 } }
  expect(insideStart(card.name, card.column, dialog.name, dialog.column)).toEqual({ x: 0, y: 0 })
  // The description sat 22px below the column's top on the card and sits 36px below it in the dialog.
  expect(insideStart(card.desc, card.column, dialog.desc, dialog.column)).toEqual({ x: 0, y: 22 - 36 })
})
