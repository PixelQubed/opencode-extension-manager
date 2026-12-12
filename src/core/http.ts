/**
 * Network failures, named so the page can say what to do. A bare `fetch failed` says nothing; these do.
 */

export type FailureKind = "offline" | "timeout" | "http" | "invalid" | "not-found" | "remote"

export class SourceError extends Error {
  constructor(
    readonly source: string,
    readonly kind: FailureKind,
    message: string,
  ) {
    super(message)
    this.name = "SourceError"
  }
}

export type Fetch = (input: string, init?: RequestInit) => Promise<Response>

function isTimeout(error: unknown): boolean {
  return error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError" || /timed? ?out|aborted/i.test(error.message))
}

/** One request with a deadline; every failure becomes a `SourceError` with a sentence a person can act on. */
export async function request(
  source: string,
  url: string,
  init: RequestInit & { timeoutMs: number },
  fetchImpl: Fetch = fetch,
): Promise<Response> {
  let response: Response
  try {
    response = await fetchImpl(url, { ...init, signal: AbortSignal.timeout(init.timeoutMs) })
  } catch (error) {
    if (isTimeout(error)) throw new SourceError(source, "timeout", `${source} did not answer within ${Math.round(init.timeoutMs / 1000)} s.`)
    const detail = error instanceof Error ? (error.cause instanceof Error ? error.cause.message : error.message) : String(error)
    throw new SourceError(source, "offline", `${source} could not be reached (${detail}). Check the network or proxy.`)
  }
  if (response.status === 404) throw new SourceError(source, "not-found", `${source} has no such entry (HTTP 404).`)
  if (!response.ok) throw new SourceError(source, "http", `${source} answered HTTP ${response.status}.`)
  return response
}

export async function readJson(source: string, response: Response): Promise<unknown> {
  try {
    return await response.json()
  } catch {
    throw new SourceError(source, "invalid", `${source} sent a reply that is not valid JSON.`)
  }
}

export const describe = (error: unknown) => (error instanceof Error ? error.message : String(error))

/**
 * Reads a text body of at most `maxBytes`, refusing a larger one before it is all downloaded: a source added by
 * the owner is trusted no further than its size.
 */
export async function readLimitedText(source: string, response: Response, maxBytes: number): Promise<string> {
  const declared = Number(response.headers.get("content-length") ?? "")
  const tooLarge = () => new SourceError(source, "invalid", `${source} sent more than ${Math.round(maxBytes / 1024)} KiB; a catalogue that large is not read.`)
  if (Number.isFinite(declared) && declared > maxBytes) throw tooLarge()
  const reader = response.body?.getReader()
  let text: string
  if (!reader) {
    text = await response.text()
    if (text.length > maxBytes) throw tooLarge()
  } else {
    const chunks: Uint8Array[] = []
    let size = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > maxBytes) {
        await reader.cancel().catch(() => undefined)
        throw tooLarge()
      }
      chunks.push(value)
    }
    const all = new Uint8Array(size)
    let offset = 0
    for (const chunk of chunks) {
      all.set(chunk, offset)
      offset += chunk.byteLength
    }
    text = new TextDecoder().decode(all)
  }
  return text
}

export async function readLimitedJson(source: string, response: Response, maxBytes: number): Promise<unknown> {
  const text = await readLimitedText(source, response, maxBytes)
  try {
    return JSON.parse(text) as unknown
  } catch {
    throw new SourceError(source, "invalid", `${source} sent a reply that is not valid JSON.`)
  }
}
