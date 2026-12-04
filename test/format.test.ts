import { expect, test } from "bun:test"
import { defaultVersion, installWarnings, isDisabled, pinTarget } from "../src/gui/format"
import { i18n } from "../src/i18n"
import type { InstalledEntry, PackageDetail, VersionInfo } from "../src/types"

const t = (key: string, params: Record<string, unknown> = {}) =>
  ((i18n.en as Record<string, string>)[key] ?? key).replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(params[name] ?? ""))

const version = (value: string, extra: Partial<VersionInfo> = {}): VersionInfo => ({
  version: value,
  published: "",
  deprecated: "",
  compatibility: { generation: "v2", verdict: "compatible" },
  ...extra,
})

const detail = (versions: VersionInfo[], latest: string) => ({ versions, latest }) as unknown as PackageDetail

test("the dialog starts on the configured pin, else a usable latest", () => {
  const versions = [version("2.0.0-beta.1"), version("1.2.0", { deprecated: "broken" }), version("1.1.0")]
  expect(defaultVersion(detail(versions, "1.2.0"), "")).toBe("1.1.0")
  expect(defaultVersion(detail(versions, "1.2.0"), "1.2.0")).toBe("1.2.0")
  expect(defaultVersion(detail([version("1.0.0"), version("0.9.0")], "1.0.0"), "")).toBe("1.0.0")
})

test("install warnings name every risk", () => {
  expect(installWarnings(t, version("1.0.0"), "2.4.4")).toEqual([])
  const risky = version("1.0.0", { deprecated: "use 2", compatibility: { generation: "v2", sdkRange: "^3", verdict: "range" } })
  expect(installWarnings(t, risky, "2.4.4")).toEqual(["Warning: Declares ^3, which excludes OpenCode 2.4.4.", "This version is deprecated: use 2"])
  expect(installWarnings(t, version("1.0.0", { compatibility: { generation: "v1", verdict: "incompatible" } }), "2.4.4")[0]).toContain("V1")
})

const entry = (extra: Partial<InstalledEntry>): InstalledEntry =>
  ({ kind: "npm", pin: "bare", runtimeVersion: "", status: "active", rule: "", ...extra }) as InstalledEntry

test("pinning is offered only for unpinned registry entries with a known running version", () => {
  expect(pinTarget(entry({ pin: "auto", runtimeVersion: "1.2.3" }))).toBe("1.2.3")
  expect(pinTarget(entry({ pin: "exact", runtimeVersion: "1.2.3" }))).toBe("")
  expect(pinTarget(entry({ pin: "bare", runtimeVersion: "" }))).toBe("")
  expect(pinTarget(entry({ kind: "local", pin: "local", runtimeVersion: "local" }))).toBe("")
})

test("a disabling directive counts even when the server cannot be asked", () => {
  expect(isDisabled(entry({ status: "unknown", rule: "-acme" }))).toBe(true)
  expect(isDisabled(entry({ status: "unknown", rule: "acme" }))).toBe(false)
})

test("every Chinese key exists in English", () => {
  const english = new Set(Object.keys(i18n.en))
  const missing = Object.keys(i18n.zh).filter((key) => !english.has(key) && !english.has(`${key.replace(/\.(one|other)$/, "")}.other`))
  expect(missing).toEqual([])
})
