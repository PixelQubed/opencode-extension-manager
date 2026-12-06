/**
 * The details dialog flows up from the bottom of the window and grows a little as it settles.
 *
 * The dialog itself belongs to the host, which gives plugins no hook for its motion, so this finds the dialog that holds
 * a piece of our content and plays one animation on it. It moves the `translate`, `scale` and `opacity` properties, which
 * combine with whatever `transform` the host uses to place the dialog instead of replacing it, so the dialog stays
 * centred. The animation leaves no style behind, and reduced motion skips it.
 */

/** What this needs of an element: to find its dialog. */
interface Finder {
  closest(selector: string): Animatable | null
}
interface Animatable {
  animate(keyframes: Record<string, string>[], options: Record<string, unknown>): unknown
}

/** From a hidden, low, slightly small dialog to its place. The curve overshoots a touch, which is the growing. */
export const RISE_KEYFRAMES: Record<string, string>[] = [
  { opacity: "0", translate: "0 64px", scale: "0.93" },
  { opacity: "1", translate: "0 0", scale: "1" },
]
export const RISE_OPTIONS = { duration: 460, easing: "cubic-bezier(0.2, 0.9, 0.25, 1.12)" }

/** Plays the rise on the dialog around `inside`; the dialog may not be in the document yet, so it tries for a few frames. */
export function flowUp(inside: Finder, frames: (callback: () => void) => unknown = (callback) => requestAnimationFrame(callback)): void {
  if (typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return
  let left = 12
  const attempt = () => {
    const dialog = inside.closest('[role="dialog"]')
    if (dialog) {
      dialog.animate(RISE_KEYFRAMES, RISE_OPTIONS)
      return
    }
    if (--left > 0) frames(attempt)
  }
  attempt()
}
