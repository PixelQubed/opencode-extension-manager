/**
 * Layout for the manager's own elements, modelled on Settings › Extensions: pill tabs, a section heading with its
 * actions on the right, and bordered cards of rows. Colours, fonts and radii come from the app's theme tokens only,
 * so the page follows the user's theme, light or dark; every class is prefixed `oxm-`.
 */
const border = "var(--v2-border-border-muted, rgba(127, 127, 127, 0.2))"
const muted = "var(--v2-text-text-muted, #8f8f8f)"
// Warning text mixes in the body text colour so it keeps AA contrast on both light and dark backgrounds.
const warn = "color-mix(in srgb, var(--v2-state-fg-warning) 55%, var(--v2-text-text-base))"
const success = "color-mix(in srgb, var(--v2-state-fg-success) 80%, var(--v2-text-text-base))"
const danger = "var(--v2-state-fg-danger, #e5484d)"
const info = "var(--v2-state-fg-info, #3e9bf5)"
const focus = "2px solid var(--v2-border-border-focus, Highlight)"

/** A tag tone: its text colour and a faint wash of the same colour behind it. */
const tone = (name: string, colour: string) =>
  `.oxm-tag[data-tone="${name}"] { color: ${colour}; background: color-mix(in srgb, ${colour} 13%, transparent); }`

const AVATARS = ["gray", "purple", "pink", "orange", "green", "cyan", "blue", "yellow", "red"]

export const styles = `
/* Page */
.oxm-page { display: flex; flex-direction: column; gap: 16px; min-width: 0; }
.oxm-tabs { display: flex; align-items: center; justify-content: space-between; gap: 8px 12px; flex-wrap: wrap; }
.oxm-section { display: flex; flex-direction: column; gap: 10px; min-width: 0; }
.oxm-section-head { display: flex; align-items: center; justify-content: space-between; gap: 6px 12px; flex-wrap: wrap; min-height: 28px; }
.oxm-section-title { display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap; min-width: 0; }
.oxm-section-title h3 { margin: 0; font-size: 13px; font-weight: 550; color: var(--v2-text-text-base); }
.oxm-section-actions { display: flex; align-items: center; gap: 4px; flex-wrap: wrap; margin-inline-start: auto; }
.oxm-filters { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; min-width: 0; }
.oxm-search { flex: 1 1 200px; min-width: 160px; max-width: 340px; }
.oxm-pane { display: flex; flex-direction: column; gap: 10px; min-width: 0; }
.oxm-pane[hidden] { display: none; }
/* Discover's one toolbar row: the search box takes what the buttons leave */
.oxm-toolbar { display: flex; align-items: center; gap: 6px; min-width: 0; }
.oxm-toolbar .oxm-search { flex: 1 1 140px; min-width: 120px; max-width: none; }
.oxm-filter-group { display: flex; align-items: center; gap: 4px; flex-wrap: wrap; margin-inline-start: auto; }

/* Pill tabs and segmented choices, as the native MCPs / Plugins / Skills tabs */
.oxm-segmented { display: inline-flex; align-items: center; gap: 2px; flex-wrap: wrap; }
.oxm-segmented button {
  display: inline-flex; align-items: center; gap: 6px; height: 26px; padding: 0 10px; border: 0; border-radius: 6px;
  font: inherit; font-size: 12.5px; color: ${muted}; background: transparent; cursor: pointer; white-space: nowrap;
}
.oxm-segmented button:hover { color: var(--v2-text-text-base); }
.oxm-segmented button[aria-selected="true"], .oxm-segmented button[aria-pressed="true"] {
  color: var(--v2-text-text-base); background: var(--v2-background-bg-layer-03, rgba(127, 127, 127, 0.18)); font-weight: 530;
}
.oxm-segmented button:focus-visible { outline: ${focus}; outline-offset: 1px; }
.oxm-count {
  min-width: 16px; height: 16px; padding: 0 4px; border-radius: 8px; box-sizing: border-box; font-size: 10.5px;
  display: inline-flex; align-items: center; justify-content: center; font-variant-numeric: tabular-nums;
  background: var(--v2-background-bg-layer-02, rgba(127, 127, 127, 0.14)); color: ${muted};
}

/* Results: one bordered card of rows, or a grid of tiles */
.oxm-results {
  display: flex; flex-direction: column; min-width: 0; border-radius: 10px; border: 0.5px solid ${border};
  background: var(--v2-background-bg-layer-01, transparent);
}
.oxm-item { position: relative; display: flex; align-items: center; gap: 14px; padding: 12px 16px; min-width: 0; }
.oxm-item + .oxm-item { border-top: 0.5px solid ${border}; }
/* The category identifier: an inset glow in the category's colour with a darker inset shadow under it. The pointer moves them
   (--mx and --my, set by trackPointer) in opposite directions at different rates, so the card looks a little parallaxed.
   At rest the colour sits along the top edge; on hover it spreads evenly. Both states hold the same three shadows, so the
   change animates. */
.oxm-item { --oxm-amber: #c4a566; }
.oxm-item[data-tone]::before, .oxm-item[data-glow]::before {
  content: ""; position: absolute; inset: 0; border-radius: inherit; pointer-events: none;
  box-shadow:
    inset 0 0 0 0.5px color-mix(in srgb, var(--oxm-tone, ${muted}) 9%, transparent),
    inset 0 14px 22px -15px color-mix(in srgb, var(--oxm-tone, ${muted}) 22%, transparent),
    inset 0 -11px 17px -10px rgba(0, 0, 0, 0.42);
  transition: box-shadow 320ms cubic-bezier(0.2, 0.7, 0.2, 1);
}
.oxm-item[data-tone]:hover::before, .oxm-item[data-tone]:focus-within::before, .oxm-item[data-glow]:hover::before, .oxm-item[data-glow]:focus-within::before {
  box-shadow:
    inset 0 0 0 0.5px color-mix(in srgb, var(--oxm-tone, ${muted}) 15%, transparent),
    inset calc(var(--mx, 0) * -8px) calc(var(--my, 0) * -8px) 22px -7px color-mix(in srgb, var(--oxm-tone, ${muted}) 22%, transparent),
    inset calc(var(--mx, 0) * 5px) calc(var(--my, 0) * 5px + 4px) 18px -8px rgba(0, 0, 0, 0.5);
}
/* No category known: a neutral glow, red when the plugin failed. */
.oxm-item[data-glow="neutral"] { --oxm-tone: ${muted}; }
.oxm-item[data-glow="danger"] { --oxm-tone: ${danger}; }
/* Discover draws its rows in windowed chunks (see windowed.tsx); the rows of one chunk continue the list's rules into the next. */
.oxm-chunk { min-width: 0; }
.oxm-chunk + .oxm-chunk > .oxm-item:first-child { border-top: 0.5px solid ${border}; }
.oxm-results[data-layout="list"] > .oxm-item:first-child, .oxm-results[data-layout="list"] > .oxm-chunk:first-child > .oxm-item:first-child { border-radius: 10px 10px 0 0; }
.oxm-results[data-layout="list"] > .oxm-item:last-child, .oxm-results[data-layout="list"] > .oxm-chunk:last-child > .oxm-item:last-child { border-radius: 0 0 10px 10px; }
.oxm-results[data-layout="list"] > .oxm-item:only-child, .oxm-results[data-layout="list"] > .oxm-chunk:only-child > .oxm-item:only-child { border-radius: 10px; }
.oxm-results[data-layout="list"] .oxm-item:hover { background: color-mix(in srgb, var(--v2-background-bg-layer-02, rgba(127, 127, 127, 0.14)) 55%, transparent); }
.oxm-item-body { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 3px; }
.oxm-item-head { display: flex; align-items: center; gap: 6px 8px; flex-wrap: wrap; min-width: 0; }
.oxm-item-name {
  font: inherit; font-size: 13.5px; font-weight: 550; color: var(--v2-text-text-base); background: none; border: 0; padding: 0;
  cursor: pointer; text-align: start; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.oxm-item-name:hover { text-decoration: underline; text-underline-offset: 2px; }
.oxm-item-name:focus-visible { outline: ${focus}; outline-offset: 2px; border-radius: 3px; }
.oxm-item .oxm-desc { margin: 0; font-size: 12px; line-height: 1.4; color: ${muted}; overflow-wrap: anywhere; }
.oxm-item-spec { margin: 0; color: ${muted}; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.oxm-item-error { margin: 0; font-size: 12px; color: ${danger}; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.oxm-item[data-status="disabled"] .oxm-item-name { color: ${muted}; }
.oxm-actions { display: flex; align-items: center; gap: 6px; flex-shrink: 0; }

.oxm-results[data-layout="grid"], .oxm-chunk[data-layout="grid"] {
  display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 250px), 1fr)); gap: 12px;
}
.oxm-results[data-layout="grid"] { border: 0; background: none; border-radius: 0; }
.oxm-results[data-layout="grid"] > .oxm-chunk { grid-column: 1 / -1; }
.oxm-results[data-layout="grid"] .oxm-item {
  display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: start;
  gap: 8px 10px; padding: 11px 12px; border-radius: 10px; border: 0.5px solid ${border};
  background: var(--v2-background-bg-layer-01, transparent);
}
.oxm-results[data-layout="grid"] .oxm-item + .oxm-item, .oxm-results[data-layout="grid"] .oxm-chunk + .oxm-chunk > .oxm-item:first-child { border-top: 0.5px solid ${border}; }
.oxm-results[data-layout="grid"] .oxm-item:hover { border-color: var(--v2-border-border-base, ${border}); }
.oxm-results[data-layout="grid"] .oxm-item-body { gap: 4px; }
.oxm-results[data-layout="grid"] .oxm-desc { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; line-height: 1.35; }
.oxm-results[data-layout="grid"] .oxm-tags { gap: 3px; }
.oxm-results[data-layout="grid"] .oxm-meta-line { gap: 1px 8px; font-size: 11px; }
/* A faint rule between the description and the tag bubbles: soft at both edges, strongest in the middle */
.oxm-results[data-layout="grid"] .oxm-desc + .oxm-tags { position: relative; margin-top: 8px; padding-top: 10px; }
.oxm-results[data-layout="grid"] .oxm-desc + .oxm-tags::before {
  content: ""; position: absolute; top: 0; inset-inline: 0; height: 1px; pointer-events: none;
  background: linear-gradient(90deg, transparent 0%, color-mix(in srgb, var(--v2-text-text-base, #8a8a8a) 38%, transparent) 50%, transparent 100%);
}
/* "Updated …" always has a row to itself, under the category and figures */
.oxm-updated { font-size: 11px; line-height: 14px; min-height: 14px; color: ${muted}; min-width: 0; font-variant-numeric: tabular-nums; }
/* Rows whose content arrives after the card is drawn keep their place, so a card never grows while it is scrolled past */
.oxm-meta-line { min-height: 1.35em; }
.oxm-results[data-layout="grid"] .oxm-tags { min-height: 18px; }
.oxm-results[data-layout="grid"] .oxm-desc[data-reserve] { min-height: 2.7em; }
.oxm-results[data-layout="list"] .oxm-desc[data-reserve] { min-height: 1.4em; }
.oxm-results[data-layout="grid"] .oxm-item[data-installed] .oxm-updated { padding-inline-end: 30px; }
/* Controls: the view eye, or the update arrow and on/off switch, in the top right corner; the more-actions menu bottom right.
   In the list layout they sit in the row, in that order. */
.oxm-corner { display: flex; align-items: center; gap: 6px; flex-shrink: 0; }
.oxm-results[data-layout="grid"] .oxm-corner { position: absolute; top: 8px; inset-inline-end: 10px; z-index: 1; }
.oxm-results[data-layout="grid"] .oxm-item-head { padding-inline-end: 32px; }
.oxm-results[data-layout="grid"] .oxm-item[data-installed] .oxm-item-head { padding-inline-end: 70px; }
.oxm-results[data-layout="grid"] .oxm-actions { position: absolute; inset-inline-end: 10px; bottom: 8px; }
.oxm-results[data-layout="grid"] .oxm-item[data-installed] .oxm-item-spec { padding-inline-end: 30px; }
.oxm-results[data-layout="grid"] .oxm-item[data-installed] { padding-bottom: 14px; }
.oxm-item { cursor: pointer; }
.oxm-results[data-layout="list"] .oxm-desc { display: -webkit-box; -webkit-line-clamp: 1; -webkit-box-orient: vertical; overflow: hidden; }

/* Motion: hover and focus ease in, a tab fades in when it is shown, rows settle in as they are drawn. All of it stops for reduced motion. */
.oxm-item { transition: background-color 200ms ease, border-color 200ms ease, transform 200ms ease, box-shadow 200ms ease; animation: oxm-rise 220ms ease backwards; }
.oxm-results[data-layout="grid"] .oxm-item:hover { transform: translateY(-1px); }
.oxm-pane:not([hidden]) { animation: oxm-fade 200ms ease backwards; }
.oxm-chip, .oxm-item-name, .oxm-tag { transition: color 160ms ease, background-color 160ms ease, border-color 160ms ease; }
.oxm-icon { transition: transform 200ms ease; }
.oxm-item:hover .oxm-icon { transform: scale(1.04); }
@keyframes oxm-fade { from { opacity: 0; } to { opacity: 1; } }
@keyframes oxm-rise { from { opacity: 0; transform: translateY(4px); } to { opacity: 1; transform: none; } }
@media (prefers-reduced-motion: reduce) {
  [class*="oxm-"], [class*="oxm-"]::before, [class*="oxm-"]::after { animation: none !important; transition: none !important; }
  .oxm-results[data-layout="grid"] .oxm-item:hover, .oxm-item:hover .oxm-icon { transform: none; }
}

/* The view eye: a picture, shut until the pointer is anywhere on the card, then the lid opens */
.oxm-eye { flex: none; display: inline-flex; align-items: center; justify-content: center; width: 20px; height: 20px; color: ${muted}; pointer-events: none; transition: color 220ms ease, transform 260ms cubic-bezier(0.34, 1.4, 0.64, 1); }
.oxm-eye svg { overflow: visible; }
.oxm-eye-shut { transition: opacity 200ms ease; }
.oxm-eye-open { opacity: 0; transform-box: fill-box; transform-origin: center; transform: scaleY(0.15); transition: opacity 200ms ease, transform 300ms cubic-bezier(0.34, 1.4, 0.64, 1); }
.oxm-item:hover .oxm-eye, .oxm-item:focus-within .oxm-eye { color: var(--v2-text-text-base); transform: scale(1.08); }
.oxm-item:hover .oxm-eye-shut, .oxm-item:focus-within .oxm-eye-shut { opacity: 0; }
.oxm-item:hover .oxm-eye-open, .oxm-item:focus-within .oxm-eye-open { opacity: 1; transform: scaleY(1); }
/* The eye is the more-options menu: the host's menu button lies over the picture, invisible, and the eye grows when pointed at */
.oxm-eye-menu { flex: none; position: relative; display: inline-flex; align-items: center; justify-content: center; width: 26px; height: 26px; border-radius: 8px; }
.oxm-eye-menu > :not(.oxm-eye) { position: absolute; inset: 0; opacity: 0; display: flex; }
.oxm-eye-menu > :not(.oxm-eye) * { width: 100%; height: 100%; min-width: 0; cursor: pointer; }
.oxm-eye-menu:hover .oxm-eye, .oxm-eye-menu:focus-within .oxm-eye { transform: scale(1.3); color: var(--v2-text-text-base); }
/* A pointer click leaves no box around the eye; only keyboard focus draws a ring. As the menu opens the eye tilts to one side and blinks. */
.oxm-eye-menu:has(:focus-visible) { outline: ${focus}; outline-offset: 1px; }
.oxm-eye-menu :focus { outline: none; }
.oxm-eye-menu:active .oxm-eye, .oxm-eye-menu:has([aria-expanded="true"]) .oxm-eye { animation: oxm-tilt 640ms ease-in-out; }
.oxm-eye-menu:active .oxm-eye-open, .oxm-eye-menu:has([aria-expanded="true"]) .oxm-eye-open { animation: oxm-blink-open 640ms ease-in-out; }
.oxm-eye-menu:active .oxm-eye-shut, .oxm-eye-menu:has([aria-expanded="true"]) .oxm-eye-shut { animation: oxm-blink-shut 640ms ease-in-out; }
/* Only the middle of each animation is written; the start and end are the eye as it already is. */
@keyframes oxm-tilt { 35%, 65% { transform: scale(1.3) rotate(-13deg); } }
@keyframes oxm-blink-open { 38%, 58% { opacity: 0; } }
@keyframes oxm-blink-shut { 38%, 58% { opacity: 1; } }
/* The update icon: an amber arrow with a thickening running down its shaft, as if it were downloading; no button chrome */
.oxm-update {
  display: inline-flex; align-items: center; justify-content: center; width: 20px; height: 20px; padding: 0; border: 0; background: none;
  color: var(--oxm-amber, ${warn}); opacity: 0.72; cursor: pointer; border-radius: 6px; transition: transform 200ms ease, opacity 200ms ease;
}
.oxm-update:hover, .oxm-update:focus-visible { transform: scale(1.12); opacity: 1; }
.oxm-update:focus-visible { outline: ${focus}; outline-offset: 1px; }
.oxm-update:disabled { opacity: 0.45; cursor: default; }
.oxm-update svg { overflow: visible; width: 18px; height: 18px; }
.oxm-dl-shaft rect { transform-box: fill-box; transform-origin: center; animation: oxm-thick 1.7s ease-in-out infinite; }
.oxm-dl-shaft rect:nth-child(2) { animation-delay: 0.18s; }
.oxm-dl-shaft rect:nth-child(3) { animation-delay: 0.36s; }
.oxm-dl-shaft rect:nth-child(4) { animation-delay: 0.54s; }
.oxm-dl-head { animation: oxm-head 1.7s ease-in-out infinite; animation-delay: 0.72s; }
.oxm-item:hover .oxm-dl-shaft rect, .oxm-item:hover .oxm-dl-head { animation-duration: 1.2s; }
@keyframes oxm-thick { 0%, 50%, 100% { transform: scaleX(1); opacity: 0.7; } 20% { transform: scaleX(2); opacity: 1; } }
@keyframes oxm-head { 0%, 50%, 100% { stroke-width: 1.2; opacity: 0.7; } 20% { stroke-width: 2; opacity: 1; } }
@keyframes oxm-pop { from { opacity: 0; transform: scale(0.92); } to { opacity: 1; transform: none; } }
@keyframes oxm-slide { from { opacity: 0; transform: translateY(-6px); } to { opacity: 1; transform: none; } }
/* The rest of the page eases too: banners and messages arrive, tags and chips pop in, tab buttons and fields ease on change */
.oxm-banner { animation: oxm-slide 240ms ease backwards; }
.oxm-empty, .oxm-end, .oxm-more, .oxm-preview, .oxm-issues, .oxm-error { animation: oxm-fade 260ms ease backwards; }
.oxm-tag, .oxm-badge { animation: oxm-pop 240ms ease backwards; }
.oxm-chip { animation: oxm-pop 260ms ease backwards; transition: color 160ms ease, background-color 200ms ease, border-color 200ms ease, transform 160ms ease; }
.oxm-chip:hover { transform: translateY(-1px); }
.oxm-chip:nth-child(2) { animation-delay: 30ms; } .oxm-chip:nth-child(3) { animation-delay: 60ms; } .oxm-chip:nth-child(4) { animation-delay: 90ms; }
.oxm-chip:nth-child(5) { animation-delay: 120ms; } .oxm-chip:nth-child(6) { animation-delay: 150ms; } .oxm-chip:nth-child(n + 7) { animation-delay: 180ms; }
.oxm-segmented button, .oxm-textarea, .oxm-search { transition: color 160ms ease, background-color 200ms ease, border-color 200ms ease, box-shadow 200ms ease; }
.oxm-section-head, .oxm-toolbar, .oxm-filters, .oxm-tabs { animation: oxm-fade 240ms ease backwards; }
.oxm-icon img { animation: oxm-fade 320ms ease backwards; }
.oxm-dot { transition: background-color 200ms ease; }
.oxm-form, .oxm-confirm, .oxm-report, .oxm-self { animation: oxm-fade 240ms ease backwards; }
.oxm-summary, .oxm-diff, .oxm-preview { transition: border-color 200ms ease, background-color 200ms ease; }

/* Plugin icons: a neutral tile holding the plugin's image or a glyph; the category colour is the box's top line, not the icon */
.oxm-icon {
  flex: none; display: inline-flex; align-items: center; justify-content: center; overflow: hidden;
  width: 32px; height: 32px; border-radius: 8px; color: ${muted};
  background: var(--v2-background-bg-layer-02, rgba(127, 127, 127, 0.14));
  outline: 0.5px solid ${border}; outline-offset: -0.5px;
}
.oxm-icon[data-size="large"] { width: 36px; height: 36px; border-radius: 9px; }
.oxm-icon[data-size="huge"] { width: 52px; height: 52px; border-radius: 12px; }
.oxm-icon img { width: 100%; height: 100%; object-fit: cover; }
${AVATARS.map((name) => `.oxm-item[data-tone="${name}"], .oxm-category[data-tone="${name}"], .oxm-chip[data-tone="${name}"] { --oxm-tone: var(--v2-avatar-border-${name}, ${muted}); }`).join("\n")}

/* Tags */
.oxm-tags { display: flex; align-items: center; gap: 4px; flex-wrap: wrap; min-width: 0; }
.oxm-tag {
  display: inline-flex; align-items: center; gap: 4px; height: 18px; padding: 0 6px; border-radius: 5px; box-sizing: border-box;
  font-size: 11px; font-weight: 500; line-height: 1; white-space: nowrap; cursor: default;
  color: ${muted}; background: var(--v2-background-bg-layer-02, rgba(127, 127, 127, 0.14));
}
.oxm-tag .oxm-mono { font-size: 10.5px; }
${tone("success", success)}
${tone("danger", danger)}
${tone("warn", warn)}
${tone("info", info)}
${tone("accent", "var(--v2-text-text-accent, #8e7cf0)")}
.oxm-dot { width: 6px; height: 6px; border-radius: 999px; background: currentColor; flex: none; }
.oxm-meta-line { display: flex; align-items: center; gap: 2px 10px; flex-wrap: wrap; font-size: 11.5px; color: ${muted}; min-width: 0; }
.oxm-meta-line [data-tone="warn"] { color: ${warn}; }
.oxm-category { color: var(--oxm-tone, ${muted}); font-weight: 500; }

/* Shared text */
.oxm-title { display: inline-flex; align-items: center; gap: 6px; min-width: 0; flex-wrap: wrap; }
.oxm-name { font-weight: 530; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 320px; }
.oxm-meta { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.oxm-desc { overflow-wrap: anywhere; }
.oxm-mono { font-family: var(--v2-font-family-code, ui-monospace, monospace); font-size: 11.5px; overflow-wrap: anywhere; }
.oxm-muted { color: ${muted}; font-size: 12px; }
.oxm-muted[data-tone="warn"] { color: ${warn}; }
.oxm-error { color: ${danger}; font-size: 12px; overflow-wrap: anywhere; }
.oxm-spacer { flex: 1; }
.oxm-grow { flex: 1 1 220px; min-width: 0; }
.oxm-empty {
  display: flex; align-items: center; justify-content: center; flex-wrap: wrap; gap: 8px; padding: 22px 12px;
  color: ${muted}; font-size: 12.5px; overflow-wrap: anywhere; text-align: center;
}
.oxm-empty[data-tone="danger"] { color: ${danger}; }
.oxm-end { margin: 0; padding: 14px 12px 4px; text-align: center; font-size: 12px; color: ${muted}; }
/* Category chips: a sideways-scrolling row, each marked with the category's colour */
.oxm-chips { display: flex; gap: 6px; overflow-x: auto; padding: 2px 0 4px; scrollbar-width: thin; scrollbar-color: color-mix(in srgb, ${muted} 45%, transparent) transparent; min-width: 0; }
.oxm-chip {
  flex: none; display: inline-flex; align-items: center; gap: 6px; height: 24px; padding: 0 10px; border-radius: 999px; box-sizing: border-box;
  border: 0.5px solid ${border}; background: transparent; color: ${muted}; font: inherit; font-size: 12px; white-space: nowrap; cursor: pointer;
}
.oxm-chip[data-tone]::before { content: ""; width: 6px; height: 6px; border-radius: 999px; background: color-mix(in srgb, var(--oxm-tone, ${muted}) 85%, transparent); }
.oxm-chip:hover { color: var(--v2-text-text-base); }
.oxm-chip[aria-pressed="true"] {
  color: var(--v2-text-text-base); font-weight: 530;
  border-color: color-mix(in srgb, var(--oxm-tone, ${muted}) 60%, transparent);
  background: color-mix(in srgb, var(--oxm-tone, ${muted}) 12%, transparent);
}
.oxm-chip:focus-visible { outline: ${focus}; outline-offset: 1px; }
.oxm-chip .oxm-count { background: transparent; padding: 0; min-width: 0; height: auto; }
.oxm-sr { position: absolute; width: 1px; height: 1px; margin: -1px; padding: 0; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; border: 0; }
.oxm-more { display: flex; justify-content: center; align-items: center; min-height: 48px; padding: 8px 0; }
.oxm-badge {
  display: inline-flex; align-items: center; gap: 5px; padding: 0 6px; height: 18px; border-radius: 5px;
  font-size: 11px; font-weight: 500; white-space: nowrap; color: ${muted};
  background: var(--v2-background-bg-layer-02, rgba(127, 127, 127, 0.14));
}
.oxm-badge[data-health="warn"] { color: ${warn}; }
.oxm-badge[data-health="danger"] { color: ${danger}; }
.oxm-badge[data-tone="info"] { color: ${info}; }
.oxm-badge[data-tone="success"], .oxm-badge[data-health="ok"] { color: ${success}; }

/* Banners */
.oxm-banner {
  padding: 8px 12px; border-radius: 8px; font-size: 12.5px; line-height: 1.45; overflow-wrap: anywhere;
  border: 0.5px solid ${border}; background: var(--v2-background-bg-layer-01, transparent);
}
.oxm-banner[data-tone="warn"] { color: ${warn}; border-color: color-mix(in srgb, var(--v2-state-fg-warning) 35%, transparent); }
.oxm-banner[data-tone="danger"] { color: ${danger}; border-color: color-mix(in srgb, ${danger} 35%, transparent); }
.oxm-banner[data-tone="info"] { color: var(--v2-text-text-base); border-color: color-mix(in srgb, ${info} 35%, transparent); }
.oxm-banner-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
.oxm-banners { display: flex; flex-direction: column; gap: 8px; }
.oxm-toolbar { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; min-width: 0; }

/* Details dialog: the plugin's card again, larger. The host draws the dialog, so its slots are styled through what they hold;
   the host's title is kept for screen readers and the card's own name takes its place on screen. */
[data-slot="dialog-container"]:has(.oxm-detail) { position: relative; animation: none !important; border: 0.5px solid ${border}; }
[data-slot="dialog-content"]:has(.oxm-detail) { animation: none !important; }
[data-slot="dialog-container"]:has(.oxm-detail):not([data-oxm-ready]) { opacity: 0; }
[data-slot="dialog-container"]:has(.oxm-detail)::before {
  content: ""; position: absolute; inset: 0; border-radius: inherit; pointer-events: none; z-index: 2;
  box-shadow:
    inset 0 0 0 0.5px color-mix(in srgb, var(--oxm-tone, ${muted}) 9%, transparent),
    inset 0 14px 22px -15px color-mix(in srgb, var(--oxm-tone, ${muted}) 22%, transparent),
    inset 0 -11px 17px -10px rgba(0, 0, 0, 0.42);
}
${AVATARS.map((name) => `[data-slot="dialog-container"]:has(.oxm-detail[data-tone="${name}"]) { --oxm-tone: var(--v2-avatar-border-${name}, ${muted}); }`).join(String.fromCharCode(10))}
[data-slot="dialog-container"]:has(.oxm-detail[data-glow="neutral"]) { --oxm-tone: ${muted}; }
[data-slot="dialog-content"]:has(.oxm-detail) [data-slot="dialog-title-group"] { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
[data-slot="dialog-content"]:has(.oxm-detail) [data-slot="dialog-header"] { position: absolute !important; top: 10px; inset-inline-end: 10px; z-index: 3; padding: 0 !important; margin: 0 !important; min-height: 0 !important; border: 0 !important; background: none !important; width: auto; }
.oxm-detail { display: flex; flex-direction: column; gap: 14px; min-height: 400px; padding-top: 14px; }
.oxm-detail-card { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 4px 16px; align-items: start; padding-inline-end: 30px; }
.oxm-detail-icon { display: inline-flex; }
.oxm-detail-main { display: flex; flex-direction: column; gap: 5px; min-width: 0; }
.oxm-detail-name { margin: 0; font-size: 19px; font-weight: 600; line-height: 1.25; color: var(--v2-text-text-base); overflow-wrap: anywhere; }
.oxm-detail .oxm-detail-desc { margin: 0; font-size: 13px; line-height: 1.5; color: ${muted}; overflow-wrap: anywhere; }
.oxm-detail-desc > span { display: inline-block; }
.oxm-detail-card .oxm-desc + .oxm-tags { position: relative; margin-top: 8px; padding-top: 10px; }
.oxm-detail-card .oxm-desc + .oxm-tags::before {
  content: ""; position: absolute; top: 0; inset-inline: 0; height: 1px; pointer-events: none;
  background: linear-gradient(90deg, transparent 0%, color-mix(in srgb, var(--v2-text-text-base, #8a8a8a) 38%, transparent) 50%, transparent 100%);
}
.oxm-detail-card .oxm-meta-line { font-size: 12px; }
.oxm-detail-card .oxm-updated { font-size: 11.5px; }
.oxm-detail-head { border-top: 0.5px solid ${border}; padding-top: 12px; }
.oxm-detail-head { display: flex; flex-direction: column; gap: 8px; }
.oxm-detail-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; min-width: 0; }
/* README images: shown once loaded, never wider than the text */
.oxm-md-img { max-width: 100%; max-height: 420px; height: auto; object-fit: contain; vertical-align: middle; border-radius: 6px; opacity: 0; transition: opacity 320ms ease; }
.oxm-md-img[data-loaded] { opacity: 1; }
.oxm-verdict { font-size: 12px; color: ${success}; }
.oxm-verdict[data-verdict="range"], .oxm-verdict[data-verdict="unknown"] { color: ${warn}; }
.oxm-verdict[data-verdict="incompatible"] { color: ${danger}; }
.oxm-readme { border-top: 0.5px solid ${border}; padding-top: 12px; overflow-wrap: anywhere; min-width: 0; }

/* README Markdown, rendered as inert elements */
.oxm-md { font-size: 13px; line-height: 1.55; color: var(--v2-text-text-base); min-width: 0; }
.oxm-md > :first-child { margin-top: 0; }
.oxm-md h1, .oxm-md h2, .oxm-md h3, .oxm-md h4, .oxm-md h5, .oxm-md h6 { margin: 18px 0 6px; line-height: 1.3; font-weight: 600; }
.oxm-md h1 { font-size: 18px; } .oxm-md h2 { font-size: 16px; } .oxm-md h3 { font-size: 14px; }
.oxm-md h4, .oxm-md h5, .oxm-md h6 { font-size: 13px; }
.oxm-md h1, .oxm-md h2 { padding-bottom: 4px; border-bottom: 0.5px solid ${border}; }
.oxm-md p, .oxm-md ul, .oxm-md ol, .oxm-md blockquote, .oxm-md pre, .oxm-md .oxm-md-table { margin: 0 0 10px; }
.oxm-md ul, .oxm-md ol { padding-inline-start: 22px; }
.oxm-md ul { list-style: disc; } .oxm-md ol { list-style: decimal; } .oxm-md ul ul { list-style: circle; }
.oxm-md li > ul, .oxm-md li > ol { margin: 2px 0 0; }
.oxm-md li + li { margin-top: 2px; }
.oxm-md blockquote { padding: 2px 12px; border-inline-start: 3px solid ${border}; color: ${muted}; }
.oxm-md hr { border: 0; border-top: 0.5px solid ${border}; margin: 14px 0; }
.oxm-md code { font-family: var(--v2-font-family-code, ui-monospace, monospace); font-size: 12px; padding: 1px 4px; border-radius: 4px; background: var(--v2-background-bg-layer-02, rgba(127, 127, 127, 0.14)); }
.oxm-md pre { padding: 10px 12px; border-radius: 8px; overflow: auto; background: var(--v2-background-bg-layer-02, rgba(127, 127, 127, 0.12)); }
.oxm-md pre code { padding: 0; background: none; font-size: 12px; white-space: pre; }
.oxm-md .oxm-md-table { overflow-x: auto; }
.oxm-md table { border-collapse: collapse; font-size: 12.5px; }
.oxm-md th, .oxm-md td { padding: 5px 10px; border: 0.5px solid ${border}; vertical-align: top; }
.oxm-md th { font-weight: 600; background: var(--v2-background-bg-layer-01, transparent); }
.oxm-md .oxm-md-link { color: var(--v2-text-text-accent, ${info}); cursor: pointer; text-decoration: underline; text-underline-offset: 2px; }
.oxm-md .oxm-md-link:focus-visible { outline: ${focus}; outline-offset: 1px; border-radius: 2px; }
.oxm-md .oxm-md-image { color: ${muted}; font-style: italic; }
.oxm-md .oxm-md-task { margin-inline-end: 6px; }

/* Dialog forms */
.oxm-prose { margin: 0; font-size: 12.5px; line-height: 1.5; white-space: pre-line; }
.oxm-confirm, .oxm-form { display: flex; flex-direction: column; gap: 12px; min-width: 0; }
.oxm-form .oxm-toolbar { padding: 0; }
.oxm-field { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.oxm-fields { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 10px 14px; }
.oxm-preview { display: flex; flex-direction: column; gap: 4px; padding: 8px 10px; border-radius: 8px; font-size: 12.5px; border: 0.5px solid ${border}; }
.oxm-preview[data-tone="warn"] { border-color: ${warn}; }
.oxm-preview[data-tone="danger"] { border-color: ${danger}; }
.oxm-textarea {
  width: 100%; box-sizing: border-box; resize: vertical; min-height: 120px; padding: 8px 10px; border-radius: 8px;
  color: inherit; background: var(--v2-background-bg-layer-01, rgba(127, 127, 127, 0.08)); border: 0.5px solid ${border}; tab-size: 2;
}
.oxm-textarea:focus-visible { outline: ${focus}; outline-offset: 1px; }
.oxm-textarea[aria-invalid="true"] { border-color: ${danger}; }
.oxm-issues { margin: 0; padding-left: 18px; color: ${danger}; font-size: 12px; }
.oxm-set-plan { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; border: 0.5px solid ${border}; border-radius: 8px; max-height: 240px; overflow: auto; }
.oxm-set-plan li { display: flex; gap: 10px; justify-content: space-between; align-items: baseline; padding: 6px 10px; font-size: 12.5px; min-width: 0; }
.oxm-set-plan li + li { border-top: 0.5px solid ${border}; }
.oxm-set-plan li > .oxm-mono { overflow-wrap: anywhere; min-width: 0; }
.oxm-set-plan li[data-action="configured"] { opacity: 0.7; }
.oxm-diff { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; min-width: 0; }
.oxm-diff > div { min-width: 0; overflow: auto; max-height: 260px; }

/* Graphical options editor */
.oxm-options { display: flex; flex-direction: column; gap: 14px; min-width: 0; }
.oxm-opt-group { display: flex; flex-direction: column; border-radius: 10px; border: 0.5px solid ${border}; background: var(--v2-background-bg-layer-01, transparent); }
.oxm-opt-group > h4 { margin: 0; padding: 10px 14px 0; font-size: 12px; font-weight: 550; color: ${muted}; }
.oxm-opt { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px 16px; padding: 10px 14px; flex-wrap: wrap; min-width: 0; }
.oxm-opt + .oxm-opt { border-top: 0.5px solid ${border}; }
.oxm-opt-text { flex: 1 1 240px; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.oxm-opt-label { font-size: 13px; font-weight: 500; display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.oxm-opt-help { font-size: 12px; color: ${muted}; line-height: 1.4; overflow-wrap: anywhere; }
.oxm-opt-issue { font-size: 12px; color: ${danger}; }
.oxm-opt-control { display: flex; align-items: center; gap: 6px; flex: 0 1 300px; min-width: 0; justify-content: flex-end; flex-wrap: wrap; }
.oxm-opt-control > .oxm-input { flex: 1 1 200px; }
.oxm-opt[data-changed] .oxm-opt-label::after { content: ""; width: 6px; height: 6px; border-radius: 999px; background: ${info}; }
.oxm-input {
  box-sizing: border-box; height: 28px; min-width: 0; width: 100%; padding: 0 8px; border-radius: 6px; font: inherit; font-size: 12.5px;
  color: inherit; background: var(--v2-background-bg-base, transparent); border: 0.5px solid var(--v2-border-border-base, ${border});
}
.oxm-input:focus-visible { outline: ${focus}; outline-offset: 1px; }
.oxm-input[aria-invalid="true"] { border-color: ${danger}; }
.oxm-list-editor { display: flex; flex-direction: column; gap: 4px; width: 100%; }
.oxm-list-editor > div { display: flex; align-items: center; gap: 4px; }
.oxm-opt[data-wide] .oxm-opt-control { flex: 1 1 100%; justify-content: flex-start; flex-wrap: nowrap; align-items: flex-start; }
.oxm-opt[data-wide] .oxm-list-editor { flex: 1 1 auto; }
.oxm-opt-intro { margin: 2px 14px 0; }
.oxm-opt-issue[data-tone="warn"], .oxm-issues li[data-tone="warn"] { color: ${warn}; }
.oxm-map-editor > div > .oxm-input:first-child { flex: 0 1 45%; }
.oxm-editor-actions { display: flex; align-items: center; gap: 8px; }
.oxm-settings, .oxm-settings-file { display: flex; flex-direction: column; gap: 12px; min-width: 0; }
.oxm-settings > p, .oxm-settings-file > p { margin: 0; }
.oxm-path { font-size: 12px; overflow-wrap: anywhere; min-width: 0; }
.oxm-link { color: var(--v2-text-text-accent, ${info}); cursor: pointer; text-decoration: underline; text-underline-offset: 2px; }
.oxm-link:focus-visible { outline: ${focus}; outline-offset: 1px; border-radius: 2px; }
.oxm-advanced > summary { cursor: pointer; font-size: 12.5px; color: ${muted}; padding: 4px 0; }
.oxm-advanced[open] > summary { margin-bottom: 8px; }

/* Sources dialog */
.oxm-sources { display: flex; flex-direction: column; border-radius: 10px; border: 0.5px solid ${border}; }
.oxm-source { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 8px 12px; min-width: 0; }
.oxm-source + .oxm-source { border-top: 0.5px solid ${border}; }
.oxm-source[data-disabled] .oxm-name { color: var(--v2-text-text-faint, #777777); }
.oxm-source > .oxm-meta { flex: 1; }
.oxm-add { display: flex; flex-direction: column; gap: 6px; }
.oxm-add .oxm-toolbar { padding: 0; align-items: flex-end; }

/* Report dialog */
.oxm-report-row { padding: 8px 0; border-bottom: 0.5px solid ${border}; overflow-wrap: anywhere; }
.oxm-report-row h3 { margin: 0; font: inherit; color: ${muted}; }
.oxm-report-row p { margin-top: 2px; }
.oxm-report-row[data-warning="true"] strong { color: ${warn}; }
.oxm-report .oxm-segmented { margin-bottom: 4px; }
.oxm-report .oxm-prose { overflow-wrap: anywhere; }
.oxm-report summary { cursor: pointer; }

/* Turning the manager off or removing it */
.oxm-self { display: flex; flex-direction: column; gap: 10px; }
.oxm-self-option { padding: 12px 14px; border-radius: 10px; border: 0.5px solid ${border}; background: var(--v2-background-bg-layer-01, transparent); }
.oxm-self-option h4 { margin: 0 0 8px; font-size: 13px; font-weight: 600; }
.oxm-self-option dl { display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: 6px 14px; margin: 0; font-size: 12.5px; line-height: 1.45; }
.oxm-self-option dt { color: ${muted}; }
.oxm-self-option dd { margin: 0; min-width: 0; overflow-wrap: anywhere; }
.oxm-self-option ul { margin: 0; padding-inline-start: 16px; list-style: disc; }
.oxm-self-action { display: flex; justify-content: flex-end; margin-top: 10px; }
.oxm-copy {
  display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-top: 6px; padding: 4px 4px 4px 10px;
  border-radius: 6px; background: var(--v2-background-bg-layer-02, rgba(127, 127, 127, 0.12)); min-width: 0;
}
.oxm-copy code { overflow-wrap: anywhere; min-width: 0; }
.oxm-copy > :last-child { flex-shrink: 0; }

/* Narrow windows */
@media (max-width: 720px) {
  .oxm-filter-group { margin-inline-start: 0; }
  .oxm-search { max-width: none; flex-basis: 100%; }
  .oxm-toolbar { flex-wrap: wrap; }
  .oxm-toolbar .oxm-search { flex-basis: 100%; }
  .oxm-item { flex-wrap: wrap; }
  .oxm-results[data-layout="list"] .oxm-actions { width: 100%; justify-content: flex-end; }
  .oxm-diff { grid-template-columns: 1fr; }
  .oxm-self-option dl { grid-template-columns: 1fr; gap: 2px; }
  .oxm-self-option dt { margin-top: 4px; }
}
`
