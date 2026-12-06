import { expect, test } from "bun:test"
import { MAX_STRETCH, isNotch, pixelsOf, stepToward, stretch } from "../src/gui/smooth"

test("easing approaches the target and lands on it", () => {
  let value = 0
  const seen: number[] = []
  for (let frame = 0; frame < 200 && value !== 300; frame++) {
    value = stepToward(value, 300)
    seen.push(value)
  }
  expect(value).toBe(300)
  expect(seen.every((step, index) => index === 0 || step >= seen[index - 1]!)).toBe(true)
  expect(seen.length).toBeLessThan(60)
  expect(stepToward(299.8, 300)).toBe(300)
})

test("the stretch grows against resistance and never passes its limit", () => {
  let over = 0
  const steps: number[] = []
  for (let index = 0; index < 60; index++) {
    const next = stretch(over, 100)
    steps.push(next - over)
    over = next
  }
  expect(over).toBeLessThanOrEqual(MAX_STRETCH)
  expect(over).toBeGreaterThan(MAX_STRETCH * 0.8)
  expect(steps[1]!).toBeLessThan(steps[0]!)
  expect(stretch(0, -100)).toBeLessThan(0)
  expect(stretch(-MAX_STRETCH, -500)).toBe(-MAX_STRETCH)
})

test("wheel units become pixels, and only large steps count as a mouse wheel", () => {
  expect(pixelsOf(3, 1, 800)).toBe(48)
  expect(pixelsOf(1, 2, 800)).toBe(800)
  expect(pixelsOf(100, 0, 800)).toBe(100)
  expect(isNotch(100)).toBe(true)
  expect(isNotch(-120)).toBe(true)
  expect(isNotch(12)).toBe(false)
  // A notch on a scaled display is fractional.
  expect(isNotch(47.4)).toBe(true)
  expect(isNotch(100.5)).toBe(true)
})
