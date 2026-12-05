import { describe, expect, test } from "bun:test"
import { fromCatalogue, fromManifest, merge } from "../src/core/compat"
import { evaluateRules, exactDisableRules, isControlSpec } from "../src/core/rules"

describe("directives", () => {
  test("control entries are told apart from packages", () => {
    expect(isControlSpec("-acme")).toBe(true)
    expect(isControlSpec("*")).toBe(true)
    expect(isControlSpec("acme.*")).toBe(true)
    expect(isControlSpec("-opencode.provider.*")).toBe(true)
    expect(isControlSpec("acme")).toBe(false)
    expect(isControlSpec("foo@*")).toBe(false)
    expect(isControlSpec("-foo@1.0.0")).toBe(false)
    expect(isControlSpec("./local")).toBe(false)
    expect(isControlSpec("file:///C:/x")).toBe(false)
  })

  test("the last matching directive decides", () => {
    const entries = ["pkg-a", "*", "-acme.*", "acme.reviewer", "-other"]
    expect(evaluateRules(entries, "acme.reviewer").disabled).toBe(false)
    expect(evaluateRules(entries, "acme.writer").disabled).toBe(true)
    expect(evaluateRules(entries, "acme").disabled).toBe(true)
    expect(evaluateRules(entries, "other").disabled).toBe(true)
    expect(evaluateRules(entries, "free").disabled).toBe(false)
    expect(evaluateRules(entries, "free").rule?.raw).toBe("*")
  })

  test("only exact -id rules are removable", () => {
    const entries = ["-acme", "-acme.*", "x", "-acme"]
    expect(exactDisableRules(entries, "acme").map((rule) => rule.index)).toEqual([0, 3])
  })

  test("non-string entries are skipped", () => {
    expect(evaluateRules([{ package: "x" }, "-acme"], "acme").disabled).toBe(true)
  })
})

describe("compatibility", () => {
  test("a V2 peer range that admits the version is compatible", () => {
    const compat = fromManifest({ peerDependencies: { "@opencode/plugin": "^2.4.0" }, exports: { "./gui-experimental": "./dist/gui.cjs" } }, "2.4.4")
    expect(compat).toMatchObject({ generation: "v2", desktop: true, verdict: "compatible" })
  })

  test("a V2 peer range that excludes the version is flagged", () => {
    expect(fromManifest({ peerDependencies: { "@opencode/plugin": "^2.5.0" } }, "2.4.4").verdict).toBe("range")
  })

  test("a regular dependency range is not a requirement", () => {
    expect(fromManifest({ dependencies: { "@opencode/plugin": "2.3.0" } }, "2.4.4").verdict).toBe("compatible")
  })

  test("all host and peer ranges must admit the installed version", () => {
    const conflicting = fromManifest({ peerDependencies: { "@opencode/plugin": ">=3.0.0" }, engines: { opencode: ">=2.0.0" } }, "2.4.4")
    expect(conflicting.verdict).toBe("range")
    expect(conflicting.sdkRange).toBe(">=3.0.0")
    expect(fromManifest({ peerDependencies: { "@opencode/plugin": "*" }, engines: { opencode: ">=3" } }, "2.4.4").verdict).toBe("range")
  })

  test("V1 only is incompatible; nothing declared is unknown", () => {
    expect(fromManifest({ dependencies: { "@opencode-ai/plugin": "^1" } }, "2.4.4").verdict).toBe("incompatible")
    expect(fromManifest({}, "2.4.4").verdict).toBe("unknown")
  })

  test("the manifest beats the catalogue, the catalogue fills gaps", () => {
    const manifest = fromManifest({}, "2.4.4")
    expect(merge(manifest, fromCatalogue("v2", true, "2.4.4"))).toMatchObject({ generation: "v2", desktop: true, verdict: "compatible" })
    const declared = fromManifest({ dependencies: { "@opencode-ai/plugin": "^1" } }, "2.4.4")
    expect(merge(declared, fromCatalogue("v2", false, "2.4.4")).verdict).toBe("incompatible")
  })
})
