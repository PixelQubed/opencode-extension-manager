import { describe, expect, test } from "bun:test"
import { type Block, type Inline, inline, parseMarkdown, plain, publicImageUrl, safeImage, safeLink } from "../src/core/markdown"

const types = (blocks: readonly Block[]) => blocks.map((block) => block.type)
const text = (nodes: readonly Inline[]) => plain(nodes)

describe("README Markdown", () => {
  test("headings, paragraphs and rules", () => {
    const blocks = parseMarkdown("# Title\n\nSome *text*\nwrapped.\n\nSub\n---\n\n***\n\n## Two ##")
    expect(types(blocks)).toEqual(["heading", "paragraph", "heading", "hr", "heading"])
    expect(blocks[0]).toMatchObject({ level: 1 })
    expect(blocks[2]).toMatchObject({ level: 2 })
    expect(text((blocks[1] as unknown as { children: Inline[] }).children)).toBe("Some text wrapped.")
    expect(text((blocks[4] as unknown as { children: Inline[] }).children)).toBe("Two")
  })

  test("fenced and indented code keep their text exactly", () => {
    const blocks = parseMarkdown("```ts\nconst a = '<b>'\n  indented\n```\n\n    plain code\n    <script>x</script>")
    expect(blocks[0]).toEqual({ type: "code", lang: "ts", text: "const a = '<b>'\n  indented" })
    expect(blocks[1]).toEqual({ type: "code", lang: "", text: "plain code\n<script>x</script>" })
  })

  test("nested and task lists", () => {
    const blocks = parseMarkdown("- one\n- two\n  - nested\n- [x] done\n- [ ] open\n\n3. three\n4. four")
    const list = blocks[0] as Extract<Block, { type: "list" }>
    expect(list.ordered).toBe(false)
    expect(list.items).toHaveLength(4)
    expect(types(list.items[1]!.blocks)).toEqual(["paragraph", "list"])
    expect(list.items[2]!.task).toBe(true)
    expect(list.items[3]!.task).toBe(false)
    expect(blocks[1]).toMatchObject({ type: "list", ordered: true, start: 3 })
  })

  test("a loose list with blank lines stays one list", () => {
    const blocks = parseMarkdown("1. a\n\n2. b\n\n   more of b\n\n3. c")
    expect(blocks).toHaveLength(1)
    expect((blocks[0] as Extract<Block, { type: "list" }>).items).toHaveLength(3)
  })

  test("tables with alignment and escaped pipes", () => {
    const blocks = parseMarkdown("| Name | Value |\n| :--- | ---: |\n| `a|b` | x \\| y |\n| c |")
    const table = blocks[0] as Extract<Block, { type: "table" }>
    expect(table.align).toEqual(["left", "right"])
    expect(table.head.map(text)).toEqual(["Name", "Value"])
    expect(table.rows.map((row) => row.map(text))).toEqual([["a|b", "x | y"], ["c", ""]])
  })

  test("block quotes", () => {
    const blocks = parseMarkdown("> quoted\n> **bold**\n\nafter")
    expect(types(blocks)).toEqual(["quote", "paragraph"])
    expect(text(((blocks[0] as Extract<Block, { type: "quote" }>).blocks[0] as unknown as { children: Inline[] }).children)).toBe("quoted bold")
  })

  test("raw HTML becomes text; images become placeholders and are never sources of markup", () => {
    const blocks = parseMarkdown('<p align="center">\n  <img src="https://example.com/logo.png" alt="Logo" width="80">\n  <b>Hello</b> <script>alert(1)</script>\n</p>')
    expect(blocks).toHaveLength(1)
    const nodes = (blocks[0] as unknown as { children: Inline[] }).children
    expect(nodes.find((node) => node.type === "image")).toEqual({ type: "image", alt: "Logo", src: "https://example.com/logo.png" })
    expect(text(nodes)).toContain("Hello")
    expect(text(nodes)).toContain("alert(1)")
    expect(text(nodes)).not.toContain("<")
  })

  test("comments are removed", () => {
    expect(parseMarkdown("<!-- hidden\nstill hidden -->\nshown")).toEqual([{ type: "paragraph", children: [{ type: "text", text: "shown" }] }])
  })

  test("inline: code, emphasis, strike, links, images and autolinks", () => {
    expect(inline("a `<b>` c")).toEqual([{ type: "text", text: "a " }, { type: "code", text: "<b>" }, { type: "text", text: " c" }])
    expect(inline("**strong** and _em_ and ~~gone~~")).toEqual([
      { type: "strong", children: [{ type: "text", text: "strong" }] },
      { type: "text", text: " and " },
      { type: "em", children: [{ type: "text", text: "em" }] },
      { type: "text", text: " and " },
      { type: "del", children: [{ type: "text", text: "gone" }] },
    ])
    expect(inline("snake_case_name and 2 * 3 * 4")).toEqual([{ type: "text", text: "snake_case_name and 2 * 3 * 4" }])
    expect(inline("[docs](https://example.com/a_(b) \"t\")")).toEqual([{ type: "link", href: "https://example.com/a_(b)", children: [{ type: "text", text: "docs" }] }])
    expect(inline("[![npm](https://img.shields.io/x.svg)](https://npmjs.com/package/x)")).toEqual([
      { type: "link", href: "https://npmjs.com/package/x", children: [{ type: "image", alt: "npm", src: "https://img.shields.io/x.svg" }] },
    ])
    expect(inline("see https://example.com/page. Or <https://a.b/c>")).toEqual([
      { type: "text", text: "see " },
      { type: "link", href: "https://example.com/page", children: [{ type: "text", text: "https://example.com/page" }] },
      { type: "text", text: ". Or " },
      { type: "link", href: "https://a.b/c", children: [{ type: "text", text: "https://a.b/c" }] },
    ])
    expect(inline("\\*not em\\* &amp; &lt;tag&gt;")).toEqual([{ type: "text", text: "*not em* & <tag>" }])
    expect(inline("line  \nbreak")).toEqual([{ type: "text", text: "line" }, { type: "break" }, { type: "text", text: "break" }])
  })

  test("reference links and images", () => {
    const blocks = parseMarkdown("See [the docs][d] and [d].\n\n![logo][img]\n\n[d]: https://example.com/docs\n[img]: https://example.com/i.png \"Logo\"")
    const first = (blocks[0] as unknown as { children: Inline[] }).children
    expect(first.filter((node) => node.type === "link").map((node) => (node as { href: string }).href)).toEqual(["https://example.com/docs", "https://example.com/docs"])
    expect((blocks[1] as unknown as { children: Inline[] }).children[0]).toEqual({ type: "image", alt: "logo", src: "https://example.com/i.png" })
  })

  test("links are opened only to web addresses or the repository's own pages", () => {
    expect(safeLink("https://example.com")).toBe("https://example.com")
    expect(safeLink("javascript:alert(1)")).toBe("")
    expect(safeLink("JaVaScRiPt:alert(1)")).toBe("")
    expect(safeLink("data:text/html,x")).toBe("")
    expect(safeLink("file:///C:/x")).toBe("")
    expect(safeLink("#usage")).toBe("")
    expect(safeLink("docs/setup.md")).toBe("")
    expect(safeLink("docs/setup.md", "https://github.com/owner/repo")).toBe("https://github.com/owner/repo/blob/HEAD/docs/setup.md")
    expect(safeLink("./LICENSE", "https://github.com/owner/repo/")).toBe("https://github.com/owner/repo/blob/HEAD/LICENSE")
    expect(safeLink("../../../x", "https://github.com/owner/repo")).toBe("")
    expect(safeLink("docs/a.md", "https://evil.example/owner/repo")).toBe("")
  })

  test("very large or deeply nested input finishes", () => {
    const deep = ">".repeat(200) + " deep\n" + "- ".repeat(200) + "x\n" + "[".repeat(5000) + "*".repeat(5000)
    const started = performance.now()
    parseMarkdown(deep + "a\n".repeat(20_000))
    expect(performance.now() - started).toBeLessThan(3000)
  })
})

describe("safeImage", () => {
  const repo = "https://github.com/acme/tool"
  test("an https address loads; anything else stays a placeholder", () => {
    expect(safeImage("https://img.shields.io/npm/v/x.svg")).toBe("https://img.shields.io/npm/v/x.svg")
    expect(safeImage("http://example.com/a.png")).toBe("")
    expect(safeImage("data:image/png;base64,AAAA")).toBe("")
    expect(safeImage("javascript:alert(1)")).toBe("")
    expect(safeImage("file:///c:/a.png")).toBe("")
    expect(safeImage("//example.com/a.png")).toBe("")
    expect(safeImage("")).toBe("")
  })

  test("an address on the owner's machine or network is refused", () => {
    for (const bad of [
      "https://localhost/a.png",
      "https://127.0.0.1/a.png",
      "https://192.168.1.5/a.png",
      "https://2130706433/a.png",
      "https://0x7f.0.0.1/a.png",
      "https://[::1]/a.png",
      "https://intranet/a.png",
      "https://printer.local/a.png",
      "https://nas.lan/a.png",
      "https://img.example.com:8443/a.png",
      "https://user:secret@img.example.com/a.png",
    ]) {
      expect(safeImage(bad)).toBe("")
    }
    expect(publicImageUrl("https://img.shields.io/a.svg")).toBe(true)
    expect(publicImageUrl("https://raw.githubusercontent.com/o/r/HEAD/a.png")).toBe(true)
  })

  test("a GitHub blob address is read from the raw file", () => {
    expect(safeImage("https://github.com/acme/tool/blob/main/docs/a.png?raw=true")).toBe("https://raw.githubusercontent.com/acme/tool/main/docs/a.png")
    expect(safeImage("https://github.com/acme/tool/raw/main/a.png")).toBe("https://raw.githubusercontent.com/acme/tool/main/a.png")
  })

  test("a relative path is read from the repository's raw files, and cannot leave it", () => {
    expect(safeImage("docs/a.png", repo)).toBe("https://raw.githubusercontent.com/acme/tool/HEAD/docs/a.png")
    expect(safeImage("./a.png", `${repo}.git`)).toBe("https://raw.githubusercontent.com/acme/tool/HEAD/a.png")
    expect(safeImage("/a.png", repo)).toBe("https://raw.githubusercontent.com/acme/tool/HEAD/a.png")
    expect(safeImage("../../other/x/HEAD/a.png", repo)).toBe("")
    expect(safeImage("a.png", "")).toBe("")
    expect(safeImage("a.png", "https://example.com/acme/tool")).toBe("")
    expect(safeImage("a.png", "https://gitlab.com/acme/tool")).toBe("https://gitlab.com/acme/tool/-/raw/HEAD/a.png")
  })
})
