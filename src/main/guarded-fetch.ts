/** Network boundary for catalogue requests. Resolve once, reject non-public answers and pin the socket to that
 * answer. A local exception is available only to an explicitly selected loopback catalogue. */
import { lookup } from "node:dns/promises"
import { request as httpRequest } from "node:http"
import { request as httpsRequest } from "node:https"
import { BlockList, isIP } from "node:net"
import type { Fetch } from "../core/http"

const denied4 = new BlockList()
for (const [address, bits] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16],
  ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16],
  ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) denied4.addSubnet(address, bits, "ipv4")
const global6 = new BlockList()
global6.addSubnet("2000::", 3, "ipv6")
const denied6 = new BlockList()
for (const [address, bits] of [["2001::", 23], ["2001:db8::", 32], ["2002::", 16], ["3fff::", 20]] as const)
  denied6.addSubnet(address, bits, "ipv6")

export function publicAddress(address: string): boolean {
  const family = isIP(address)
  if (family === 4) return !denied4.check(address, "ipv4")
  if (family === 6) return global6.check(address, "ipv6") && !denied6.check(address, "ipv6")
  return false
}

type Address = { address: string; family: number }
export type Resolver = (hostname: string) => Promise<readonly Address[]>
const systemResolve: Resolver = async (hostname) => await lookup(hostname, { all: true, verbatim: true })
const localHost = (hostname: string) => hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1"
const localAddress = (address: string) => address === "127.0.0.1" || address === "::1"
const MAX_RESPONSE = 16 * 1024 * 1024

async function resolveWithAbort(resolver: Resolver, host: string, signal?: AbortSignal | null): Promise<readonly Address[]> {
  if (!signal) return await resolver(host)
  if (signal.aborted) throw new DOMException("The operation was aborted", "AbortError")
  return await new Promise((resolve, reject) => {
    const abort = () => { signal.removeEventListener("abort", abort); reject(new DOMException("The operation was aborted", "AbortError")) }
    signal.addEventListener("abort", abort, { once: true })
    resolver(host).then(resolve, reject).finally(() => signal.removeEventListener("abort", abort))
  })
}

/** Direct requests only: no redirects, proxy, pooled socket, or second DNS lookup. */
export function guardedFetch(allowLocal = false, resolver: Resolver = systemResolve): Fetch {
  return async (input, init = {}) => {
    const url = new URL(input)
    const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase()
    const local = allowLocal && localHost(host)
    if (url.username || url.password || (url.protocol !== "https:" && !(local && url.protocol === "http:")))
      throw new Error("Catalogue address is not permitted")
    if (allowLocal && !local) throw new Error("Local catalogue must use an explicit loopback address")
    if (init.signal?.aborted) throw new DOMException("The operation was aborted", "AbortError")
    const literal = isIP(host)
    const answers = literal ? [{ address: host, family: literal }] : await resolveWithAbort(resolver, host, init.signal)
    if (!answers.length || answers.some(({ address, family }) => isIP(address) !== family || !(local ? localAddress(address) : publicAddress(address))))
      throw new Error("Catalogue destination resolves to a private or reserved network address")
    const address = answers[0]!
    const headers = Object.fromEntries(new Headers(init.headers).entries())
    const method = init.method ?? "GET"
    const body = init.body == null ? undefined : typeof init.body === "string" ? init.body : undefined
    if (init.body != null && body === undefined) throw new Error("Unsupported request body")
    return await new Promise<Response>((resolve, reject) => {
      let finished = false
      const fail = (error: Error) => { if (!finished) { finished = true; reject(error) } }
      const request = (url.protocol === "https:" ? httpsRequest : httpRequest)(url, {
        method, headers, agent: false, family: address.family,
        lookup: (_hostname, options, callback) => {
          // Some runtimes request the all-addresses form even with a fixed family.
          if (options.all) (callback as unknown as (error: NodeJS.ErrnoException | null, addresses: Address[]) => void)(null, [address])
          else callback(null, address.address, address.family)
        },
      }, (response) => {
        const status = response.statusCode ?? 500
        if (status >= 300 && status < 400) { response.destroy(); fail(new Error("Catalogue redirects are not followed")); return }
        const chunks: Buffer[] = []
        let size = 0
        response.on("data", (chunk: Buffer) => {
          size += chunk.length
          if (size > MAX_RESPONSE) { response.destroy(); fail(new Error("Catalogue response is too large")) }
          else chunks.push(chunk)
        })
        response.on("error", fail)
        response.on("end", () => {
          if (finished) return
          finished = true
          const resultHeaders = new Headers()
          for (const [key, value] of Object.entries(response.headers)) {
            if (typeof value === "string") resultHeaders.set(key, value)
            else if (Array.isArray(value)) for (const item of value) resultHeaders.append(key, item)
          }
          const content = [204, 205, 304].includes(status) ? null : Buffer.concat(chunks)
          resolve(new Response(content, { status, headers: resultHeaders }))
        })
      })
      const abort = () => request.destroy(new DOMException("The operation was aborted", "AbortError"))
      init.signal?.addEventListener("abort", abort, { once: true })
      request.on("close", () => init.signal?.removeEventListener("abort", abort))
      request.on("error", fail)
      if (init.signal?.aborted) { abort(); return }
      request.end(body)
    })
  }
}
