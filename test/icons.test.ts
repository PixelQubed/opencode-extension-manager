import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { avatarOf, readAvatar } from "../src/core/opendock"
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

const AVATAR = "https://avatars.githubusercontent.com/u/6192554?v=4&s=96"
const PAGE = `<head><link rel="preload" href="https://avatars.githubusercontent.com/u/6192554?u=fa56&amp;v=4&amp;s=144" as="image"/><link rel="icon" href="/icon.svg"/></head>`

describe("OpenDock avatar", () => {
  test("is the first GitHub avatar the plugin page preloads, kept to its version hash at 96 px", () => {
    expect(avatarOf(PAGE)).toBe("https://avatars.githubusercontent.com/u/6192554?u=fa56&v=4&s=96")
    expect(avatarOf('<link rel="preload" href="https://avatars.githubusercontent.com/u/1?v=4&amp;s=48" as="image"/>')).toBe("https://avatars.githubusercontent.com/u/1?v=4&s=96")
  })

  test("nothing else on a page can become the request", () => {
    expect(avatarOf("")).toBe("")
    expect(avatarOf('<link rel="preload" href="https://evil.example/u/1?v=4" as="image"/>')).toBe("")
    expect(avatarOf('<link rel="preload" href="https://avatars.githubusercontent.com.evil.example/u/1" as="image"/>')).toBe("")
    expect(avatarOf('<link rel="preload" href="http://avatars.githubusercontent.com/u/1" as="image"/>')).toBe("")
    expect(avatarOf('<link rel="preload" href="https://user@avatars.githubusercontent.com/u/1" as="image"/>')).toBe("")
    expect(avatarOf('<link rel="preload" href="https://avatars.githubusercontent.com/u/1/../../x" as="image"/>')).toBe("")
    expect(avatarOf('<link rel="preload" href="https://avatars.githubusercontent.com/u/1" as="script"/>')).toBe("")
    expect(avatarOf('<img src="https://avatars.githubusercontent.com/u/1?v=4"/>')).toBe("")
    // Unexpected query values are dropped, not forwarded.
    expect(avatarOf('<link rel="preload" href="https://avatars.githubusercontent.com/u/1?v=4&amp;x=../y&amp;u=zz!" as="image"/>')).toBe("https://avatars.githubusercontent.com/u/1?v=4&s=96")
  })

  test("is read from the plugin's own page; an unlisted plugin has none", async () => {
    const seen: string[] = []
    const fetch = (async (url: string) => {
      seen.push(url)
      return url.includes("missing") ? new Response("no", { status: 404 }) : new Response(PAGE)
    }) as never
    expect(await readAvatar(fetch, "@acme/opencode-x")).toContain("/u/6192554")
    expect(await readAvatar(fetch, "opencode-missing")).toBe("")
    expect(seen).toEqual(["https://www.opendock.net/plugins/acme--opencode-x", "https://www.opendock.net/plugins/opencode-missing"])
    await expect(readAvatar((async () => new Response("down", { status: 502 })) as never, "pkg")).rejects.toThrow("HTTP 502")
  })
})

describe("icon cache with OpenDock avatars", () => {
  let dir = ""
  let requests: string[] = []
  let declared = { version: "1.0.0", path: "" }
  let avatarUrl = AVATAR
  let avatarBytes: Uint8Array = PNG
  let down = false
  let now = 5_000_000
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3])
  const icons = () =>
    new Icons({
      dir,
      fetch: (async (url: string) => {
        requests.push(url)
        if (down) throw new Error("offline")
        return new Response(avatarBytes as unknown as BodyInit)
      }) as never,
      declared: async () => declared,
      avatar: async () => {
        requests.push("page")
        if (down) throw new Error("offline")
        return avatarUrl
      },
      enabled: () => true,
      now: () => now,
    })
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "oxm-avatars-"))
    requests = []
    declared = { version: "1.0.0", path: "" }
    avatarUrl = AVATAR
    avatarBytes = PNG
    down = false
    now = 5_000_000
  })
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  test("a package without its own icon shows the OpenDock avatar, read once and cached", async () => {
    const first = await icons().get("pkg", "1.0.0")
    expect(first).toBe(`data:image/png;base64,${Buffer.from(PNG).toString("base64")}`)
    expect(requests).toEqual(["page", AVATAR])
    expect(await icons().get("pkg", "1.0.0")).toBe(first)
    // Another version of the same plugin does not read the page again.
    expect(await icons().get("pkg", "1.0.1")).toBe(first)
    expect(requests).toEqual(["page", AVATAR])
  })

  test("a declared icon wins over the avatar", async () => {
    declared = { version: "1.0.0", path: "icon.png" }
    await icons().get("pkg", "1.0.0")
    expect(requests).toEqual(["https://cdn.jsdelivr.net/npm/pkg@1.0.0/icon.png"])
  })

  test("a changed GitHub avatar arrives within a day", async () => {
    const before = await icons().get("pkg", "1.0.0")
    avatarBytes = jpeg
    now += 23 * 60 * 60 * 1000
    expect(await icons().get("pkg", "1.0.0")).toBe(before)
    now += 2 * 60 * 60 * 1000
    const after = await icons().get("pkg", "1.0.0")
    expect(after).toBe(`data:image/jpeg;base64,${Buffer.from(jpeg).toString("base64")}`)
  })

  test("when OpenDock is down the cached avatar keeps showing, and the failure is not repeated for an hour", async () => {
    const before = await icons().get("pkg", "1.0.0")
    now += 25 * 60 * 60 * 1000
    down = true
    requests = []
    expect(await icons().get("pkg", "1.0.0")).toBe(before)
    expect(await icons().get("pkg", "1.0.0")).toBe(before)
    expect(requests).toEqual(["page"])
    now += 61 * 60 * 1000
    await icons().get("pkg", "1.0.0")
    expect(requests).toEqual(["page", "page"])
  })

  test("an unlisted plugin, an unusable image and a first failure show no icon and are remembered", async () => {
    avatarUrl = ""
    expect(await icons().get("unlisted", "1.0.0")).toBe("")
    expect(await icons().get("unlisted", "1.0.0")).toBe("")
    expect(requests).toEqual(["page"])
    avatarUrl = AVATAR
    avatarBytes = SVG
    expect(await icons().get("svg", "1.0.0")).toBe("")
    down = true
    requests = []
    expect(await icons().get("new", "1.0.0")).toBe("")
    expect(await icons().get("new", "1.0.0")).toBe("")
    expect(requests).toEqual(["page"])
  })
})

describe("icon lookups in a crowd", () => {
  test("at most four run at once, and every one is answered", async () => {
    const dir = await mkdtemp(join(tmpdir(), "oxm-crowd-"))
    let running = 0
    let peak = 0
    const icons = new Icons({
      dir,
      fetch: (async () => new Response(PNG as unknown as BodyInit)) as never,
      declared: async () => ({ version: "1.0.0", path: "" }),
      avatar: async () => {
        running++
        peak = Math.max(peak, running)
        await new Promise((resolve) => setTimeout(resolve, 5))
        running--
        return "https://avatars.githubusercontent.com/u/1?v=4&s=96"
      },
      enabled: () => true,
    })
    const answers = await Promise.all(Array.from({ length: 20 }, (_, index) => icons.get(`pkg-${index}`, "1.0.0")))
    expect(answers.every((answer) => answer.startsWith("data:image/png"))).toBe(true)
    expect(peak).toBeGreaterThan(1)
    expect(peak).toBeLessThanOrEqual(4)
    await rm(dir, { recursive: true, force: true })
  })
})
