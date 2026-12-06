/**
 * Smooth wheel scrolling with a slight elastic stretch at either end of the page.
 *
 * A mouse wheel moves the page in jumps of about a hundred pixels; here each notch moves a target and the page eases
 * toward it. A trackpad already scrolls smoothly, so small or fractional wheel steps are left to the browser. When
 * the page is at an end and the wheel keeps pushing, the content stretches a little against resistance; it springs
 * back when the wheel pauses, or at once when the wheel turns the other way.
 *
 * The page's scroll container belongs to the app, so nothing here changes it except its scroll position, and every
 * listener is removed again by the returned function. With reduced motion requested, nothing is attached.
 */

/** The furthest the content stretches past an end, in pixels. */
export const MAX_STRETCH = 26
/** The share of the remaining distance covered each frame. */
export const EASE = 0.16
/** Wheel steps smaller than this are a trackpad's. A mouse notch on a scaled display is often fractional, so size alone decides. */
const NOTCH = 20
/** How long the wheel is quiet before the stretch lets go. */
const RELEASE_MS = 110

/** One frame of easing from `current` toward `target`; lands exactly when within half a pixel. */
export function stepToward(current: number, target: number): number {
  const gap = target - current
  return Math.abs(gap) < 0.5 ? target : current + gap * EASE
}

/** The stretch after one more wheel step of `delta` pushing against an end: it resists more the further it goes. */
export function stretch(over: number, delta: number): number {
  const direction = Math.sign(delta)
  const room = 1 - Math.min(1, Math.abs(over) / MAX_STRETCH)
  const next = over + direction * Math.abs(delta) * 0.14 * room
  return Math.max(-MAX_STRETCH, Math.min(MAX_STRETCH, next))
}

/** A wheel step in pixels, whatever unit the browser reports it in. */
export function pixelsOf(delta: number, mode: number, page: number): number {
  return mode === 1 ? delta * 16 : mode === 2 ? delta * page : delta
}

/** Whether a wheel step is one notch of a mouse wheel rather than a piece of a trackpad's gesture. */
export const isNotch = (pixels: number) => Math.abs(pixels) >= NOTCH

function scrollerOf(node: HTMLElement): HTMLElement | undefined {
  for (let parent = node.parentElement; parent; parent = parent.parentElement) {
    const overflow = getComputedStyle(parent).overflowY
    if (overflow === "auto" || overflow === "scroll" || overflow === "overlay") return parent
  }
  return undefined
}

/** Whether something between the wheel's target and the page can itself scroll that way (a text box, a dialog list). */
function innerCanScroll(target: EventTarget | null, scroller: HTMLElement, pixels: number): boolean {
  for (let node = target as HTMLElement | null; node && node !== scroller; node = node.parentElement) {
    if (!(node instanceof HTMLElement)) continue
    const overflow = getComputedStyle(node).overflowY
    if ((overflow === "auto" || overflow === "scroll") && node.scrollHeight > node.clientHeight) {
      const atTop = node.scrollTop <= 0
      const atBottom = node.scrollTop + node.clientHeight >= node.scrollHeight - 1
      if ((pixels < 0 && !atTop) || (pixels > 0 && !atBottom)) return true
    }
  }
  return false
}

/** Attaches the behaviour to the scroll container above `content`, which is the element that stretches. */
export function attachSmoothScroll(content: HTMLElement): () => void {
  if (typeof window === "undefined" || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return () => undefined
  const scroller = scrollerOf(content)
  if (!scroller) return () => undefined

  let target = scroller.scrollTop
  let current = scroller.scrollTop
  let last = scroller.scrollTop
  let frame = 0
  let over = 0
  let release: ReturnType<typeof setTimeout> | undefined
  const max = () => Math.max(0, scroller.scrollHeight - scroller.clientHeight)

  function paint() {
    content.style.transform = over === 0 ? "" : `translateY(${-over}px)`
  }

  function springBack() {
    clearTimeout(release)
    if (over === 0) return
    over = 0
    // An overshooting curve gives the slight bounce; the transition is removed once it has played.
    content.style.transition = "transform 560ms cubic-bezier(0.34, 1.56, 0.64, 1)"
    paint()
    setTimeout(() => {
      if (over === 0) content.style.transition = ""
    }, 600)
  }

  function run() {
    frame = 0
    current = stepToward(current, target)
    last = current
    scroller!.scrollTo({ top: current, behavior: "instant" as ScrollBehavior })
    if (current !== target) frame = requestAnimationFrame(run)
  }

  function onWheel(event: WheelEvent) {
    if (event.ctrlKey || event.defaultPrevented) return
    const pixels = pixelsOf(event.deltaY, event.deltaMode, scroller!.clientHeight)
    if (pixels === 0 || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return
    if (innerCanScroll(event.target, scroller!, pixels)) return
    const top = max()
    const atEnd = (pixels > 0 && current >= top - 0.5) || (pixels < 0 && current <= 0.5)

    if (atEnd) {
      // Pushing against an end: stretch, and let go on a pause.
      event.preventDefault()
      content.style.transition = ""
      over = stretch(over, pixels)
      paint()
      clearTimeout(release)
      release = setTimeout(springBack, RELEASE_MS)
      return
    }
    // Turning away from a stretched end lets it spring back while the page moves.
    if (over !== 0 && Math.sign(pixels) !== Math.sign(over)) springBack()
    if (!isNotch(pixels)) {
      target = current = scroller!.scrollTop
      return
    }
    event.preventDefault()
    target = Math.max(0, Math.min(top, target + pixels))
    if (!frame) frame = requestAnimationFrame(run)
  }

  /** Any other way of scrolling (scrollbar, keys, a link) moves the page itself; follow it instead of fighting it. */
  function onScroll() {
    if (Math.abs(scroller!.scrollTop - last) > 1.5) {
      cancelAnimationFrame(frame)
      frame = 0
      target = current = last = scroller!.scrollTop
    }
  }

  scroller.addEventListener("wheel", onWheel, { passive: false })
  scroller.addEventListener("scroll", onScroll, { passive: true })
  return () => {
    scroller.removeEventListener("wheel", onWheel)
    scroller.removeEventListener("scroll", onScroll)
    cancelAnimationFrame(frame)
    clearTimeout(release)
    content.style.transform = ""
    content.style.transition = ""
  }
}
