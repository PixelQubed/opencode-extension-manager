/** What the Installed and Discover lists share: the result container, card origin marking and entry removal. */
import { type JSX } from "solid-js"
import type { Context } from "@opencode/plugin/gui"
import type { InstalledEntry } from "../types"
import type { Model } from "./model"
import { rememberOrigin } from "./morph"

export type Layout = "list" | "grid"

export function Results(props: { layout: Layout; children: JSX.Element }) {
  return (
    <div class="oxm-results" data-layout={props.layout} role="list">
      {props.children}
    </div>
  )
}

/** Notes which card was touched, so the details dialog can grow out of it. */
export function markOrigin(event: Event) {
  rememberOrigin(event.currentTarget as HTMLElement)
}

/** Removes an entry from the config after asking; the same dialog from the Installed tab and from the Discover eye. */
export async function confirmRemoveEntry(ctx: Context, model: Model, entry: InstalledEntry, name: string) {
  const t = ctx.t
  const local = entry.kind === "local"
  const confirmed = await ctx.dialogs.confirm({
    title: t("remove.title", { name }),
    description: local ? t("remove.local", { file: entry.file }) : t("remove.description", { spec: entry.spec, file: entry.file }),
    confirm: t("remove.confirm"),
    danger: true,
  })
  if (confirmed) await model.mutate(t("menu.remove"), (bridge) => bridge.remove({ key: entry.key, spec: entry.spec }))
}
