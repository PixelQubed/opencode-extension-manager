import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Icons, MAX_ICON_BYTES, iconPath, sniffImage } from "../src/main/icons"

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13])
const SVG = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')

describe("icon files", () => {
  test("only raster images are recognised, by their own bytes", () => {
    expect(sniffImage(PNG)).toBe("image/png")
    expect(sniffImage(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe("image/jpeg")
    expect(sniffImage(new TextEncoder().encode("GIF89a"))).toBe("image/gif")
    expect(sniffImage(new TextEncoder().encode("RIFF\0\0\0\0WEBPVP8 "))).toBe("image/webp")
    expect(sniffImage(SVG)).toBeUndefined()
    expect(sniffImage(new TextEncoder().encode("<html>"))).toBeUndefined()
  })

  test("a declared path must stay inside the package and name a raster image", () => {
    expect(iconPath("assets/icon.png")).toBe("assets/icon.png")
    expect(iconPath("./icon.PNG")).toBe("icon.PNG")
    expect(iconPath("a\\b\\icon.webp")).toBe("a/b/icon.webp")
    expect(iconPath("icon.svg")).toBe("")
    expect(iconPath("https://example.com/icon.png")).toBe("")
    expect(iconPath("//example.com/icon.png")).toBe("")
    expect(iconPath("/etc/icon.png")).toBe("")
    expect(iconPath("../other/icon.png")).toBe("")
    expect(iconPath("a/../../icon.png")).toBe("")
    expect(iconPath("data:image/png;base64,AAAA")).toBe("")
  })
})

describe("icon cache", () => {
  let dir = ""
  let requests: string[] = []
  let body: Uint8Array = PNG
  let declared = { version: "1.2.3", path: "icon.png" }
  let enabled = true
  let now = 1_000_000
  const icons = () =>
    new Icons({
      dir,
      fetch: (async (url: string) => {
        requests.push(url)
        return new Response(body as unknown as BodyInit)
      }) as never,
      declared: async () => declared,
      enabled: () => enabled,
      now: () => now,
    })

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "oxm-icons-"))
    requests = []
    body = PNG
    declared = { version: "1.2.3", path: "icon.png" }
    enabled = true
    now = 1_000_000
  })
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  test("a declared icon is read once from the exact version, then served from the cache", async () => {
    const first = await icons().get("@scope/pkg", "1.2.3")
    expect(first).toBe(`data:image/png;base64,${Buffer.from(PNG).toString("base64")}`)
    expect(requests).toEqual(["https://cdn.jsdelivr.net/npm/@scope/pkg@1.2.3/icon.png"])
    expect(await icons().get("@scope/pkg", "1.2.3")).toBe(first)
    expect(requests).toHaveLength(1)
  })

  test("SVG, oversized and undeclared icons are refused, and a miss is remembered for a day", async () => {
    body = SVG
    expect(await icons().get("svg-pkg", "1.2.3")).toBe("")
    body = new Uint8Array(MAX_ICON_BYTES + 1)
    body.set(PNG)
    expect(await icons().get("big-pkg", "1.2.3")).toBe("")
    declared = { version: "1.0.0", path: "" }
    expect(await icons().get("none-pkg", "")).toBe("")
    expect(await icons().get("none-pkg", "")).toBe("")
    expect(requests).toHaveLength(2)
    now += 25 * 60 * 60 * 1000
    declared = { version: "1.0.1", path: "icon.png" }
    body = PNG
    expect(await icons().get("none-pkg", "")).not.toBe("")
  })

  test("nothing is requested when icons are off or the name is not a package", async () => {
    enabled = false
    expect(await icons().get("pkg", "1.0.0")).toBe("")
    enabled = true
    expect(await icons().get("github:owner/repo", "")).toBe("")
    expect(await icons().get("../etc", "")).toBe("")
    expect(requests).toEqual([])
  })

  test("a cached file that was damaged or replaced is not shown", async () => {
    await icons().get("pkg", "1.2.3")
    const file = (await readdir(dir)).find((name) => name.endsWith(".png"))!
    await writeFile(join(dir, file), SVG)
    expect(await icons().get("pkg", "1.2.3")).toBe("")
  })
})
