import { describe, expect, test } from "bun:test"
import { guardedFetch, publicAddress } from "../src/main/guarded-fetch"

describe("catalogue network isolation", () => {
  test("blocks private, link-local, reserved and translated IPv4 and IPv6", () => {
    for (const ip of ["0.0.0.0", "127.0.0.1", "10.2.3.4", "172.31.1.1", "192.168.1.2", "169.254.169.254", "100.64.0.1", "224.0.0.1", "::1", "fc00::1", "fe80::1", "::ffff:127.0.0.1", "64:ff9b::808:808", "2002::1", "2001:db8::1"]) expect(publicAddress(ip)).toBe(false)
    expect(publicAddress("8.8.8.8")).toBe(true)
    expect(publicAddress("2606:4700:4700::1111")).toBe(true)
  })
  test("rejects private and mixed DNS answers before connecting", async () => {
    let calls = 0
    const resolve = async () => { calls++; return [{ address: "8.8.8.8", family: 4 }, { address: "127.0.0.1", family: 4 }] }
    await expect(guardedFetch(false, resolve)("https://example.test/a")).rejects.toThrow(/private or reserved/)
    expect(calls).toBe(1)
    await expect(guardedFetch()("https://127.0.0.1/a")).rejects.toThrow(/private or reserved/)
    await expect(guardedFetch(true)("https://example.test/a")).rejects.toThrow(/explicit loopback/)
    await expect(guardedFetch(true)("http://user:pass@127.0.0.1/a")).rejects.toThrow(/not permitted/)
  })
  test("abort interrupts a stalled resolver", async () => {
    const controller = new AbortController()
    const pending = guardedFetch(false, () => new Promise(() => {}))("https://example.test/", { signal: controller.signal })
    controller.abort()
    await expect(pending).rejects.toMatchObject({ name: "AbortError" })
  })
  test("pins the validated lookup result instead of resolving again", async () => {
    let lookups = 0
    const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response("local") })
    const resolver = async () => { lookups++; return [{address: lookups === 1 ? "127.0.0.1" : "10.0.0.1", family: 4}] }
    try {
      const response = await guardedFetch(true, resolver)(`http://localhost:${server.port}/`)
      expect(await response.text()).toBe("local")
      expect(lookups).toBe(1)
    } finally { server.stop(true) }
  })
  test("local opt-in reaches only loopback, without following redirects", async () => {
    let target = 0
    const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch(req) {
      if (new URL(req.url).pathname === "/redirect") return new Response(null, { status: 302, headers: { location: "/target" } })
      target++
      return new Response("ok")
    } })
    try {
      const base = `http://127.0.0.1:${server.port}`
      await expect(guardedFetch()(`${base}/target`)).rejects.toThrow()
      await expect(guardedFetch(true)(`${base}/redirect`)).rejects.toThrow(/redirect/)
      expect(target).toBe(0)
      expect(await (await guardedFetch(true)(`${base}/target`)).text()).toBe("ok")
      expect(target).toBe(1)
    } finally { server.stop(true) }
  })
})
