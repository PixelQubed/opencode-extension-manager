/**
 * The Desktop part: a Settings page and a command in every window, and the package work in the main process.
 */
import { Command, Plugin, SettingsPage, Style } from "@opencode/plugin/gui"
import { browseStore } from "./gui/browse"
import { i18n } from "./i18n"
import { main } from "./main/index"
import { createModel } from "./gui/model"
import { ExtensionsPage } from "./gui/page"
import { styles } from "./gui/styles"

const PAGE = "extension-manager"

export default Plugin.define({
  i18n,
  stores: { browse: browseStore },
  setup(ctx) {
    const model = createModel(ctx)
    ctx.add(Style, styles)
    ctx.add(SettingsPage, (): SettingsPage => ({
      id: PAGE,
      title: ctx.t("title"),
      icon: "extensions",
      entries: [
        { id: "installed", title: ctx.t("installed.entry"), keywords: "plugin extension installed update enable disable remove version" },
        { id: "discover", title: ctx.t("search.entry"), keywords: "plugin extension marketplace catalogue opendock npm install" },
      ],
      render: view => <ExtensionsPage ctx={ctx} model={model} prefs={ctx.stores.browse} target={view.target} />,
    }))
    ctx.add(Command, (): Command => ({
      id: "open",
      title: ctx.t("command.open"),
      description: ctx.t("command.description"),
      keywords: "plugin extension marketplace install update opendock npm",
      section: "navigation",
      run: () => ctx.layout.settings(PAGE),
    }))
  },
  main,
})
