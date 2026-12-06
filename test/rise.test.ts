import { expect, test } from "bun:test"
import { RISE_KEYFRAMES, RISE_OPTIONS, flowUp } from "../src/gui/rise"

test("the dialog around the content gets the rise, using properties that keep the host's own centring", () => {
  const played: unknown[][] = []
  const dialog = { animate: (...args: unknown[]) => void played.push(args) }
  flowUp({ closest: (selector: string) => (selector === '[role="dialog"]' ? dialog : null) })
  expect(played).toEqual([[RISE_KEYFRAMES, RISE_OPTIONS]])
  expect(RISE_KEYFRAMES.every((frame) => !("transform" in frame))).toBe(true)
  expect(RISE_KEYFRAMES[0]!.translate).toContain("px")
})

test("a dialog that is not in the document yet is found a frame later; a missing one is given up on", () => {
  const played: number[] = []
  let calls = 0
  const queue: (() => void)[] = []
  flowUp(
    { closest: () => (++calls < 3 ? null : { animate: () => void played.push(calls) }) },
    (callback) => queue.push(callback),
  )
  while (queue.length) queue.shift()!()
  expect(played).toEqual([3])

  let tries = 0
  const more: (() => void)[] = []
  flowUp({ closest: () => (tries++, null) }, (callback) => more.push(callback))
  while (more.length) more.shift()!()
  expect(tries).toBe(12)
})
