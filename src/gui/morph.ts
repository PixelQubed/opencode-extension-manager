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
export type Part = "icon" | "name" | "desc" | "tags" | "meta" | "updated"
export interface Origin {
  readonly box: Box
  readonly parts: Partial<Record<Part, Box>>
}

/** Where each part of a card is, by the class the card gives it. */
const PART_SELECTORS: Record<Part, string> = {
  icon: ".oxm-icon",
  name: ".oxm-item-name",
  desc: ".oxm-desc",
  tags: ".oxm-tags",
  meta: ".oxm-meta-line",
  updated: ".oxm-updated",
}

/** How long the box takes to grow, in milliseconds. */
export const GROW_MS = 680
export const GROW_EASING = "cubic-bezier(0.2, 0.85, 0.2, 1)"
/** The pause between one line of text and the next, in milliseconds. */
export const LINE_MS = 120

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
      { duration: 460, delay: delay + lines[index]! * LINE_MS, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)", fill: "backwards" },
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
    const duration = 220 + lines * 70
    block.animate([{ clipPath: "inset(0 0 100% 0)" }, { clipPath: "inset(0 0 0 0)" }], { duration, delay: at, easing: `steps(${lines}, end)`, fill: "backwards" })
    block.animate([{ opacity: 0 }, { opacity: 1 }], { duration, delay: at, easing: "ease-out", fill: "backwards" })
    at += Math.min(260, duration * 0.55)
  }
}

/**
 * Plays the entrance for the dialog around `root`. Call it once, as the dialog's content is created; it reads the card
 * the dialog opens from at once, then waits for the dialog to be in the document.
 */
export function enterDialog(root: HTMLElement, locale?: string, frames: (callback: () => void) => unknown = (callback) => requestAnimationFrame(callback)): void {
  const origin = takeOrigin()
  if (reduced()) {
    root.setAttribute("data-entered", "")
    return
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
}

function grow(surface: HTMLElement, dialog: HTMLElement, root: HTMLElement, origin: Origin, locale?: string): void {
  // Measure everything first: the animations change what is measured.
  const final = surface.getBoundingClientRect()
  const dx = origin.box.left + origin.box.width / 2 - (final.left + final.width / 2)
  const dy = origin.box.top + origin.box.height / 2 - (final.top + final.height / 2)
  const insetX = Math.max(0, (final.width - origin.box.width) / 2)
  const insetY = Math.max(0, (final.height - origin.box.height) / 2)
  const pieces = Array.from(root.querySelectorAll<HTMLElement>("[data-part]")).map((element) => ({ element, to: toBox(element.getBoundingClientRect()), part: element.getAttribute("data-part") as Part }))

  surface.animate(
    [
      { translate: `${dx}px ${dy}px`, clipPath: `inset(${insetY}px ${insetX}px round 10px)`, opacity: 0 },
      { opacity: 1, offset: 0.1 },
      { translate: "0 0", clipPath: "inset(0px 0px round 12px)", opacity: 1 },
    ],
    { duration: GROW_MS, easing: GROW_EASING, fill: "backwards" },
  )

  for (const { element, to, part } of pieces) {
    const from = origin.parts[part]
    if (!from) {
      element.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 360, delay: GROW_MS * 0.4, easing: "ease-out", fill: "backwards" })
      continue
    }
    const start = partStart(from, to, { dx, dy })
    const scaled = part === "icon" || part === "name"
    element.style.transformOrigin = "0 0"
    element.animate(
      [
        { translate: `${start.x}px ${start.y}px`, scale: scaled ? String(start.scale) : "1", opacity: 0 },
        { opacity: 1, offset: 0.7 },
        { translate: "0 0", scale: "1", opacity: 1 },
      ],
      { duration: GROW_MS, easing: GROW_EASING, fill: "backwards" },
    )
  }

  // What has no counterpart on the card fades up once the box is most of the way there.
  const later = Array.from(root.querySelectorAll<HTMLElement>("[data-enter]"))
  later.forEach((element, index) => {
    element.animate(
      [
        { opacity: 0, translate: "0 12px" },
        { opacity: 1, translate: "0 0" },
      ],
      { duration: 420, delay: GROW_MS * 0.45 + index * 70, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)", fill: "backwards" },
    )
  })
  const footer = dialog.querySelector<HTMLElement>('[data-slot="dialog-footer"]')
  footer?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 360, delay: GROW_MS * 0.7, easing: "ease-out", fill: "backwards" })

  for (const text of root.querySelectorAll<HTMLElement>("[data-reveal]")) fadeLines(text, GROW_MS * 0.3, locale)
}
