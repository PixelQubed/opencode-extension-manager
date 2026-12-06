/**
 * A small Markdown reader for package READMEs. It turns the text into a tree of plain values that the window
 * renders as ordinary elements, so nothing in a README is ever handed to the DOM as markup:
 *
 * - raw HTML is reduced to its text (an `<img>` becomes an image placeholder, `<br>` a line break, everything else
 *   is dropped and its text kept);
 * - images are read as nodes carrying their address and alternative text; what may be loaded is decided by safeImage;
 * - links keep their address for the window to open on request, after its own checks.
 *
 * It covers what READMEs use: ATX and setext headings, paragraphs, emphasis, strong, strikethrough, inline code,
 * fenced and indented code, block quotes, nested ordered, unordered and task lists, GFM tables, rules, links
 * (inline, reference and automatic) and images. Anything else is shown as text.
 */

export type Inline =
  | { readonly type: "text"; readonly text: string }
  | { readonly type: "code"; readonly text: string }
  | { readonly type: "strong" | "em" | "del"; readonly children: readonly Inline[] }
  | { readonly type: "link"; readonly href: string; readonly children: readonly Inline[] }
  | { readonly type: "image"; readonly alt: string; readonly src: string }
  | { readonly type: "break" }

export type Align = "" | "left" | "center" | "right"

export interface ListItem {
  /** `true` or `false` for a task item, undefined otherwise. */
  readonly task?: boolean
  readonly blocks: readonly Block[]
}

export type Block =
  | { readonly type: "heading"; readonly level: number; readonly children: readonly Inline[] }
  | { readonly type: "paragraph"; readonly children: readonly Inline[] }
  | { readonly type: "code"; readonly lang: string; readonly text: string }
  | { readonly type: "list"; readonly ordered: boolean; readonly start: number; readonly items: readonly ListItem[] }
  | { readonly type: "quote"; readonly blocks: readonly Block[] }
  | { readonly type: "table"; readonly align: readonly Align[]; readonly head: readonly (readonly Inline[])[]; readonly rows: readonly (readonly (readonly Inline[])[])[] }
  | { readonly type: "hr" }

type Refs = Map<string, string>

const FENCE = /^ {0,3}(`{3,}|~{3,})\s*([^`\s]*)[^`]*$/
const ATX = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/
const HR = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/
const QUOTE = /^ {0,3}> ?/
const ITEM = /^( {0,3})([-*+]|\d{1,9}[.)])(?:([ \t]+)(.*)|$)/
const HTML_BLOCK = /^ {0,3}<(?:\/?[a-zA-Z][a-zA-Z0-9-]*(?:\s[^>]*)?\/?>|!--)/
const DELIMITER = /^ *\|? *:?-+:? *(?:\| *:?-+:? *)*\|? *$/
const REF = /^ {0,3}\[([^\]]+)\]:[ \t]*<?([^\s>]+)>?(?:[ \t]+(?:"[^"]*"|'[^']*'|\([^)]*\)))?[ \t]*$/
/** Bytes of README text read at most, so a very large file cannot stall the window. */
export const MARKDOWN_LIMIT = 256 * 1024

const normaliseLabel = (label: string) => label.trim().replace(/\s+/g, " ").toLowerCase()

export function parseMarkdown(source: string): Block[] {
  const text = source
    .slice(0, MARKDOWN_LIMIT)
    .replace(/\r\n?/g, "\n")
    .replace(/<!--[\s\S]*?(?:-->|$)/g, "")
    .replace(/\t/g, "    ")
  const refs: Refs = new Map()
  const lines: string[] = []
  let fenced = ""
  for (const line of text.split("\n")) {
    const fence = FENCE.exec(line)
    if (fence) fenced = !fenced ? fence[1]![0]! : fence[1]![0] === fenced && !fence[2] ? "" : fenced
    const ref = !fenced && !fence ? REF.exec(line) : null
    if (ref) {
      const key = normaliseLabel(ref[1]!)
      if (!refs.has(key)) refs.set(key, ref[2]!)
      continue
    }
    lines.push(line)
  }
  return blocks(lines, refs, 0)
}

const blank = (line: string | undefined) => line === undefined || line.trim() === ""
const indentOf = (line: string) => line.length - line.trimStart().length

function startsBlock(line: string): boolean {
  if (FENCE.test(line) || ATX.test(line) || HR.test(line) || QUOTE.test(line) || HTML_BLOCK.test(line)) return true
  const item = ITEM.exec(line)
  // An ordered item interrupts a paragraph only when it starts at 1, as in CommonMark.
  return Boolean(item && item[4] !== undefined && item[4].trim() && (!/\d/.test(item[2]!) || /^1[.)]$/.test(item[2]!)))
}

function blocks(lines: readonly string[], refs: Refs, depth: number): Block[] {
  const out: Block[] = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i]!
    if (blank(line)) {
      i++
      continue
    }

    const fence = FENCE.exec(line)
    if (fence) {
      const marker = fence[1]!
      const indent = indentOf(line)
      const body: string[] = []
      i++
      while (i < lines.length) {
        const close = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(lines[i]!)
        if (close && close[1]![0] === marker[0] && close[1]!.length >= marker.length) {
          i++
          break
        }
        body.push(lines[i]!.slice(Math.min(indent, indentOf(lines[i]!))))
        i++
      }
      out.push({ type: "code", lang: fence[2]!.toLowerCase(), text: body.join("\n") })
      continue
    }

    const atx = ATX.exec(line)
    if (atx) {
      out.push({ type: "heading", level: atx[1]!.length, children: inline(atx[2] ?? "", refs) })
      i++
      continue
    }

    if (HR.test(line)) {
      out.push({ type: "hr" })
      i++
      continue
    }

    if (line.includes("|") && i + 1 < lines.length && DELIMITER.test(lines[i + 1]!) && lines[i + 1]!.includes("-")) {
      const head = cells(line)
      const align = cells(lines[i + 1]!).map((cell): Align => {
        const left = cell.startsWith(":")
        const right = cell.endsWith(":")
        return left && right ? "center" : right ? "right" : left ? "left" : ""
      })
      i += 2
      const rows: (readonly Inline[])[][] = []
      while (i < lines.length && !blank(lines[i]) && lines[i]!.includes("|") && !startsBlock(lines[i]!)) {
        const row = cells(lines[i]!)
        rows.push(head.map((_, column) => inline(row[column] ?? "", refs)))
        i++
      }
      out.push({ type: "table", align: head.map((_, column) => align[column] ?? ""), head: head.map((cell) => inline(cell, refs)), rows })
      continue
    }

    if (QUOTE.test(line)) {
      const body: string[] = []
      while (i < lines.length && !blank(lines[i])) {
        const current = lines[i]!
        if (QUOTE.test(current)) body.push(current.replace(QUOTE, ""))
        else if (startsBlock(current)) break
        else body.push(current)
        i++
      }
      out.push({ type: "quote", blocks: depth > 8 ? [{ type: "paragraph", children: inline(body.join("\n"), refs) }] : blocks(body, refs, depth + 1) })
      continue
    }

    const item = ITEM.exec(line)
    if (item && (item[4] === undefined || item[4].trim() || !blank(lines[i + 1]))) {
      const result = list(lines, i, refs, depth)
      out.push(result.block)
      i = result.next
      continue
    }

    if (indentOf(line) >= 4) {
      const body: string[] = []
      while (i < lines.length && (blank(lines[i]) || indentOf(lines[i]!) >= 4)) {
        body.push(lines[i]!.slice(4))
        i++
      }
      while (body.length && blank(body[body.length - 1])) body.pop()
      out.push({ type: "code", lang: "", text: body.join("\n") })
      continue
    }

    if (HTML_BLOCK.test(line)) {
      const body: string[] = []
      while (i < lines.length && !blank(lines[i])) body.push(lines[i++]!)
      const children = inline(body.join("\n"), refs)
      if (children.some((node) => node.type !== "break" && !(node.type === "text" && !node.text.trim()))) out.push({ type: "paragraph", children })
      continue
    }

    // A paragraph, or a setext heading when it is underlined.
    const body: string[] = []
    let level = 0
    while (i < lines.length && !blank(lines[i])) {
      const current = lines[i]!
      if (body.length && /^ {0,3}=+[ \t]*$/.test(current)) {
        level = 1
        i++
        break
      }
      if (body.length && /^ {0,3}-+[ \t]*$/.test(current)) {
        level = 2
        i++
        break
      }
      if (body.length && startsBlock(current)) break
      body.push(current.trimStart())
      i++
    }
    const children = inline(body.join("\n"), refs)
    out.push(level ? { type: "heading", level, children } : { type: "paragraph", children })
  }
  return out
}

function list(lines: readonly string[], from: number, refs: Refs, depth: number): { block: Block; next: number } {
  const first = ITEM.exec(lines[from]!)!
  const ordered = /\d/.test(first[2]!)
  const bullet = ordered ? first[2]!.slice(-1) : first[2]!
  const items: ListItem[] = []
  let i = from
  while (i < lines.length) {
    const match = ITEM.exec(lines[i]!)
    if (!match) break
    const sameKind = ordered ? /\d/.test(match[2]!) && match[2]!.endsWith(bullet) : match[2] === bullet
    if (!sameKind) break
    const content = match[4] ?? ""
    const gap = match[3]?.length ?? 1
    const width = match[1]!.length + match[2]!.length + (gap > 4 ? 1 : gap)
    const body = [gap > 4 ? " ".repeat(gap - 1) + content : content]
    i++
    while (i < lines.length) {
      const current = lines[i]!
      if (blank(current)) {
        let next = i + 1
        while (next < lines.length && blank(lines[next])) next++
        if (next < lines.length && indentOf(lines[next]!) >= width) {
          for (; i < next; i++) body.push("")
          continue
        }
        break
      }
      if (indentOf(current) >= width) {
        body.push(current.slice(width))
        i++
        continue
      }
      // A line that is not indented continues the item's paragraph unless it starts something else.
      if (!startsBlock(current) && !ITEM.test(current) && !blank(body[body.length - 1])) {
        body.push(current.trimStart())
        i++
        continue
      }
      break
    }
    const task = /^\[([ xX])\][ \t]+/.exec(body[0] ?? "")
    if (task) body[0] = body[0]!.slice(task[0].length)
    items.push({ task: task ? task[1] !== " " : undefined, blocks: depth > 8 ? [{ type: "paragraph", children: inline(body.join("\n"), refs) }] : blocks(body, refs, depth + 1) })
    while (i < lines.length && blank(lines[i])) {
      // A blank line between items keeps the list going.
      const next = lines.slice(i).find((candidate) => !blank(candidate))
      if (next && ITEM.test(next) && indentOf(next) < width) i++
      else break
    }
  }
  return { block: { type: "list", ordered, start: ordered ? Number.parseInt(first[2]!, 10) || 1 : 1, items }, next: i }
}

function cells(row: string): string[] {
  let text = row.trim()
  if (text.startsWith("|")) text = text.slice(1)
  if (text.endsWith("|") && !text.endsWith("\\|")) text = text.slice(0, -1)
  const out: string[] = []
  let current = ""
  let code = false
  for (let i = 0; i < text.length; i++) {
    const char = text[i]!
    if (char === "\\" && text[i + 1] === "|") {
      current += "|"
      i++
    } else if (char === "`") {
      code = !code
      current += char
    } else if (char === "|" && !code) {
      out.push(current.trim())
      current = ""
    } else current += char
  }
  out.push(current.trim())
  return out
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", copy: "©", reg: "®", mdash: "—", ndash: "–", hellip: "…" }

/** Decodes the common named and numeric character references; others stay as written. */
export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]+);/gi, (whole, name: string) => {
    if (name[0] === "#") {
      const code = name[1] === "x" || name[1] === "X" ? Number.parseInt(name.slice(2), 16) : Number.parseInt(name.slice(1), 10)
      return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : whole
    }
    return ENTITIES[name.toLowerCase()] ?? whole
  })
}

const attribute = (tag: string, name: string) => {
  const match = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i").exec(tag)
  return match ? decodeEntities(match[1] ?? match[2] ?? match[3] ?? "") : ""
}

const PUNCTUATION = /[!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~]/

/** Finds the `]` closing the bracket opened just before `from`, allowing nested brackets and code spans. */
function closingBracket(text: string, from: number): number {
  let depth = 1
  for (let i = from; i < text.length; i++) {
    const char = text[i]
    if (char === "\\") i++
    else if (char === "`") {
      const run = /^`+/.exec(text.slice(i))![0]
      const end = text.indexOf(run, i + run.length)
      if (end > 0) i = end + run.length - 1
    } else if (char === "[") depth++
    else if (char === "]" && --depth === 0) return i
  }
  return -1
}

/** Reads `(destination "title")` at `from`; returns the destination and where it ends. */
function destination(text: string, from: number): { href: string; end: number } | undefined {
  if (text[from] !== "(") return undefined
  let i = from + 1
  while (text[i] === " " || text[i] === "\n") i++
  let href = ""
  if (text[i] === "<") {
    const end = text.indexOf(">", i)
    if (end < 0) return undefined
    href = text.slice(i + 1, end)
    i = end + 1
  } else {
    let depth = 0
    while (i < text.length && !/\s/.test(text[i]!)) {
      if (text[i] === "\\" && i + 1 < text.length) {
        href += text[i + 1]
        i += 2
        continue
      }
      if (text[i] === "(") depth++
      if (text[i] === ")") {
        if (depth === 0) break
        depth--
      }
      href += text[i]
      i++
    }
  }
  while (text[i] === " " || text[i] === "\n") i++
  const quote = text[i]
  if (quote === '"' || quote === "'" || quote === "(") {
    const end = text.indexOf(quote === "(" ? ")" : quote, i + 1)
    if (end < 0) return undefined
    i = end + 1
    while (text[i] === " " || text[i] === "\n") i++
  }
  if (text[i] !== ")") return undefined
  return { href: decodeEntities(href), end: i + 1 }
}

export function inline(source: string, refs: Refs = new Map(), depth = 0): Inline[] {
  const out: Inline[] = []
  let buffer = ""
  const flush = () => {
    if (buffer) out.push({ type: "text", text: decodeEntities(buffer) })
    buffer = ""
  }
  const text = source
  let i = 0
  while (i < text.length) {
    const char = text[i]!
    const rest = text.slice(i)

    if (char === "\\") {
      if (text[i + 1] === "\n") {
        flush()
        out.push({ type: "break" })
        i += 2
        continue
      }
      if (text[i + 1] && PUNCTUATION.test(text[i + 1]!)) {
        buffer += text[i + 1]
        i += 2
        continue
      }
    }

    if (char === "\n") {
      const hard = / {2,}$/.test(buffer)
      buffer = buffer.replace(/ +$/, "")
      if (hard) {
        flush()
        out.push({ type: "break" })
      } else buffer += " "
      i++
      continue
    }

    if (char === "`") {
      const run = /^`+/.exec(rest)![0]
      const end = text.indexOf(run, i + run.length)
      // A closing run must be exactly as long as the opening one.
      if (end >= 0 && text[end + run.length] !== "`") {
        flush()
        let code = text.slice(i + run.length, end).replace(/\n/g, " ")
        if (/^ .* $/.test(code) && code.trim()) code = code.slice(1, -1)
        out.push({ type: "code", text: code })
        i = end + run.length
        continue
      }
      buffer += run
      i += run.length
      continue
    }

    if ((char === "!" && text[i + 1] === "[") || char === "[") {
      const image = char === "!"
      const open = i + (image ? 2 : 1)
      const close = closingBracket(text, open)
      if (close >= 0 && depth < 8) {
        const label = text.slice(open, close)
        let href: string | undefined
        let end = close + 1
        const target = destination(text, close + 1)
        if (target) {
          href = target.href
          end = target.end
        } else {
          const reference = /^\[([^\]]*)\]/.exec(text.slice(close + 1))
          const key = normaliseLabel(reference && reference[1] ? reference[1] : label)
          if (refs.has(key)) {
            href = refs.get(key)
            if (reference) end = close + 1 + reference[0].length
          }
        }
        if (href !== undefined) {
          flush()
          if (image) out.push({ type: "image", alt: plain(inline(label, refs, depth + 1)), src: href })
          else out.push({ type: "link", href, children: inline(label, refs, depth + 1) })
          i = end
          continue
        }
      }
    }

    if (char === "<") {
      const auto = /^<((?:https?|mailto):[^\s<>]+)>/i.exec(rest)
      if (auto) {
        flush()
        out.push({ type: "link", href: auto[1]!, children: [{ type: "text", text: auto[1]! }] })
        i += auto[0].length
        continue
      }
      const tag = /^<(\/?)([a-zA-Z][a-zA-Z0-9-]*)((?:\s[^<>]*)?)\/?>/.exec(rest)
      if (tag) {
        const name = tag[2]!.toLowerCase()
        if (name === "br") {
          flush()
          out.push({ type: "break" })
        } else if (name === "img" && !tag[1]) {
          flush()
          out.push({ type: "image", alt: attribute(tag[0], "alt"), src: attribute(tag[0], "src") })
        } else if (["p", "div", "h1", "h2", "h3", "h4", "h5", "h6", "li", "tr", "table"].includes(name) && buffer && !buffer.endsWith(" ")) {
          buffer += " "
        }
        // Every other tag is dropped and only its text kept.
        i += tag[0].length
        continue
      }
    }

    if (char === "h" && /^https?:\/\//.test(rest) && !/[\w/]$/.test(buffer)) {
      let url = /^https?:\/\/[^\s<>()]+(?:\([^\s<>()]*\)[^\s<>()]*)*/.exec(rest)![0]
      url = url.replace(/[.,;:!?'"*_~]+$/, "")
      if (url.length > 8) {
        flush()
        out.push({ type: "link", href: url, children: [{ type: "text", text: url }] })
        i += url.length
        continue
      }
    }

    if ((char === "*" || char === "_" || char === "~") && depth < 8) {
      const run = /^(?:\*+|_+|~+)/.exec(rest)![0]
      const size = char === "~" ? (run.length >= 2 ? 2 : 0) : Math.min(run.length, 2)
      const close = size ? emphasisEnd(text, i, char, size) : -1
      if (close >= 0) {
        flush()
        out.push({ type: char === "~" ? "del" : size === 2 ? "strong" : "em", children: inline(text.slice(i + size, close), refs, depth + 1) })
        i = close + size
        continue
      }
      buffer += run
      i += run.length
      continue
    }

    buffer += char
    i++
  }
  flush()
  return out
}

/**
 * Where the emphasis opened by `size` copies of `char` at `at` closes, or -1. `_` does not emphasise inside a word
 * (snake_case), no delimiter opens before a space or closes after one, and a single delimiter skips doubled ones.
 */
function emphasisEnd(text: string, at: number, char: string, size: number): number {
  const before = text[at - 1] ?? " "
  const after = text[at + size] ?? " "
  if (/\s/.test(after) || (char === "_" && /\w/.test(before))) return -1
  const marker = char.repeat(size)
  let search = at + size
  while (search < text.length) {
    const end = text.indexOf(marker, search)
    if (end < 0) return -1
    const inside = text.slice(at + size, end)
    const next = text[end + size] ?? " "
    const doubled = size === 1 && char !== "~" && (text[end - 1] === char || text[end + 1] === char)
    if (inside && !/\s$/.test(inside) && !(char === "_" && /\w/.test(next)) && !doubled) return end
    search = end + 1
  }
  return -1
}

/** The text of inline content, for alternative text and labels. */
export function plain(nodes: readonly Inline[]): string {
  return nodes
    .map((node) => (node.type === "text" || node.type === "code" ? node.text : node.type === "image" ? node.alt : node.type === "break" ? " " : "children" in node ? plain(node.children) : ""))
    .join("")
}

/**
 * Where a README link may go: an absolute `https:` or `http:` address, or a path resolved against the package's
 * repository page. Anything else (`javascript:`, `file:`, `data:`, a bare anchor) is shown as text only.
 */
export function safeLink(href: string, base = ""): string {
  const trimmed = href.trim()
  if (!trimmed || trimmed.startsWith("#")) return ""
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) return /^https?:\/\/[^\s/]/i.test(trimmed) ? trimmed : ""
  if (!/^https:\/\/(github\.com|gitlab\.com)\/[^/\s]+\/[^/\s]+\/?$/i.test(base)) return ""
  try {
    const root = base.replace(/\/+$/, "")
    const url = new URL(trimmed.replace(/^\.\//, ""), `${root}/blob/HEAD/`)
    // A relative link stays inside the repository it came from.
    return url.protocol === "https:" && url.href.toLowerCase().startsWith(`${root.toLowerCase()}/`) ? url.href : ""
  } catch {
    return ""
  }
}

/**
 * Whether an image may be requested from this address: `https:`, no credentials, no port, and a public-looking name. The
 * window asks for README images itself, so the main process's address guard does not stand in front of them; refusing
 * IP addresses, `localhost`, single-label and local-network names keeps a README from making the window call a
 * service on the owner's machine or network. A redirect or a name that resolves privately is not caught here.
 */
export function publicImageUrl(value: string): boolean {
  try {
    const url = new URL(value)
    if (url.protocol !== "https:" || url.username || url.password || url.port) return false
    const host = url.hostname.toLowerCase().replace(/\.$/, "")
    if (!host.includes(".") || host.startsWith("[") || /^[0-9.]+$/.test(host) || /^0x/i.test(host)) return false
    return !/\.(localhost|local|internal|intranet|lan|home|corp|test|invalid|example)$/.test(host)
  } catch {
    return false
  }
}

/**
 * Where a README image may be loaded from: a public `https:` address (see publicImageUrl), or a path inside the package's
 * repository page, which is read from the repository's raw files. A GitHub "blob" address is turned into its raw file.
 * Anything else (`http:`, `data:`, `file:`, a private or numeric host, a path with no known repository, a path that climbs
 * out of it) gives "" and the image stays a placeholder.
 */
export function safeImage(src: string, base = ""): string {
  const trimmed = src.trim()
  if (!trimmed) return ""
  const github = /^https:\/\/github\.com\/([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/i.exec(base)
  const gitlab = /^https:\/\/gitlab\.com\/([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/i.exec(base)
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed) || trimmed.startsWith("//")) {
    if (!/^https:\/\/[^\s/]/i.test(trimmed)) return ""
    const blob = /^https:\/\/github\.com\/([^/\s]+)\/([^/\s]+)\/(?:blob|raw)\/(.+)$/i.exec(trimmed)
    const address = blob ? `https://raw.githubusercontent.com/${blob[1]}/${blob[2]}/${blob[3]!.replace(/\?raw=true$/i, "")}` : trimmed
    return publicImageUrl(address) ? address : ""
  }
  const root = github ? `https://raw.githubusercontent.com/${github[1]}/${github[2]}/HEAD/` : gitlab ? `https://gitlab.com/${gitlab[1]}/${gitlab[2]}/-/raw/HEAD/` : ""
  if (!root) return ""
  try {
    const url = new URL(trimmed.replace(/^\.\//, "").replace(/^\//, ""), root)
    return url.protocol === "https:" && url.href.startsWith(root) ? url.href : ""
  } catch {
    return ""
  }
}
