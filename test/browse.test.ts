import { expect, test } from "bun:test"
import { filterCatalogue, filterInstalled, preferredSource } from "../src/gui/filters"

const entries = [
  { name: "Zulu Search", spec: "zulu@1.2", id: "finder", configured: "1.2", runtimeVersion: "1.1", status: "active" },
  { name: "Alpha", spec: "alpha", id: "alpha", configured: "", runtimeVersion: "", status: "failed" },
  { name: "Beta", spec: "beta", id: "beta", configured: "", runtimeVersion: "", status: "loading" },
  { name: "Gamma", spec: "gamma", id: "gamma", configured: "", runtimeVersion: "", status: "missing" },
] as const

test("installed filters combine words, identifiers, versions and runtime status", () => {
  const match = (query: string, status: "all" | "active" | "disabled" | "failed") =>
    filterInstalled(entries, query, status, "configured", "en").map(e => e.id)
  expect(match("  FINDER  1.1 ", "active")).toEqual(["finder"])
  expect(match("zulu", "failed")).toEqual([])
  expect(match("", "failed")).toEqual(["alpha"])
})

test("passing states are listed under All only, never as failures", () => {
  expect(filterInstalled(entries, "", "all", "configured", "en").map(e => e.id)).toEqual(["finder", "alpha", "beta", "gamma"])
  for (const status of ["active", "disabled", "failed"] as const)
    expect(filterInstalled(entries, "", status, "configured", "en").some(e => e.id === "beta" || e.id === "gamma")).toBe(false)
})

test("alphabetical browsing preserves the configured order", () => {
  expect(filterInstalled(entries, "", "all", "name", "en")[0]?.id).toBe("alpha")
  expect(entries[0].id).toBe("finder")
})

test("restore an available source after the source list changes", () => {
  const enabled = [{ id: "team" }, { id: "opendock" }]
  expect(preferredSource("team", enabled)).toBe("team")
  expect(preferredSource("all", enabled)).toBe("all")
  expect(preferredSource("removed", enabled)).toBe("opendock")
  expect(preferredSource("all", [{ id: "team" }])).toBe("team")
  expect(preferredSource("removed", [])).toBe("")
})

test("Discover can hide or isolate what is already configured", () => {
  const items = ["a", "b", "c", "d"]
  const installed = (name: string) => name === "b" || name === "d"
  expect(filterCatalogue(items, "all", installed)).toEqual(items)
  expect(filterCatalogue(items, "hide", installed)).toEqual(["a", "c"])
  expect(filterCatalogue(items, "only", installed)).toEqual(["b", "d"])
})
