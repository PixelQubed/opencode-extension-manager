/**
 * Layout for the manager's own elements. Colours, fonts and radii come from the app's theme tokens, so the page
 * follows the user's theme; every class is prefixed `oxm-`.
 */
export const styles = `
.oxm-title { display: inline-flex; align-items: center; gap: 6px; min-width: 0; flex-wrap: wrap; }
.oxm-name { font-weight: 530; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 320px; }
.oxm-meta { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.oxm-desc { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.oxm-mono { font-family: var(--v2-font-family-mono, ui-monospace, monospace); font-size: 11.5px; overflow-wrap: anywhere; }
.oxm-muted { color: var(--v2-text-text-muted, #aeaeae); font-size: 12px; }
.oxm-muted[data-tone="warn"] { color: color-mix(in srgb, var(--v2-state-fg-warning) 55%, var(--v2-text-text-base)); }
.oxm-error { color: var(--v2-state-fg-danger, #f87171); font-size: 12px; overflow-wrap: anywhere; }
.oxm-actions { display: flex; align-items: center; gap: 6px; flex-shrink: 0; }
.oxm-spacer { flex: 1; }
.oxm-empty { display: flex; justify-content: center; padding: 14px 12px; color: var(--v2-text-text-muted, #aeaeae); font-size: 12.5px; }
.oxm-empty[data-tone="danger"] { color: var(--v2-state-fg-danger, #f87171); }
.oxm-footer { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 6px 2px 0; min-height: 28px; }

.oxm-pill, .oxm-badge {
  display: inline-flex; align-items: center; gap: 5px; padding: 0 6px; height: 18px; border-radius: 5px;
  font-size: 11px; font-weight: 500; white-space: nowrap;
  background: var(--v2-background-bg-layer-02, rgba(127, 127, 127, 0.14));
  color: var(--v2-text-text-muted, #aeaeae);
}
.oxm-dot { width: 6px; height: 6px; border-radius: 999px; background: currentColor; }
.oxm-pill[data-status="active"] { color: color-mix(in srgb, var(--v2-state-fg-success) 78%, var(--v2-text-text-base)); }
.oxm-pill[data-status="failed"] { color: var(--v2-state-fg-danger, #f87171); }
.oxm-pill[data-status="disabled"] { color: var(--v2-text-text-muted); }
.oxm-pill[data-status="missing"], .oxm-pill[data-status="unknown"] { color: color-mix(in srgb, var(--v2-state-fg-warning) 55%, var(--v2-text-text-base)); }
.oxm-pill[data-status="loading"] { color: var(--v2-state-fg-info, #60a5fa); }
.oxm-badge[data-pin="auto"], .oxm-badge[data-gen="v1"], .oxm-badge[data-health="warn"] { color: color-mix(in srgb, var(--v2-state-fg-warning) 55%, var(--v2-text-text-base)); }
.oxm-badge[data-health="danger"] { color: var(--v2-state-fg-danger, #f87171); }
.oxm-badge[data-tone="info"] { color: var(--v2-state-fg-info, #60a5fa); }
.oxm-badge[data-tone="success"], .oxm-badge[data-health="ok"] { color: color-mix(in srgb, var(--v2-state-fg-success) 78%, var(--v2-text-text-base)); }

.oxm-banner {
  margin: 0 0 8px; padding: 7px 10px; border-radius: 7px; font-size: 12.5px; overflow-wrap: anywhere;
  border: 0.5px solid var(--v2-border-border-muted, rgba(127, 127, 127, 0.2));
  background: var(--v2-background-bg-base, transparent);
}
.oxm-banner[data-tone="warn"] { color: color-mix(in srgb, var(--v2-state-fg-warning) 55%, var(--v2-text-text-base)); }
.oxm-banner[data-tone="danger"] { color: var(--v2-state-fg-danger, #f87171); }
.oxm-banner[data-tone="info"] { color: var(--v2-state-fg-info, #60a5fa); }
.oxm-banner-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; }

.oxm-toolbar { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; padding: 8px 12px; }
.oxm-search { flex: 1 1 160px; min-width: 140px; max-width: 280px; }

.oxm-detail { display: flex; flex-direction: column; gap: 10px; min-height: 0; }
.oxm-detail-head { display: flex; flex-direction: column; gap: 8px; }
.oxm-detail-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; min-width: 0; }
.oxm-verdict { font-size: 12px; color: color-mix(in srgb, var(--v2-state-fg-success) 78%, var(--v2-text-text-base)); }
.oxm-verdict[data-verdict="range"], .oxm-verdict[data-verdict="unknown"] { color: color-mix(in srgb, var(--v2-state-fg-warning) 55%, var(--v2-text-text-base)); }
.oxm-verdict[data-verdict="incompatible"] { color: var(--v2-state-fg-danger, #f87171); }
.oxm-readme {
  border-top: 0.5px solid var(--v2-border-border-muted, rgba(127, 127, 127, 0.2)); padding-top: 10px;
  overflow-wrap: anywhere;
}
.oxm-readme-text { white-space: pre-wrap; overflow-wrap: anywhere; font: inherit; }

.oxm-prose { margin: 0; font-size: 12.5px; line-height: 1.5; white-space: pre-line; }
.oxm-confirm, .oxm-form { display: flex; flex-direction: column; gap: 12px; min-width: 0; }
.oxm-form .oxm-toolbar { padding: 0; }
.oxm-field { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.oxm-fields { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 10px 14px; }
.oxm-preview {
  display: flex; flex-direction: column; gap: 4px; padding: 8px 10px; border-radius: 7px; font-size: 12.5px;
  border: 0.5px solid var(--v2-border-border-muted, rgba(127, 127, 127, 0.2));
}
.oxm-preview[data-tone="warn"] { border-color: color-mix(in srgb, var(--v2-state-fg-warning) 55%, var(--v2-text-text-base)); }
.oxm-preview[data-tone="danger"] { border-color: var(--v2-state-fg-danger, #f87171); }
.oxm-textarea {
  width: 100%; box-sizing: border-box; resize: vertical; min-height: 120px; padding: 8px 10px; border-radius: 7px;
  color: inherit; background: var(--v2-background-bg-layer-01, rgba(127, 127, 127, 0.08));
  border: 0.5px solid var(--v2-border-border-muted, rgba(127, 127, 127, 0.3)); tab-size: 2;
}
.oxm-textarea:focus-visible { outline: 2px solid var(--v2-border-border-focus, #60a5fa); outline-offset: 1px; }
.oxm-textarea[aria-invalid="true"] { border-color: var(--v2-state-fg-danger, #f87171); }
.oxm-issues { margin: 0; padding-left: 18px; color: var(--v2-state-fg-danger, #f87171); font-size: 12px; }
.oxm-diff { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; min-width: 0; }
.oxm-diff > div { min-width: 0; overflow: auto; max-height: 260px; }
@media (max-width: 640px) { .oxm-diff { grid-template-columns: 1fr; } }

.oxm-sources { display: flex; flex-direction: column; border-radius: 8px; border: 0.5px solid var(--v2-border-border-muted, rgba(127, 127, 127, 0.2)); }
.oxm-source { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 8px 10px; min-width: 0; }
.oxm-source + .oxm-source { border-top: 0.5px solid var(--v2-border-border-muted, rgba(127, 127, 127, 0.2)); }
.oxm-source[data-disabled] .oxm-name { color: var(--v2-text-text-faint, #777777); }
.oxm-source > .oxm-meta { flex: 1; }
.oxm-add { display: flex; flex-direction: column; gap: 6px; }
.oxm-add .oxm-toolbar { padding: 0; align-items: flex-end; }
.oxm-grow { flex: 1 1 220px; min-width: 0; }

.oxm-nav, .oxm-choices, .oxm-facts { display: flex; align-items: center; flex-wrap: wrap; }
.oxm-nav { justify-content: space-between; gap: 8px; margin-bottom: 12px; }
.oxm-choices { gap: 2px; }
.oxm-choices button, .oxm-item-name { font: inherit; color: inherit; cursor: pointer; }
.oxm-choices button { display: inline-flex; align-items: center; gap: 5px; padding: 4px 8px; border-radius: 4px; color: var(--v2-text-text-muted); }
.oxm-choices button:hover, .oxm-item-name:hover { color: var(--v2-text-text-base); }
.oxm-choices button[aria-pressed=true] { color: var(--v2-text-text-base); background: var(--v2-background-bg-layer-02, rgba(127,127,127,.15)); font-weight: 550; }
.oxm-choices button:focus-visible, .oxm-item-name:focus-visible { outline: 2px solid var(--v2-border-border-focus, Highlight); outline-offset: 2px; }
.oxm-results { display: grid; grid-template-columns: minmax(0,1fr); border-top: 1px solid var(--v2-border-border-muted); }
.oxm-results[data-layout=grid] { grid-template-columns: repeat(auto-fit,minmax(min(100%, 16rem),1fr)); }
.oxm-item { min-width: 0; display: flex; align-items: flex-start; gap: 8px; padding: 8px 12px; border-bottom: 1px solid var(--v2-border-border-muted); }
.oxm-results[data-layout=grid] .oxm-item { flex-wrap: wrap; border-inline-end: 1px solid var(--v2-border-border-muted); }
.oxm-results[data-layout=grid] .oxm-item-body { min-width: min(10rem, 70%); }
.oxm-results[data-layout=grid] .oxm-actions { margin-inline-start: auto; }
.oxm-plugin-icon { flex: none; margin-top: 2px; color: var(--v2-text-text-muted); }
.oxm-item-body { flex: 1; min-width: 0; }
.oxm-item-name { display: block; max-width: 100%; text-align: start; font-weight: 550; overflow-wrap: anywhere; }
.oxm-item-name:hover { text-decoration: underline; text-underline-offset: 2px; }
.oxm-item .oxm-desc { margin: 2px 0; line-height: 1.35; font-size: 12px; color: var(--v2-text-text-muted); overflow-wrap: anywhere; }
.oxm-facts { gap: 2px 9px; font-size: 12px; color: var(--v2-text-text-muted); overflow-wrap: anywhere; }
.oxm-facts [data-category=tools] { color: var(--v2-state-fg-info); }
.oxm-facts [data-category=appearance] { color: var(--v2-text-text-accent); }
.oxm-facts [data-category=intelligence] { color: var(--v2-text-text-code-accent); }
.oxm-facts [data-warning=true], .oxm-report-row[data-warning=true] strong { color: color-mix(in srgb, var(--v2-state-fg-warning) 55%, var(--v2-text-text-base)); }
.oxm-empty { align-items: center; flex-wrap: wrap; gap: 8px; overflow-wrap: anywhere; }
.oxm-toolbar, .oxm-footer, .oxm-nav { min-width: 0; }
.oxm-footer, .oxm-footer .oxm-actions { flex-wrap: wrap; }
.oxm-catalogue-info { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 4px 10px; padding: 0 12px 6px; }
.oxm-catalogue-info .oxm-muted { overflow-wrap: anywhere; }
.oxm-catalogue-info .oxm-actions { margin-inline-start: auto; }
.oxm-footer .oxm-muted { overflow-wrap: anywhere; }
.oxm-report-row { padding: 8px 0; border-bottom: 1px solid var(--v2-border-border-muted); overflow-wrap: anywhere; }
.oxm-report-row h3 { margin: 0; font: inherit; color: var(--v2-text-text-muted); }
.oxm-report-row p { margin-top: 2px; }
.oxm-report .oxm-choices { margin-bottom: 4px; }
.oxm-report .oxm-prose { overflow-wrap: anywhere; }
.oxm-report summary { cursor: pointer; }
`
