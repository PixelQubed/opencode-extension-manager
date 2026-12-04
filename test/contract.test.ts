import { expect, test } from "bun:test"
import { Manager } from "../src/contract"

// The window's Ipc client defines `state()` (main's pushed state) and `on()` (events) itself; a method with either
// name is shadowed and silently answers `undefined` (found in Desktop qualification).
test("no IPC method uses a name the client reserves", () => {
  const reserved = ["state", "on"]
  expect(Object.keys(Manager.spec.methods).filter((name) => reserved.includes(name))).toEqual([])
  expect(Manager.id.startsWith("extension-manager")).toBe(true)
})
