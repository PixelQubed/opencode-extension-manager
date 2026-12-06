import { expect, test } from "bun:test"
import { displayName, nameFromPackage } from "../src/gui/names"

test("a scoped package whose own name says only 'opencode' is named for its scope", () => {
  expect(nameFromPackage("@plannotator/opencode")).toBe("Plannotator")
  expect(displayName("@plannotator/opencode", "@plannotator/opencode")).toBe("Plannotator")
})

test("filler words are dropped and the rest is capitalised", () => {
  expect(nameFromPackage("@chenlongapps/opencode-token-usage")).toBe("Token Usage")
  expect(nameFromPackage("@upstash/context7-opencode")).toBe("Context7")
  expect(nameFromPackage("@tarquinen/opencode-dcp")).toBe("Dcp")
  expect(nameFromPackage("opencode-extension-manager")).toBe("Extension Manager")
  expect(nameFromPackage("oh-my-opencode-slim")).toBe("Oh My Slim")
})

test("a folder path gives its folder's name", () => {
  expect(nameFromPackage(String.raw`P:\Git\tools\opencode-extension-manager`)).toBe("Extension Manager")
  expect(nameFromPackage("opencode")).toBe("Opencode")
})

test("a real catalogue title is kept as it is", () => {
  expect(displayName("oh-my-opencode-slim", "Oh My Opencode Slim")).toBe("Oh My Opencode Slim")
  expect(displayName("@tarquinen/opencode-dcp", "Dcp")).toBe("Dcp")
  expect(displayName("opencode-token-usage", "")).toBe("Token Usage")
  expect(displayName("opencode-token-usage", "opencode-token-usage")).toBe("Token Usage")
})
