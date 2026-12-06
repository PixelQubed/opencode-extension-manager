/**
 * The details dialog grows out of the card that was clicked.
 *
 * The dialog belongs to the host, which gives plugins no hook for its motion, so this finds the dialog that holds a piece
 * of our content and plays animations on it: the box grows from the card's place to its own, the card's icon, name,
 * description and tags travel from where they were on the card to where they sit in the dialog, the description fades in
 * line by line, and the rest fades up behind them. Everything uses `translate`, `scale`, `clip-path` and `opacity`, which
 * leave the host's own placement of the dialog alone; the animations leave no style behind, and reduced motion skips
 * them. A dialog opened without a card to grow from rises from the bottom instead.
 */
import { flowUp } from "./rise"

export interface Box {
  readonly left: number
  readonly top: number
  readonly width: number
  readonly height: number
}
export type Part = "icon" | "body" | "name" | "desc" | "tags" | "meta" | "updated"
export interface Origin {
  readonly box: Box
  readonly parts: Partial<Record<Part, Box>>
}

/** Where each part of a card is, by the class the card gives it. */
const PART_SELECTORS: Record<Part, string> = {
  icon: ".oxm-icon",
  body: ".oxm-item-body",
  name: ".oxm-item-name",
  desc: ".oxm-desc",
  tags: ".oxm-tags",
  meta: ".oxm-meta-line",
  updated: ".oxm-updated",
}

/** How long the box takes to grow, in milliseconds. */
export const GROW_MS = 760
export const GROW_EASING = "cubic-bezier(0.2, 0.85, 0.2, 1)"
/** The pause between one line of text and the next, in milliseconds. */
export const LINE_MS = 55

const toBox = (rect: DOMRect): Box => ({ left: rect.left, top: rect.top, width: rect.width, height: rect.height })

let remembered: { origin: Origin; at: number } | undefined

/** Notes where a card and its parts are, for the dialog that may open from it next. */
export function rememberOrigin(card: HTMLElement): void {
  const box = card.getBoundingClientRect()
  if (box.width === 0 || box.height === 0) return
  const parts: Partial<Record<Part, Box>> = {}
  for (const [part, selector] of Object.entries(PART_SELECTORS) as [Part, string][]) {
    const found = card.querySelector(selector)
    const rect = found?.getBoundingClientRect()
    if (rect && rect.width > 0 && rect.height > 0) parts[part] = toBox(rect)
  }
  remembered = { origin: { box: toBox(box), parts }, at: Date.now() }
}

/** The card the dialog opens from, if one was touched a moment ago. Used once. */
export function takeOrigin(now = Date.now()): Origin | undefined {
  const found = remembered
  remembered = undefined
  return found && now - found.at < 10_000 ? found.origin : undefined
}

/** The offset a part needs at the start of the growth to sit where it was on the card, given the box's own offset. */
export function partStart(from: Box, to: Box, box: { dx: number; dy: number }): { x: number; y: number; scale: number } {
  const scale = to.width > 0 ? Math.max(0.4, Math.min(1.6, from.width / to.width)) : 1
  return { x: from.left - (to.left + box.dx), y: from.top - (to.top + box.dy), scale }
}

/**
 * The offset a part inside the text column needs at the start, measured from the column itself: where it was on the card
 * relative to the card's column, less where it ends relative to the dialog's column.
 */
export function insideStart(from: Box, fromColumn: Box, to: Box, toColumn: Box): { x: number; y: number } {
  return { x: from.left - fromColumn.left - (to.left - toColumn.left), y: from.top - fromColumn.top - (to.top - toColumn.top) }
}

/** Which line each word is on, from the top of each: words within a couple of pixels of each other share a line. */
export function lineIndexes(tops: readonly number[]): number[] {
  const lines: number[] = []
  let line = -1
  let last = Number.NEGATIVE_INFINITY
  for (const top of tops) {
    if (top - last > 2) line++
    last = top
    lines.push(line)
  }
  return lines
}

const reduced = () => typeof window !== "undefined" && Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches)

/** Splits a paragraph's text into words and fades them in line by line, each line a little after the one above. */
export function fadeLines(element: HTMLElement, delay = 0, locale?: string): void {
  const text = element.textContent ?? ""
  if (!text.trim() || reduced()) return
  const segmenter = typeof Intl !== "undefined" && "Segmenter" in Intl ? new Intl.Segmenter(locale, { granularity: "word" }) : undefined
  const pieces = segmenter ? Array.from(segmenter.segment(text), (part) => part.segment) : (text.match(/\S+|\s+/g) ?? [text])
  element.textContent = ""
  const words: HTMLElement[] = []
  for (const piece of pieces) {
    if (!piece.trim()) {
      element.append(document.createTextNode(piece))
      continue
    }
    const span = document.createElement("span")
    span.textContent = piece
    element.append(span)
    words.push(span)
  }
  const lines = lineIndexes(words.map((word) => word.offsetTop))
  words.forEach((word, index) => {
    word.animate(
      [
        { opacity: 0, translate: "0 7px" },
        { opacity: 1, translate: "0 0" },
      ],
      { duration: 280, delay: delay + lines[index]! * LINE_MS, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)", fill: "backwards" },
    )
  })
}

/** Reveals a long text a block at a time, each block line by line, for the blocks that are on screen. */
export function revealBlocks(blocks: readonly HTMLElement[], visibleBottom: number, delay = 0): void {
  if (reduced()) return
  let at = delay
  for (const block of blocks) {
    const rect = block.getBoundingClientRect()
    if (rect.height === 0 || rect.top > visibleBottom) continue
    const lineHeight = Number.parseFloat(getComputedStyle(block).lineHeight) || 20
    const lines = Math.max(1, Math.min(12, Math.round(rect.height / lineHeight)))
    const duration = 140 + lines * 38
    block.animate([{ clipPath: "inset(0 0 100% 0)" }, { clipPath: "inset(0 0 0 0)" }], { duration, delay: at, easing: `steps(${lines}, end)`, fill: "backwards" })
    block.animate([{ opacity: 0 }, { opacity: 1 }], { duration, delay: at, easing: "ease-out", fill: "backwards" })
    at += Math.min(120, duration * 0.4)
  }
}

/**
 * Plays the entrance for the dialog around `root`. Call it once, as the dialog's content is created; it reads the card
 * the dialog opens from at once, then waits for the dialog to be in the document.
 */
export function enterDialog(root: HTMLElement, locale?: string, frames: (callback: () => void) => unknown = (callback) => requestAnimationFrame(callback)): () => void {
  const origin = takeOrigin()
  const leave = () => leaveDialog(root, origin)
  if (reduced()) {
    root.setAttribute("data-entered", "")
    return leave
  }
  let left = 14
  let started = false
  // The surface the user sees is the host's container around the dialog's content: it holds the background, the corners and
  // the shadow, so it is the box that grows.
  const surface = (dialog: HTMLElement) => dialog.closest<HTMLElement>('[data-slot="dialog-container"]') ?? dialog
  const ready = (dialog: HTMLElement) => surface(dialog).setAttribute("data-oxm-ready", "")
  // The dialog stays invisible until its entrance begins; if that never happens it shows anyway.
  const safety = setTimeout(() => {
    const dialog = root.closest<HTMLElement>('[role="dialog"]')
    if (dialog) ready(dialog)
    root.setAttribute("data-entered", "")
  }, 900)

  const attempt = () => {
    const dialog = root.closest<HTMLElement>('[role="dialog"]')
    if (!dialog) {
      if (--left > 0) frames(attempt)
      return
    }
    if (started) return
    started = true
    clearTimeout(safety)
    if (!origin) {
      ready(dialog)
      root.setAttribute("data-entered", "")
      flowUp({ closest: () => surface(dialog) })
      return
    }
    grow(surface(dialog), dialog, root, origin, locale)
    ready(dialog)
    root.setAttribute("data-entered", "")
  }
  attempt()
  return leave
}

/** How long the box takes to shrink back, in milliseconds. */
export const SHRINK_MS = 440

/**
 * Plays the exit for the dialog around `root`: the box compacts back to the card it grew from while its text fades.
 * The host removes the real dialog the moment it closes, so this animates a copy of it, drawn over the page and removed
 * when it has finished. Call it as the dialog's content is torn down; it does nothing if the dialog is already gone.
 */
export function leaveDialog(root: HTMLElement, origin: Origin | undefined): void {
  if (reduced() || !root.isConnected) return
  const surface = root.closest<HTMLElement>('[data-slot="dialog-container"]')
  if (!surface) return
  const rect = surface.getBoundingClientRect()
  if (rect.width === 0 || rect.height === 0) return
  const shell = surface.closest<HTMLElement>('[data-component]')
  const wrap = document.createElement("div")
  for (const attribute of Array.from(shell?.attributes ?? [])) if (attribute.name.startsWith("data-")) wrap.setAttribute(attribute.name, attribute.value)
  wrap.style.cssText = `position:fixed;left:${rect.left}px;top:${rect.top}px;width:${rect.width}px;height:${rect.height}px;margin:0;padding:0;inset-inline-end:auto;pointer-events:none;z-index:2147483000;transform:none;background:none;overflow:visible;`
  const copy = surface.cloneNode(true) as HTMLElement
  copy.style.cssText += `;width:${rect.width}px;height:${rect.height}px;margin:0;`
  wrap.append(copy)
  document.body.append(wrap)

  const dx = origin ? origin.box.left + origin.box.width / 2 - (rect.left + rect.width / 2) : 0
  const dy = origin ? origin.box.top + origin.box.height / 2 - (rect.top + rect.height / 2) : 24
  const insetX = origin ? Math.max(0, (rect.width - origin.box.width) / 2) : 0
  const insetY = origin ? Math.max(0, (rect.height - origin.box.height) / 2) : 0
  const easing = "cubic-bezier(0.5, 0, 0.2, 1)"
  const box = copy.animate(
    [
      { translate: "0 0", clipPath: "inset(0px 0px round 12px)" },
      { translate: `${dx}px ${dy}px`, clipPath: `inset(${insetY}px ${insetX}px round 10px)` },
    ],
    { duration: SHRINK_MS, easing, fill: "forwards" },
  )
  // The text goes first, then the box's own edge once it is back on the card.
  for (const child of Array.from(copy.children) as HTMLElement[]) {
    child.animate([{ opacity: 1 }, { opacity: 0 }], { duration: SHRINK_MS * 0.5, easing: "ease-out", fill: "forwards" })
  }
  copy.animate([{ opacity: 1 }, { opacity: 1, offset: 0.7 }, { opacity: 0 }], { duration: SHRINK_MS, easing: "linear", fill: "forwards" })
  const done = () => wrap.remove()
  box.addEventListener("finish", done)
  box.addEventListener("cancel", done)
  // Never leave the copy behind if the animation cannot finish.
  setTimeout(done, SHRINK_MS + 400)
}

function grow(surface: HTMLElement, dialog: HTMLElement, root: HTMLElement, origin: Origin, locale?: string): void {
  // Measure everything first: the animations change what is measured.
  const final = surface.getBoundingClientRect()
  const dx = origin.box.left + origin.box.width / 2 - (final.left + final.width / 2)
  const dy = origin.box.top + origin.box.height / 2 - (final.top + final.height / 2)
  const insetX = Math.max(0, (final.width - origin.box.width) / 2)
  const insetY = Math.max(0, (final.height - origin.box.height) / 2)
  const pieces = Array.from(root.querySelectorAll<HTMLElement>("[data-part]")).map((element) => ({ element, to: toBox(element.getBoundingClientRect()), part: element.getAttribute("data-part") as Part }))
  const tone = getComputedStyle(root).getPropertyValue("--oxm-tone").trim() || "#8a8a8a"
  const fill = `color-mix(in srgb, ${tone} 15%, rgb(44, 44, 44))`
  const ring = `inset 0 0 0 1px color-mix(in srgb, ${tone} 34%, transparent)`
  const clear = { backgroundColor: "rgba(44, 44, 44, 0)", boxShadow: "inset 0 0 0 1px rgba(0, 0, 0, 0)" }

  // The big box: it grows from the card's place, but only shows itself once the small boxes are on their way, so that
  // they seem to flow into it. Its background, border, shadow and glow are the host container's own, faded in.
  surface.animate(
    [
      { translate: `${dx}px ${dy}px`, clipPath: `inset(${insetY}px ${insetX}px round 10px)`, backgroundColor: "rgba(0, 0, 0, 0)", boxShadow: "none", borderColor: "transparent" },
      { backgroundColor: "rgba(0, 0, 0, 0)", boxShadow: "none", borderColor: "transparent", offset: 0.3 },
      { translate: "0 0", clipPath: "inset(0px 0px round 12px)" },
    ],
    { duration: GROW_MS, easing: GROW_EASING, fill: "backwards" },
  )
  surface.animate([{ opacity: 0 }, { opacity: 0, offset: 0.35 }, { opacity: 1 }], { duration: GROW_MS, easing: "ease-out", fill: "backwards", pseudoElement: "::before" })

  // Two small boxes leave the card: the icon, and the whole text column as one box (never one box per line of text). The parts
  // of the text travel inside their column, from where each was on the card, and are not boxes of their own.
  const column = pieces.find((piece) => piece.part === "body")
  const columnFrom = origin.parts.body
  for (const { element, to, part } of pieces) {
    const from = origin.parts[part]
    if (!from) {
      element.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 260, delay: GROW_MS * 0.35, easing: "ease-out", fill: "backwards" })
      continue
    }
    element.style.transformOrigin = "0 0"
    if (part === "icon" || part === "body") {
      const start = partStart(from, to, { dx, dy })
      const scale = part === "icon" ? start.scale : 1
      // The box starts the size of its place on the card, and uses the big box's easing so that it stays inside it.
      const cutX = Math.max(0, to.width - from.width / scale)
      const cutY = Math.max(0, to.height - from.height / scale)
      element.animate(
        [
          { translate: `${start.x}px ${start.y}px`, scale: String(scale), clipPath: `inset(0px ${cutX}px ${cutY}px 0px round 9px)` },
          { translate: "0 0", scale: "1", clipPath: "inset(0px 0px 0px 0px round 9px)" },
        ],
        { duration: GROW_MS, easing: GROW_EASING, fill: "backwards" },
      )
      element.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 220, easing: "ease-out", fill: "backwards" })
      // The box's own fill and edge, which dissolve into the big box as the two meet.
      element.animate(
        [
          { backgroundColor: part === "icon" ? fill : "rgba(44, 44, 44, 0)", boxShadow: ring, borderRadius: "9px" },
          { backgroundColor: part === "icon" ? fill : "rgba(44, 44, 44, 0)", boxShadow: ring, borderRadius: "9px", offset: 0.4 },
          { ...clear, borderRadius: "9px" },
        ],
        { duration: GROW_MS, easing: "ease-in-out", fill: "backwards" },
      )
      continue
    }
    if (!column || !columnFrom) {
      element.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 260, delay: GROW_MS * 0.35, easing: "ease-out", fill: "backwards" })
      continue
    }
    const inside = insideStart(from, columnFrom, to, column.to)
    // A name is smaller on the card than in the dialog; its line height says by how much.
    const scale = part === "name" && to.height > 0 ? Math.max(0.5, Math.min(1.2, from.height / to.height)) : 1
    element.animate(
      [
        { translate: `${inside.x}px ${inside.y}px`, scale: String(scale) },
        { translate: "0 0", scale: "1" },
      ],
      { duration: GROW_MS, easing: GROW_EASING, fill: "backwards" },
    )
  }

  // What has no counterpart on the card fades up once the boxes are most of the way there.
  const later = Array.from(root.querySelectorAll<HTMLElement>("[data-enter]"))
  later.forEach((element, index) => {
    element.animate(
      [
        { opacity: 0, translate: "0 10px" },
        { opacity: 1, translate: "0 0" },
      ],
      { duration: 300, delay: GROW_MS * 0.45 + index * 55, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)", fill: "backwards" },
    )
  })
  const footer = dialog.querySelector<HTMLElement>('[data-slot="dialog-footer"]')
  footer?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 260, delay: GROW_MS * 0.6, easing: "ease-out", fill: "backwards" })

  for (const text of root.querySelectorAll<HTMLElement>("[data-reveal]")) fadeLines(text, GROW_MS * 0.3, locale)
}
