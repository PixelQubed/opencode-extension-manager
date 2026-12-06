import { describe, expect, test } from "bun:test"
import { limiter } from "../src/core/limit"
import { STALE_DAYS, ageDays, agoCoarse, signalTags } from "../src/gui/signals"
import type { PluginSignals } from "../src/types"

const NOW = Date.parse("2026-12-06T12:00:00Z")
const day = (days: number) => new Date(NOW - days * 86_400_000).toISOString()
const none: PluginSignals = { deprecated: "", installScripts: [], published: "", archived: false, category: "", categoryLabel: "", description: "", repository: "", listing: null }

describe("row signals", () => {
  test("unknown is never shown as a problem", () => {
    expect(signalTags(undefined, NOW)).toEqual([])
    expect(signalTags(none, NOW)).toEqual([])
    expect(signalTags({ ...none, published: "not a date" }, NOW)).toEqual([])
  })

  test("each concern gets its tag, the most serious first", () => {
    const all = signalTags({ deprecated: "use other", installScripts: ["postinstall"], published: day(STALE_DAYS + 1), archived: true, category: "", categoryLabel: "", description: "", repository: "", listing: null }, NOW)
    expect(all.map((tag) => tag.id)).toEqual(["deprecated", "archived", "scripts", "stale"])
    expect(all[0]!.tone).toBe("danger")
    expect(all.slice(1).every((tag) => tag.tone === "warn")).toBe(true)
  })

  test("a plugin is stale only after a year", () => {
    expect(signalTags({ ...none, published: day(STALE_DAYS) }, NOW)).toEqual([])
    expect(signalTags({ ...none, published: day(STALE_DAYS + 1) }, NOW).map((tag) => tag.id)).toEqual(["stale"])
    expect(ageDays(day(10), NOW)).toBe(10)
    // A date in the future is today, not negative.
    expect(ageDays(new Date(NOW + 5 * 86_400_000).toISOString(), NOW)).toBe(0)
  })

  test("ages are worded in coarse units", () => {
    expect(agoCoarse(day(3), NOW, "en")).toBe("3 days ago")
    expect(agoCoarse(day(21), NOW, "en")).toBe("3 weeks ago")
    expect(agoCoarse(day(150), NOW, "en")).toBe("5 months ago")
    expect(agoCoarse(day(800), NOW, "en")).toBe("2 years ago")
    expect(agoCoarse("", NOW, "en")).toBe("")
    expect(agoCoarse("nope", NOW, "en")).toBe("")
  })
})

describe("limiter", () => {
  test("never runs more than the limit at once, and starts waiting jobs in order", async () => {
    const run = limiter(3)
    let running = 0
    let peak = 0
    const started: number[] = []
    const jobs = Array.from({ length: 10 }, (_, index) =>
      run(async () => {
        started.push(index)
        running++
        peak = Math.max(peak, running)
        await new Promise((resolve) => setTimeout(resolve, 3))
        running--
        return index
      }),
    )
    expect(await Promise.all(jobs)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9])
    expect(peak).toBe(3)
    expect(started).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9])
  })

  test("a job that throws frees its place", async () => {
    const run = limiter(1)
    await expect(run(async () => Promise.reject(new Error("no")))).rejects.toThrow("no")
    expect(await run(async () => "next")).toBe("next")
  })
})

describe("counted ages", () => {
  test("an age is a count and a unit, and counting shows the number rather than 'today'", async () => {
    const { agoCount, agoText } = await import("../src/gui/signals")
    expect(agoCount(day(3), NOW)).toEqual({ count: 3, unit: "day" })
    expect(agoCount(day(21), NOW)).toEqual({ count: 3, unit: "week" })
    expect(agoCount(day(0), NOW)).toEqual({ count: 0, unit: "day" })
    expect(agoText({ count: 0, unit: "day" }, "en")).toBe("today")
    expect(agoText({ count: 0, unit: "day" }, "en", true)).toBe("0 days ago")
    expect(agoText({ count: 2, unit: "month" }, "en", true)).toBe("2 months ago")
  })
})
