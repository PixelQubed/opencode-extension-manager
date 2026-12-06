import { expect, test } from "bun:test"
import { Schema } from "effect"
import { Manager } from "../src/contract"
import type { SearchInput } from "../src/types"

// The window's Ipc client defines `state()` (main's pushed state) and `on()` (events) itself; a method with either
// name is shadowed and silently answers `undefined` (found in Desktop qualification).
test("no IPC method uses a name the client reserves", () => {
  const reserved = ["state", "on"]
  expect(Object.keys(Manager.spec.methods).filter((name) => reserved.includes(name))).toEqual([])
  expect(Manager.id.startsWith("extension-manager")).toBe(true)
})

// The bridge's input schemas drop fields they do not list, so a new `SearchInput` field that the contract forgets
// reaches the main process as if the window had never sent it (infinite scroll once asked for offset 0 forever).
test("a search request crosses the bridge with every field it carries", () => {
  // `Required` makes this object fail to compile when SearchInput gains a field that is not listed here.
  const full: Required<SearchInput> = { query: "memory", source: "opendock", category: "tools", generation: "v2", sort: "downloads", refresh: true, offset: 100 }
  expect(Schema.decodeUnknownSync(Manager.spec.methods.search.input)(full)).toEqual(full)
})
